import { createHash, randomBytes, randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Hono } from "hono"
import { type AppOptions, createApp } from "../server/app.ts"
import { createBluesky } from "../server/bluesky.ts"
import { connect, type Sql, type Transaction } from "../server/db.ts"
import { type Live, startLive } from "../server/live.ts"
import { migrate } from "../server/migrate.ts"
import { createRefresher, type Refresher } from "../server/refresh.ts"
import {
  type Care,
  type Choice,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type Question,
  type SyncResponse,
  type VoteRow,
  WHO_COOKIE,
  WHO_HEADER,
  whoIs,
} from "../shared/protocol.ts"
import { type Queue, REVIEW_HEADER, type Settled, type Verdict } from "../shared/review.ts"

export const root = join(import.meta.dirname, "..")
/** Nobody answers there. No test ever asks the real Bluesky, and most have no need for the fake one. */
export const NOWHERE = "http://127.0.0.1:1"
/** Where the site is, as far as Bluesky knows. */
export const ORIGIN = "http://127.0.0.1:3000"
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
  refresher: Refresher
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
  const end = async () => {
    await sql.end({ timeout: 5 })
    await drop()
  }
  return serve(sql, options, end).catch(async (error) => {
    // Postgres may have no room for one more. What stays open here would keep the tests from ever ending.
    await end()
    throw error
  })
}

async function serve(sql: Sql, options: Partial<AppOptions>, end: () => Promise<void>): Promise<TestServer> {
  await migrate(sql, root)
  // Tests cannot restart Postgres. Theirs is a row in a table, because a new version of the view
  // would show up at once, even in a request that still sees everything else as it was before.
  await sql`create table test_epoch as select epoch from sync_meta`
  await sql`create or replace view sync_meta as select epoch from test_epoch`
  await sql`insert into topics (id, parent_id, name) values ('area', null, 'Area'), ('topic-a', 'area', 'Topic A'), ('topic-b', 'area', 'Topic B')`
  const live = await startLive(sql, { gatherMs: 20 })
  const { bluesky = createBluesky(NOWHERE, { retryMs: 1 }) } = options
  const refresher = createRefresher(sql, bluesky, { pauseMs: 0 })
  const base = { sql, live, bluesky, refresher, origin: () => ORIGIN, reviewQuestions: false, ...options }
  const another = (more: Partial<AppOptions> = {}) => {
    const app = createApp({ ...base, ...more })
    databases.set(app, sql)
    return app
  }
  return {
    sql,
    live,
    refresher,
    app: another(),
    another,
    async close() {
      await live.close()
      await refresher.close()
      await end()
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

const databases = new WeakMap<Hono, Sql>()
export const databaseOf = (app: Hono): Sql => databases.get(app)!

export interface SignedIn {
  did: string
  id: string
  who: string
  /** What their browser sends along with everything. */
  cookie: string
  /** Done when the server knows them. */
  ready: Promise<unknown>
}

export const newDid = () =>
  `did:plc:${Array.from(randomBytes(24), (byte) => "abcdefghijklmnopqrstuvwxyz234567"[byte & 31]).join("")}`
let ids = 0
/** Far from the ones that people get when they really sign in. */
const newId = () => String(1_000_000_000 + ++ids)

/**
 * Somebody has signed in with Bluesky, and all that is left of it are these two rows. With the `did` and `id`
 * of somebody else it is them on another device, and with the `did` alone it is them once more, after they
 * have deleted everything.
 */
export function signIn(sql: Sql, { did = newDid(), id = newId() }: { did?: string; id?: string } = {}): SignedIn {
  const token = randomBytes(32).toString("base64url")
  const who = whoIs({ did, id })
  const ready = sql.begin(async (tx) => {
    await tx`
      insert into users (id, did, handle) overriding system value values (${id}::bigint, ${did}, ${handleOf(did)})
      on conflict do nothing`
    await tx`
      insert into sessions (token_hash, user_id)
      values (${createHash("sha256").update(token).digest("hex")}, ${id}::bigint)`
  })
  ready.catch(() => {}) // Whoever waits for it hears of it.
  return { did, id, who, cookie: `session=${token}; ${WHO_COOKIE}=${encodeURIComponent(who)}`, ready }
}
export const handleOf = (did: string) => `${did.slice(-8)}.test`

/** What a browser from when nobody had to sign in is known by. */
export const newKey = () => randomBytes(24).toString("base64url")

/** The cookies of one browser, as far as this site goes. */
export class Cookies {
  readonly #all = new Map<string, string>()

  /** Takes what a page would find in document.cookie, and with it what no page can read. */
  add(text: string): void {
    for (const each of text.split("; ")) this.#set(each)
  }
  /** Does what a reply says, and hands it on. */
  keep(response: Response): Response {
    for (const each of response.headers.getSetCookie()) {
      if (/; Max-Age=0/i.test(each)) this.#all.delete(each.split("=")[0]!)
      else this.#set(each.split(";")[0]!)
    }
    return response
  }
  clear(): void {
    this.#all.clear()
  }
  get(name: string): string | null {
    const value = this.#all.get(name)
    return value === undefined ? null : decodeURIComponent(value)
  }
  toString(): string {
    return [...this.#all].map(([name, value]) => `${name}=${value}`).join("; ")
  }
  #set(text: string): void {
    const at = text.indexOf("=")
    this.#all.set(text.slice(0, at), text.slice(at + 1))
  }
}

export const newQuestion = (body: string, topicId = "topic-a"): Question => ({
  id: `u_${randomUUID().replaceAll("-", "")}`,
  topicId,
  body,
  createdAt: Date.now(),
})

let addresses = 0
/** Everybody has an address of their own, which only counts if the server is behind a proxy. */
const newAddress = () => `10.${(++addresses >> 16) & 255}.${(addresses >> 8) & 255}.${addresses & 255}`

/** An answer the way it travels. How much somebody cares and the rest go along with it. */
export const said = (id: string, choice: Choice | null, at = Date.now(), care: Care = 0, revisit = false): VoteRow => [
  id,
  choice,
  at,
  care,
  revisit,
]

/** The least a browser has to do: remember its cursors, say whose it is, and send requests. Null is a visitor. */
export function person(app: Hono, account: SignedIn | null = signIn(databaseOf(app))) {
  const state = { epoch: null as string | null, since: 0, votesSince: 0 }
  const ip = newAddress()
  const headers = () => ({
    [PROTOCOL_HEADER]: String(PROTOCOL),
    "x-real-ip": ip,
    ...(account && { [WHO_HEADER]: account.who, cookie: account.cookie }),
  })
  const remember = (response: SyncResponse) => {
    state.epoch = response.epoch
    state.since = response.cursor
    state.votesSince = response.votesCursor
    return response
  }
  return {
    account,
    state,
    headers,
    async sync(): Promise<SyncResponse> {
      await account?.ready
      const query = new URLSearchParams({ since: String(state.since), votesSince: String(state.votesSince) })
      if (state.epoch) query.set("epoch", state.epoch)
      const response = await app.request(`/api/sync?${query}`, { headers: headers() })
      if (!response.ok) throw new Error(`sync: ${response.status} ${await response.text()}`)
      return remember((await response.json()) as SyncResponse)
    },
    async raw(body: unknown, extra: Record<string, string> = {}): Promise<Response> {
      await account?.ready
      return app.request("/api/push", {
        method: "POST",
        headers: { ...headers(), "content-type": "application/json", ...extra },
        body: typeof body === "string" ? body : JSON.stringify(body),
      })
    },
    /** Delete everything. */
    async forget(): Promise<Response> {
      await account?.ready
      return app.request("/api/me", { method: "DELETE", headers: headers() })
    },
    async push(votes: Record<string, Choice | null> | VoteRow[], questions: Question[] = []): Promise<SyncResponse> {
      const rows = Array.isArray(votes) ? votes : Object.entries(votes).map(([id, choice]) => said(id, choice))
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
             count(*) filter (where choice = 0)::int as pass, count(*) filter (where choice = -1)::int as disagree,
             count(*) filter (where choice = 1 and care = 1)::int as agree_care,
             count(*) filter (where choice = -1 and care = 1)::int as disagree_care
      from votes group by question_id
    ) v using (question_id)
    where (s.agree, s.pass, s.disagree, s.agree_care, s.disagree_care) is distinct from
          (coalesce(v.agree, 0), coalesce(v.pass, 0), coalesce(v.disagree, 0),
           coalesce(v.agree_care, 0), coalesce(v.disagree_care, 0))`
  return row!.wrong
}

/**
 * Do something at another time, by the clock of this computer. Only what happens at once sees that. The database has
 * a clock of its own, which can be some milliseconds off, so what is to be earlier there has to be a good deal earlier.
 */
export function atAnotherTime<T>(ms: number, work: () => T): T {
  const { now } = Date
  Date.now = () => now.call(Date) + ms
  try {
    return work()
  } finally {
    Date.now = now
  }
}

/** How many are held up by somebody else at this moment. */
export async function heldUp(sql: Sql): Promise<number> {
  const [row] = await sql<{ count: number }[]>`
    select count(*)::int as count from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`
  return row!.count
}

export async function until(check: () => boolean | Promise<boolean>, what: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`Timed out waiting until ${what}`)
    await new Promise((done) => setTimeout(done, 10))
  }
}

/**
 * The same, for what only happens once every older transaction has ended, in all databases on this Postgres.
 * On a busy computer, one that makes or deletes a database for some other test can take a good while.
 */
export const untilSettled = (check: () => Promise<boolean>, what: string): Promise<void> => until(check, what, 60_000)
