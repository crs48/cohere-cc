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
import { forget, identify, register, remember } from "./identity.ts"
import type { Live } from "./live.ts"
import { createPages } from "./pages.ts"
import { addQuestions, parsePush, recordVotes } from "./push.ts"
import { network, rateLimit } from "./ratelimit.ts"
import { pull } from "./sync.ts"

export interface AppOptions {
  sql: Sql
  live: Live
  /** The folder with the built website. Left out in development, where Vite serves it. */
  site?: string
  /** Hold new questions back until somebody approves them. */
  reviewQuestions?: boolean
  /** Believe X-Real-IP and X-Forwarded-Proto. Only right behind a proxy that always sets them. */
  behindProxy?: boolean
}

export function createApp({ sql, live, site, reviewQuestions = false, behindProxy = false }: AppOptions) {
  const app = new Hono()

  // Generous, because a whole classroom can share one address.
  const work = rateLimit({ burst: 600, perSecond: 60 })
  const newPeople = rateLimit({ burst: 200, perSecond: 200 / 3600 })
  const newQuestions = rateLimit({ burst: 20, perSecond: 20 / 3600 })

  const caller = (c: Context): string => {
    const forwarded = behindProxy ? c.req.header("x-real-ip") : undefined
    return network(forwarded ?? (c.env?.incoming ? getConnInfo(c).remote.address : undefined) ?? "unknown")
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
    console.error(`${c.req.method} ${c.req.path}:`, error)
    return c.json({ error: "unavailable" }, 503)
  })

  app.get("/healthz", async (c) => {
    await sql`select from sync_meta`
    return c.text("ok")
  })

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

  api.get("/sync", async (c) => {
    const { key, userId, fromCookie } = await identify(c, sql)
    const pulled = await pull(sql, {
      epoch: c.req.query("epoch") ?? null,
      since: toCursor(c.req.query("since")),
      votesSince: toCursor(c.req.query("votesSince")),
      userId,
    })
    // Somebody we know, whose browser has lost the cookie.
    if (key && userId && !fromCookie) remember(c, key, isSecure(c))
    return c.json({ ...pulled, key: userId ? key : null, asked: [] } satisfies SyncResponse)
  })

  api.post("/push", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "invalid" }, 415)
    const push = parsePush(await c.req.json().catch(() => null))
    if (!push) return c.json({ error: "invalid" }, 400)
    const from = caller(c)
    if (!work.take(from, push.votes.length / 10)) return slowDown(c)

    let { key, userId } = await identify(c, sql)
    if (!userId && push.votes.length + push.questions.length > 0) {
      if (!newPeople.take(from)) return slowDown(c)
      key ??= randomBytes(24).toString("base64url")
      userId = await register(sql, key)
    }

    const asked = userId
      ? await addQuestions(sql, userId, push.questions, {
          review: reviewQuestions,
          allow: () => newQuestions.take(from),
        })
      : []
    if (userId) await recordVotes(sql, userId, push.votes)

    const touched = [...push.votes.map((vote) => vote[0]), ...push.questions.map((question) => question.id)]
    const pulled = await pull(sql, { ...push, userId, touched })
    if (key && userId) remember(c, key, isSecure(c))
    return c.json({ ...pulled, key: userId ? key : null, asked } satisfies SyncResponse)
  })

  api.delete("/me", async (c) => {
    const { userId } = await identify(c, sql)
    await forget(c, sql, userId)
    return c.json({ ok: true })
  })

  api.get("/live", (c) => {
    const stream = live.connect()
    if (!stream) return c.json({ error: "full" }, 503)
    c.header("Content-Type", "text/event-stream")
    c.header("Cache-Control", "no-store, no-transform")
    c.header("X-Accel-Buffering", "no")
    return c.body(stream)
  })

  api.all("*", (c) => c.json({ error: "not found" }, 404))
  app.route("/api", api)

  // ---------------------------------------------------------------- website

  if (site) {
    const pages = createPages({
      sql,
      live,
      origin: (c) => `${isSecure(c) ? "https" : "http"}://${new URL(c.req.url).host}`,
      template: readFileSync(join(site, "index.html"), "utf8"),
    })
    app.get("/", async (c) => pages.home(c, await identify(c, sql)))
    app.get("/topics", async (c) => pages.named(c, "Topics", await identify(c, sql)))
    app.get("/ask", async (c) => pages.named(c, "Ask a question", await identify(c, sql)))
    app.get("/you", async (c) => pages.named(c, "You", await identify(c, sql)))
    app.get("/t/:id", async (c) => pages.topic(c, c.req.param("id"), await identify(c, sql)))
    app.get("/q/:id", async (c) => pages.question(c, c.req.param("id"), await identify(c, sql)))
    app.get("/shell", (c) => pages.shell(c))
    app.get("/index.html", (c) => c.redirect("/", 301))

    const files = (cacheControl: string) =>
      serveStatic({
        root: site,
        precompressed: true,
        onFound: (_, c) => c.header("Cache-Control", cacheControl),
      })
    // Built files have a hash of their contents in the name, so a copy never goes stale.
    app.get("/assets/*", files("public, max-age=31536000, immutable"), (c) => c.text("Not found", 404))
    app.get("/sw.js", files("no-cache"))
    app.get("*", files("public, max-age=3600"), async (c) => pages.missing(c, await identify(c, sql)))
  }

  return app
}

function toCursor(text: string | undefined): number {
  const value = Number(text)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}
