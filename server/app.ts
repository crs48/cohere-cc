import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getConnInfo } from "@hono/node-server/conninfo"
import { serveStatic } from "@hono/node-server/serve-static"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { compress } from "hono/compress"
import { HTTPException } from "hono/http-exception"
import { secureHeaders } from "hono/secure-headers"
import { PROTOCOL, PROTOCOL_HEADER, type SyncResponse } from "../shared/protocol.ts"
import type { Sql } from "./db.ts"
import { forget, type Identity, identify, register, remember } from "./identity.ts"
import type { Live } from "./live.ts"
import { createPages } from "./pages.ts"
import { addQuestions, parsePush, recordVotes } from "./push.ts"
import { network, rateLimit } from "./ratelimit.ts"
import { createReview } from "./review.ts"
import { pull } from "./sync.ts"

export interface AppOptions {
  sql: Sql
  live: Live
  /** The folder with the built website. Left out in development, where Vite serves it. */
  site?: string
  /** Hold new questions back until somebody approves them. That is what happens unless somebody says no. */
  reviewQuestions?: boolean
  /** Whoever has this can approve them. */
  reviewKey?: string | null
  /** Believe X-Real-IP and X-Forwarded-Proto. Only right behind a proxy that always sets them. */
  behindProxy?: boolean
  /** An email address to show with every question. */
  contact?: string | null
}

/** Everything at once is more work for the server than a few changes, so it counts for this many requests. */
const EVERYTHING = 5

/** Fetches the page again. If that does not help, twice more, a little later each time. */
const RELOAD = `const tried = Number(sessionStorage.getItem(import.meta.url))
sessionStorage.setItem(import.meta.url, tried + 1)
if (tried < 3) setTimeout(() => location.reload(), tried * 1000)
`

export function createApp(options: AppOptions) {
  const { sql, live, site, reviewQuestions: review = true, reviewKey = null } = options
  const { behindProxy = false, contact = null } = options
  const app = new Hono()

  // Generous, because everybody at a conference can share one address. A browser that is turned
  // away tries again by itself, and nothing anybody answered is lost.
  const work = rateLimit({ burst: 2_000, perSecond: 200 })
  const answers = rateLimit({ burst: 10_000, perSecond: 200 })
  const newPeople = rateLimit({ burst: 500, perSecond: 500 / 3600 })
  const newQuestions = rateLimit({ burst: 50, perSecond: 50 / 3600 })

  const caller = (c: Context): string => {
    const forwarded = behindProxy ? c.req.header("x-real-ip") : undefined
    const ip = forwarded ?? (c.env?.incoming ? getConnInfo(c).remote.address : undefined)
    return ip ? network(ip) : "unknown"
  }
  const isSecure = (c: Context): boolean =>
    (behindProxy ? c.req.header("x-forwarded-proto") : undefined)?.startsWith("https") ??
    new URL(c.req.url).protocol === "https:"
  const slowDown = (c: Context) => {
    c.header("Retry-After", "10")
    return c.json({ error: "slow down" }, 429)
  }

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      xFrameOptions: "DENY",
      referrerPolicy: "strict-origin-when-cross-origin",
    }),
  )

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse()
    // The address as it was sent, still encoded, so that nobody can write lines of their own into the log.
    console.error(`${c.req.method} ${new URL(c.req.url).pathname}:`, error)
    return c.json({ error: "unavailable" }, 503)
  })

  // It says nothing about the database on purpose. The server only starts once it has reached it,
  // and if it goes away later, a restart would not help, but take the pages down as well.
  app.get("/healthz", (c) => c.text("ok"))

  // ---------------------------------------------------------------- api

  const api = new Hono()
  api.use(compress())
  api.use(async (c, next) => {
    c.header("Cache-Control", "no-store")
    // A page on another site cannot send this header, so nobody can answer on your behalf.
    // EventSource cannot send headers at all, so the read-only stream takes it from the address.
    const protocol = c.req.header(PROTOCOL_HEADER) ?? (c.req.path === "/api/live" ? c.req.query("protocol") : undefined)
    if (protocol !== String(PROTOCOL)) return c.json({ error: "update" }, 409)
    if (!work.take(caller(c))) return slowDown(c)
    return next()
  })

  /** They have deleted everything, and this page has yet to do the same. */
  const gone = (c: Context) => c.json({ error: "forgotten" }, 410)

  api.get("/sync", async (c) => {
    const { key, userId, fromCookie, forgotten } = await identify(c, sql)
    if (forgotten) return gone(c)
    const pulled = await pull(sql, {
      epoch: c.req.query("epoch") ?? null,
      since: toCursor(c.req.query("since")),
      votesSince: toCursor(c.req.query("votesSince")),
      userId,
    })
    if (pulled.reset) work.charge(caller(c), EVERYTHING - 1)
    // Somebody we know, whose browser has lost the cookie.
    if (key && userId && !fromCookie) remember(c, key, isSecure(c))
    return c.json({ ...pulled, key: userId ? key : null, contact, review } satisfies SyncResponse)
  })

  api.post("/push", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "invalid" }, 415)
    const push = parsePush(await c.req.json().catch(() => null))
    if (!push) return c.json({ error: "invalid" }, 400)
    if (!answers.take(caller(c), push.votes.length)) return slowDown(c)

    let { key, userId, forgotten } = await identify(c, sql)
    if (forgotten) return gone(c)
    if (!userId && push.votes.length + push.questions.length > 0) {
      if (!newPeople.take(caller(c))) return slowDown(c)
      key ??= randomBytes(24).toString("base64url")
      userId = await register(sql, key)
      if (!userId) return gone(c)
    }

    const asked = userId
      ? await addQuestions(sql, userId, push.questions, {
          review,
          allow: () => newQuestions.take(caller(c)),
        })
      : []
    if (userId) await recordVotes(sql, userId, push.votes)

    const touched = [...push.votes.map((vote) => vote[0]), ...push.questions.map((question) => question.id)]
    const pulled = await pull(sql, { ...push, userId, touched })
    if (pulled.reset) work.charge(caller(c), EVERYTHING - 1)
    if (key && userId) remember(c, key, isSecure(c))
    // News of questions they asked earlier, besides what became of the ones they just sent.
    const earlier = pulled.asked.filter(({ id }) => !asked.some((each) => each.id === id))
    return c.json({
      ...pulled,
      key: userId ? key : null,
      asked: [...asked, ...earlier],
      contact,
      review,
    } satisfies SyncResponse)
  })

  api.delete("/me", async (c) => {
    // This leaves a line in the database, the same as somebody new.
    if (!newPeople.take(caller(c))) return slowDown(c)
    await forget(c, sql)
    return c.json({ ok: true })
  })

  api.get("/live", (c) => {
    const stream = live.connect(caller(c))
    if (!stream) return c.json({ error: "full" }, 503)
    c.header("Content-Type", "text/event-stream")
    c.header("Cache-Control", "no-store, no-transform")
    c.header("X-Accel-Buffering", "no")
    return c.body(stream)
  })

  api.route("/review", createReview({ sql, key: reviewKey, caller }))

  api.all("*", (c) => c.json({ error: "not found" }, 404))
  app.route("/api", api)

  // ---------------------------------------------------------------- website

  if (site) {
    const pages = createPages({
      sql,
      live,
      contact,
      review,
      origin: (c) => `${isSecure(c) ? "https" : "http"}://${new URL(c.req.url).host}`,
      template: readFileSync(join(site, "index.html"), "utf8"),
    })
    /**
     * In a rush, or without the database, the page still comes, just without the questions in it.
     * The app shows what the browser has, and keeps asking for the rest.
     */
    const page = (render: (c: Context, identity: Identity) => Promise<Response>) => async (c: Context) => {
      if (!work.take(caller(c))) return pages.shell(c)
      try {
        const identity = await identify(c, sql)
        // Newcomers all get the same page, which is made once. Anybody else gets their own.
        if (identity.userId) work.charge(caller(c), EVERYTHING - 1)
        return await render(c, identity)
      } catch (error) {
        console.error("A page had to go without its questions:", (error as Error).message)
        return pages.shell(c)
      }
    }
    app.get("/", page(pages.home))
    app.get("/topics", page(pages.named("Topics")))
    app.get("/ask", page(pages.named("Ask a question")))
    app.get("/you", page(pages.named("You")))
    // For the owners. No link leads there, and it is of no use to anybody without the key.
    app.get("/review", (c) => {
      c.header("X-Robots-Tag", "noindex")
      return page(pages.named("Review"))(c)
    })
    app.get("/t/:id", page(pages.topic))
    app.get("/q/:id", page(pages.question))
    app.get("/shell", (c) => pages.shell(c))
    app.get("/index.html", (c) => c.redirect("/", 301))

    const files = (cacheControl: string) =>
      serveStatic({
        root: site,
        precompressed: true,
        onFound: (_, c) => c.header("Cache-Control", cacheControl),
      })
    // Built files have a hash of their contents in the name, so a copy never goes stale.
    app.get("/assets/*", files("public, max-age=31536000, immutable"), (c) => {
      c.header("Cache-Control", "no-store")
      // Somebody got their page just before a new version came, and the script for it just after.
      // Only a page gets this. The service worker would keep it in place of the app.
      if (c.req.path.endsWith(".js") && c.req.header("sec-fetch-dest") === "script")
        return c.body(RELOAD, 200, { "Content-Type": "text/javascript; charset=utf-8" })
      return c.text("Not found", 404)
    })
    app.get("/sw.js", files("no-cache"))
    app.get("*", files("public, max-age=3600"), (c) => pages.missing(c))
  }

  return app
}

function toCursor(text: string | undefined): number {
  const value = Number(text)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}
