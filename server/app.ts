import { readFileSync } from "node:fs"
import { join } from "node:path"
import { getConnInfo } from "@hono/node-server/conninfo"
import { serveStatic } from "@hono/node-server/serve-static"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { compress } from "hono/compress"
import { HTTPException } from "hono/http-exception"
import { secureHeaders } from "hono/secure-headers"
import type { CircleResponse, PeopleResponse, Profile } from "../shared/people.ts"
import { type Me, PROTOCOL, PROTOCOL_HEADER, type SyncResponse } from "../shared/protocol.ts"
import { countBefore, forgetBefore } from "./before.ts"
import type { Bluesky } from "./bluesky.ts"
import { createPeople, readCircle } from "./circle.ts"
import type { Sql } from "./db.ts"
import { forget } from "./forget.ts"
import type { Live } from "./live.ts"
import { createPages, type Reader } from "./pages.ts"
import { createBlocks, isDid, readProfile } from "./profiles.ts"
import { addQuestions, parsePush, recordVotes } from "./push.ts"
import { network, oneByOne, rateLimit } from "./ratelimit.ts"
import { part, type Refresher } from "./refresh.ts"
import { createReview } from "./review.ts"
import { createSessions, signedOut } from "./sessions.ts"
import { ABOUT_US, createSignIn, WAY_BACK } from "./signin.ts"
import { pull } from "./sync.ts"

export interface AppOptions {
  sql: Sql
  live: Live
  bluesky: Bluesky
  refresher: Refresher
  /**
   * Where people find the site: "https://example.com". Bluesky sends them back there, so it comes from the
   * settings. Whoever sends a request can write any address into it.
   */
  origin: () => string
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
  const { sql, live, bluesky, refresher, origin, site, reviewQuestions: review = true, reviewKey = null } = options
  const { behindProxy = false, contact = null } = options
  const app = new Hono()

  // Generous, because everybody at a conference can share one address. A browser that is turned
  // away tries again by itself, and nothing anybody answered is lost.
  const work = rateLimit({ burst: 2_000, perSecond: 200 })
  const answers = rateLimit({ burst: 10_000, perSecond: 200 })
  const newPeople = rateLimit({ burst: 500, perSecond: 500 / 3600 })
  const signIns = rateLimit({ burst: 30, perSecond: 30 / 600 })
  const newQuestions = rateLimit({ burst: 50, perSecond: 50 / 3600 })
  // For each person, not for each address. Enough to look at everybody you know, but not at everybody there is.
  const profiles = rateLimit({ burst: 100, perSecond: 12 / 3600 })
  // Somebody with thousands of people around them keeps the database busy for a while. Their tabs wait for each other.
  const inTurn = oneByOne(10)

  const caller = (c: Context): string => {
    const forwarded = behindProxy ? c.req.header("x-real-ip") : undefined
    const ip = forwarded ?? (c.env?.incoming ? getConnInfo(c).remote.address : undefined)
    return ip ? network(ip) : "unknown"
  }
  const isSecure = (c: Context): boolean =>
    (behindProxy ? c.req.header("x-forwarded-proto") : undefined)?.startsWith("https") ??
    new URL(c.req.url).protocol === "https:"
  const slowDown = (c: Context, seconds = 10) => {
    c.header("Retry-After", String(seconds))
    return c.json({ error: "slow down" }, 429)
  }
  const sessions = createSessions(sql, isSecure)
  const allowNew = (c: Context) => newPeople.take(caller(c))
  const signIn = createSignIn({ sql, bluesky, refresher, sessions, origin, isSecure, allowNew })
  const isBlocked = createBlocks(bluesky)
  const readPeople = createPeople(sql)

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        // The pictures of people come from there.
        imgSrc: ["'self'", "data:", "https://cdn.bsky.app"],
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
    // A reply of its own. What had been said about the other one, like how long to keep it, is not true of this one.
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } })
  })

  // It says nothing about the database on purpose. The server only starts once it has reached it,
  // and if it goes away later, a restart would not help, but take the pages down as well.
  app.get("/healthz", (c) => c.text("ok"))

  // ---------------------------------------------------------------- api

  // Bluesky asks for the one, and sends browsers to the other. Neither knows of the header that the rest needs.
  app.get(ABOUT_US, (c) => signIn.describe(c))
  app.get(WAY_BACK, (c) => (work.take(caller(c)) ? signIn.finish(c) : slowDown(c)))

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
    const me = await sessions.check(c)
    if (me instanceof Response) return me
    const pulled = await pull(sql, {
      epoch: c.req.query("epoch") ?? null,
      since: toCursor(c.req.query("since")),
      votesSince: toCursor(c.req.query("votesSince")),
      userId: me?.id ?? null,
    })
    if (pulled.reset) work.charge(caller(c), EVERYTHING - 1)
    return c.json({ ...pulled, me, contact, review } satisfies SyncResponse)
  })

  api.post("/push", bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "invalid" }, 415)
    const push = parsePush(await c.req.json().catch(() => null))
    if (!push) return c.json({ error: "invalid" }, 400)
    if (!answers.take(caller(c), push.votes.length)) return slowDown(c)

    const me = await sessions.check(c)
    if (me instanceof Response) return me
    if (!me && push.votes.length + push.questions.length > 0) return signedOut(c)
    const asked = me
      ? await addQuestions(sql, me.id, push.questions, {
          review,
          allow: () => newQuestions.take(caller(c)),
        })
      : []
    if (me) await recordVotes(sql, me.id, push.votes)

    const touched = [...push.votes.map((vote) => vote[0]), ...push.questions.map((question) => question.id)]
    const pulled = await pull(sql, { ...push, userId: me?.id ?? null, touched })
    if (pulled.reset) work.charge(caller(c), EVERYTHING - 1)
    // News of questions they asked earlier, besides what became of the ones they just sent.
    const earlier = pulled.asked.filter(({ id }) => !asked.some((each) => each.id === id))
    return c.json({ ...pulled, me, asked: [...asked, ...earlier], contact, review } satisfies SyncResponse)
  })

  api.post("/signin", bodyLimit({ maxSize: 8 * 1024 }), (c) =>
    signIns.take(caller(c)) ? signIn.start(c) : slowDown(c),
  )
  api.post("/signout", async (c) => {
    await sessions.end(c)
    return c.json({ ok: true })
  })

  /** What only somebody who is signed in can ask for. */
  const forMe = (reply: (c: Context, me: Me) => Promise<Response>) => async (c: Context) => {
    const me = await sessions.check(c)
    if (me instanceof Response) return me
    return me ? reply(c, me) : signedOut(c)
  }

  api.delete(
    "/me",
    forMe(async (c, me) => {
      // This leaves a line in the database, the same as somebody new.
      if (!allowNew(c)) return slowDown(c)
      await forget(sql, [me.id])
      await sessions.end(c)
      return c.json({ ok: true })
    }),
  )

  api.get(
    "/circle",
    forMe(async (c, me) => {
      const since = toCursor(c.req.query("since"))
      const refreshing = await refresher.refreshIfOld(me)
      const circle = await inTurn(me.id, () => readCircle(sql, me, { epoch: c.req.query("epoch") ?? null, since }))
      if (!circle) return slowDown(c, 2)
      if (circle.reset) work.charge(caller(c), EVERYTHING - 1)
      // Somebody opens the app. If a new list is on its way, they have to ask for everything once more.
      const cursor = (since === 0 && refreshing) || !circle.ready ? 0 : circle.cursor
      return c.json({ ...circle, cursor } satisfies CircleResponse)
    }),
  )
  api.get(
    "/people",
    forMe(async (c, me) => {
      work.charge(caller(c), EVERYTHING - 1)
      await refresher.refreshIfOld(me)
      const people = await inTurn(me.id, () => readPeople(me))
      return people ? c.json(people satisfies PeopleResponse) : slowDown(c, 2)
    }),
  )
  api.get(
    "/people/:did",
    forMe(async (c, me) => {
      const did = c.req.param("did") ?? ""
      const mine = did === me.did
      if (!mine && !profiles.take(me.did)) return slowDown(c, 300)
      const missing = () => c.json({ error: "not found" }, 404)
      if (!isDid(did)) return missing()
      // Whoever is blocked hears the same as if the other one were not here, and after the same time. So Bluesky
      // is asked in any case.
      const [profile, blocked] = await Promise.all([
        readProfile(sql, me, did),
        mine ? false : isBlocked(me.did, did).catch(() => "unknown"),
      ])
      if (blocked === "unknown") {
        // Not all of it, or somebody could have us ask Bluesky as fast as they like.
        profiles.charge(me.did, -0.9)
        return c.json({ error: "unavailable" }, 503)
      }
      // If this fails, the next refresh of their lists does the same.
      if (blocked) void part(sql, me.did, [did]).catch(() => {})
      return profile && !blocked ? c.json(profile satisfies Profile) : missing()
    }),
  )

  // What this browser said when nobody had to sign in.
  api.get("/before", async (c) => c.json({ answers: await countBefore(c, sql) }))
  api.delete("/before", async (c) => {
    if (!allowNew(c)) return slowDown(c)
    await forgetBefore(c, sql)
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
    const page = (render: (c: Context, reader: Reader) => Promise<Response>) => async (c: Context) => {
      if (!work.take(caller(c))) return pages.shell(c)
      try {
        const me = await sessions.find(c)
        // Visitors all get the same page, which is made once. Anybody else gets their own.
        if (me) work.charge(caller(c), EVERYTHING - 1)
        return await render(c, { me })
      } catch (error) {
        console.error("A page had to go without its questions:", (error as Error).message)
        return pages.shell(c)
      }
    }
    app.get("/", page(pages.home))
    app.get("/topics", page(pages.named("Topics")))
    app.get("/ask", page(pages.named("Ask a question")))
    app.get("/you", page(pages.named("You")))
    app.get("/people", page(pages.named("People")))
    app.get("/privacy", page(pages.named("Privacy")))
    const unlisted = (name: string) => (c: Context) => {
      c.header("X-Robots-Tag", "noindex")
      return page(pages.named(name))(c)
    }
    // It says nothing about who that is, or whether they are here. Only somebody who is signed in gets to know.
    app.get("/u/:did", unlisted("Profile"))
    // For the owners. No link leads there, and it is of no use to anybody without the key.
    app.get("/review", unlisted("Review"))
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
