import { existsSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { serve } from "@hono/node-server"
import { MIN_REVIEW_KEY } from "../shared/review.ts"
import { createApp } from "./app.ts"
import { connect, type Sql } from "./db.ts"
import { startLive } from "./live.ts"
import { migrate, seed } from "./migrate.ts"

const { env } = process
const production = env.NODE_ENV === "production"
const root = join(import.meta.dirname, "..")
const port = Number(env.PORT ?? 3000)

const databaseUrl = env.DATABASE_URL ?? (production ? undefined : "postgres://cohere:cohere@127.0.0.1:54329/cohere")
if (!databaseUrl) throw new Error("Set DATABASE_URL to a Postgres connection string.")

// Anything but a clear "live" keeps new questions back. Showing one too few is easier to put right.
const reviewQuestions = env.NEW_QUESTIONS?.trim().toLowerCase() !== "live"
const reviewKey = env.REVIEW_KEY?.trim() ?? ""
const canReview = reviewKey.length >= MIN_REVIEW_KEY
if (reviewKey && !canReview) console.log(`REVIEW_KEY is too short to be safe. It needs ${MIN_REVIEW_KEY} characters.`)
if (reviewQuestions && !canReview)
  console.log("New questions will wait, and nobody can approve them without REVIEW_KEY.")

const setup = connect(databaseUrl, { max: 1, patient: true })
await waitForDatabase(setup)
const { applied } = await migrate(setup, root)
if (applied.length > 0) console.log(`Applied ${applied.join(", ")}`)
await seed(setup, root)
await setup.end()

const sql = connect(databaseUrl)
const live = await startLive(sql)
const site = join(root, "dist")
const app = createApp({
  sql,
  live,
  site: existsSync(join(site, "index.html")) ? site : undefined,
  reviewQuestions,
  reviewKey: canReview ? reviewKey : null,
  behindProxy: env.RAILWAY_ENVIRONMENT_ID !== undefined || env.BEHIND_PROXY === "1",
  contact: env.CONTACT?.trim() || null,
})

const server = serve({ fetch: app.fetch, port }, ({ port }) => console.log(`Cohere is listening on port ${port}`))
if ("keepAliveTimeout" in server) {
  // Longer than the proxy in front keeps its connections, so it never picks up one we are closing.
  server.keepAliveTimeout = 75_000
}

let stopping = false
async function stop(): Promise<void> {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), 10_000).unref()
  await live.close()
  await new Promise((done) => server.close(done))
  await sql.end({ timeout: 5 })
  process.exit(0)
}
process.on("SIGTERM", stop)
process.on("SIGINT", stop)

/** On a first deploy the database may still be starting. */
async function waitForDatabase(sql: Sql): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await sql`select 1`
      return
    } catch (error) {
      if (attempt >= 30) throw error
      console.log(`Waiting for the database (${(error as Error).message})`)
      await sleep(2_000)
    }
  }
}
