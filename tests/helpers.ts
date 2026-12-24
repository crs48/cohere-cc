import { randomBytes, randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Hono } from "hono"
import { type AppOptions, createApp } from "../server/app.ts"
import { connect, type Sql, type Transaction } from "../server/db.ts"
import { type Live, startLive } from "../server/live.ts"
import { migrate } from "../server/migrate.ts"
import {
  type Choice,
  KEY_HEADER,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type Question,
  type SyncResponse,
  type VoteRow,
} from "../shared/protocol.ts"
import { type Queue, REVIEW_HEADER, type Settled, type Verdict } from "../shared/review.ts"

export const root = join(import.meta.dirname, "..")
const SERVER = process.env.TEST_DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere"

/** An empty database of its own. */
export async function newDatabase(): Promise<{ url: string; drop(): Promise<void> }> {
  const name = `test_${randomBytes(6).toString("hex")}`
  // On a busy computer it can take a while to make one, and even longer to delete it.
  const admin = connect(SERVER, { max: 1, patient: true })
  await admin`set statement_timeout = 0`
  await admin.unsafe(`create database ${name}`)
  const url = new URL(SERVER)
  url.pathname = `/${name}`
  return {
    url: url.href,
    async drop() {
      await admin.unsafe(`drop database ${name} with (force)`)
      await admin.end()
    },
  }
}

export interface TestServer {
  sql: Sql
  live: Live
  app: Hono
  /** Another app on the same database, as if a second server were running. */
  another(options?: Partial<AppOptions>): Hono
  close(): Promise<void>
}

/**
 * A real server on a real, empty Postgres database of its own. New questions go live at once here,
 * because most tests are about what happens after that.
 */
export async function startServer(options: Partial<AppOptions> = {}, connections = 6): Promise<TestServer> {
  const { url, drop } = await newDatabase()
  const sql = connect(url, { max: connections })
  await migrate(sql, root)
  // Tests cannot restart Postgres. Theirs is a row in a table, because a new version of the view
  // would show up at once, even in a request that still sees everything else as it was before.
  await sql`create table test_epoch as select epoch from sync_meta`
  await sql`create or replace view sync_meta as select epoch from test_epoch`
  await sql`insert into topics (id, parent_id, name) values ('area', null, 'Area'), ('topic-a', 'area', 'Topic A'), ('topic-b', 'area', 'Topic B')`
  const live = await startLive(sql, { gatherMs: 20 })
  const base = { sql, live, reviewQuestions: false, ...options }
  return {
    sql,
    live,
    app: createApp(base),
    another: (more = {}) => createApp({ ...base, ...more }),
    async close() {
      await live.close()
      await sql.end({ timeout: 5 })
      await drop()
    },
  }
}

export async function addQuestions(sql: Sql, count: number, prefix = "seed"): Promise<string[]> {
  const ids = Array.from({ length: count }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`)
  await sql`
    insert into questions (id, topic_id, body)
    select id, 'topic-a', 'Is this ' || id || ' a question?' from unnest(${ids}::text[]) as id`
  return ids
}

export const newKey = () => randomBytes(24).toString("base64url")
export const newQuestion = (body: string, topicId = "topic-a"): Question => ({
  id: `u_${randomUUID().replaceAll("-", "")}`,
  topicId,
  body,
  createdAt: Date.now(),
})

let addresses = 0
/** Everybody has an address of their own, which only counts if the server is behind a proxy. */
const newAddress = () => `10.${(++addresses >> 16) & 255}.${(addresses >> 8) & 255}.${addresses & 255}`

/** The least a browser has to do: remember its cursors and key, and send requests. */
export function person(app: Hono, key: string | null = newKey()) {
  const state = { key, epoch: null as string | null, since: 0, votesSince: 0 }
  const ip = newAddress()
  const headers = () => ({
    [PROTOCOL_HEADER]: String(PROTOCOL),
    "x-real-ip": ip,
    ...(state.key ? { [KEY_HEADER]: state.key } : {}),
  })
  const remember = (response: SyncResponse) => {
    state.epoch = response.epoch
    state.since = response.cursor
    state.votesSince = response.votesCursor
    return response
  }
  return {
    state,
    headers,
    async sync(): Promise<SyncResponse> {
      const query = new URLSearchParams({ since: String(state.since), votesSince: String(state.votesSince) })
      if (state.epoch) query.set("epoch", state.epoch)
      const response = await app.request(`/api/sync?${query}`, { headers: headers() })
      if (!response.ok) throw new Error(`sync: ${response.status} ${await response.text()}`)
      return remember((await response.json()) as SyncResponse)
    },
    raw(body: unknown, extra: Record<string, string> = {}): Promise<Response> {
      return Promise.resolve(
        app.request("/api/push", {
          method: "POST",
          headers: { ...headers(), "content-type": "application/json", ...extra },
          body: typeof body === "string" ? body : JSON.stringify(body),
        }),
      )
    },
    async push(votes: Record<string, Choice | null> | VoteRow[], questions: Question[] = []): Promise<SyncResponse> {
      const rows = Array.isArray(votes)
        ? votes
        : Object.entries(votes).map(([id, choice]): VoteRow => [id, choice, Date.now()])
      const { epoch, since, votesSince } = state
      const response = await this.raw({ epoch, since, votesSince, votes: rows, questions } satisfies PushRequest)
      if (!response.ok) throw new Error(`push: ${response.status} ${await response.text()}`)
      return remember((await response.json()) as SyncResponse)
    },
  }
}

/** One of the people who decide which questions everybody gets to see. */
export function owner(app: Hono, key: string) {
  const headers = {
    [PROTOCOL_HEADER]: String(PROTOCOL),
    [REVIEW_HEADER]: encodeURIComponent(key),
    "x-real-ip": newAddress(),
  }
  const request = (id = "", verdict?: unknown): Promise<Response> =>
    Promise.resolve(
      app.request(
        `/api/review${id && `/${id}`}`,
        verdict === undefined
          ? { headers }
          : {
              method: "POST",
              headers: { ...headers, "content-type": "application/json" },
              body: JSON.stringify(verdict),
            },
      ),
    )
  const reply = async (response: Response) => {
    if (!response.ok) throw new Error(`review: ${response.status} ${await response.text()}`)
    return response.json()
  }
  return {
    request,
    queue: async () => (await reply(await request())) as Queue,
    settle: async (id: string, verdict: Verdict) => (await reply(await request(id, verdict))) as Settled,
  }
}

/** What browsers see of a restart of Postgres, which is also how every restore from a backup ends. */
export async function newEpoch(sql: Sql | Transaction): Promise<void> {
  await sql`update test_epoch set epoch = ${randomUUID()}`
}

/** The rule everything else rests on: tallies equal a fresh count of the votes. */
export async function countMismatches(sql: Sql): Promise<number> {
  const [row] = await sql<{ wrong: number }[]>`
    select count(*)::int as wrong from question_stats s
    left join (
      select question_id, count(*) filter (where choice = 1)::int as agree,
             count(*) filter (where choice = 0)::int as pass, count(*) filter (where choice = -1)::int as disagree
      from votes group by question_id
    ) v using (question_id)
    where (s.agree, s.pass, s.disagree) is distinct from
          (coalesce(v.agree, 0), coalesce(v.pass, 0), coalesce(v.disagree, 0))`
  return row!.wrong
}

export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting until ${what}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}
