import { existsSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { serve } from "@hono/node-server"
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

const sql = connect(databaseUrl)
await waitForDatabase(sql)
const { applied } = await migrate(sql, root)
if (applied.length > 0) console.log(`Applied ${applied.join(", ")}`)
await seed(sql, root)

const live = await startLive(sql)
const directory = join(root, "dist")
const origin =
  env.PUBLIC_URL ?? (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`)
const app = createApp({
  sql,
  live,
  site: existsSync(join(directory, "index.html")) ? { directory, origin } : undefined,
  reviewQuestions: env.NEW_QUESTIONS === "review",
  behindProxy: env.RAILWAY_ENVIRONMENT_ID !== undefined || env.BEHIND_PROXY === "1",
})

const server = serve({ fetch: app.fetch, port }, () => console.log(`Cohere is running at ${origin}`))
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
