import { createHash, timingSafeEqual } from "node:crypto"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { z } from "zod"
import { checkBody, tidyBody } from "../shared/ask.ts"
import type { Person, Question } from "../shared/protocol.ts"
import { type Queue, REVIEW_HEADER, type Settled, type Verdict } from "../shared/review.ts"
import type { Sql, Transaction } from "./db.ts"
import { type AskedRecord, mergedInto } from "./push.ts"
import { rateLimit } from "./ratelimit.ts"
import { askedBy } from "./sync.ts"

/** Plenty for one sitting. The rest moves up as these are dealt with. */
const AT_ONCE = 200

const id = z.string().regex(/^[A-Za-z0-9_-]{4,64}$/)
const verdict = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), body: z.string().max(1000), topicId: z.string().regex(/^[\w-]{1,40}$/) }),
  z.object({ action: z.literal("merge"), into: id }),
  z.object({ action: z.literal("decline") }),
])

export interface ReviewOptions {
  sql: Sql
  /** Whoever has it decides what everybody gets to see. Null if nobody has. */
  key: string | null
  caller: (c: Context) => string
}

/** What the owners' page asks for. See shared/review.ts. */
export function createReview({ sql, key, caller }: ReviewOptions): Hono {
  const api = new Hono()
  const tries = rateLimit({ burst: 10, perSecond: 10 / 3600 })

  api.use(async (c, next) => {
    if (key === null) return c.json({ error: "not set up" }, 404)
    // Paid for before anybody hears whether the key was right. Whoever has the right one gets it back.
    if (!tries.take(caller(c))) {
      c.header("Retry-After", "360")
      return c.json({ error: "too many tries" }, 429)
    }
    if (!isSame(decode(c.req.header(REVIEW_HEADER)), key)) return c.json({ error: "wrong key" }, 403)
    tries.charge(caller(c), -1)
    return next()
  })

  api.get("/", async (c) => c.json(await readQueue(sql)))

  api.post("/:id", bodyLimit({ maxSize: 4 * 1024 }), async (c) => {
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.json({ error: "invalid" }, 415)
    const which = id.safeParse(c.req.param("id"))
    const what = verdict.safeParse(await c.req.json().catch(() => null))
    if (!which.success || !what.success) return c.json({ error: "invalid" }, 400)
    return c.json(await settle(sql, which.data, what.data))
  })

  return api
}

/** Hashes are all of the same length, and how long it takes to compare them says nothing about the key. */
const isSame = (a: string, b: string): boolean => timingSafeEqual(hash(a), hash(b))
const hash = (text: string) => createHash("sha256").update(text).digest()

function decode(header = ""): string {
  try {
    return decodeURIComponent(header)
  } catch {
    return header
  }
}

async function readQueue(sql: Sql): Promise<Queue> {
  const rows = await sql<(Omit<Question, "by"> & { by: Person | null; total: number })[]>`
    select id, topic_id as "topicId", body, floor(extract(epoch from created_at) * 1000)::float8 as "createdAt",
           ${askedBy(sql)} as by, count(*) over ()::int as total
    from questions q where status = 'review' order by created_at, id limit ${AT_ONCE}`
  return {
    waiting: rows.map(({ total: _, by, ...question }) => ({ ...question, ...(by && { by }) })),
    total: rows[0]?.total ?? 0,
  }
}

/**
 * Do what an owner has decided. Safe to repeat, and if two of them decide at once, the first one
 * has the say: whatever has been settled stays the way it is.
 */
async function settle(sql: Sql, id: string, verdict: Verdict): Promise<Settled> {
  return sql.begin(async (tx) => {
    // For a moment, nobody else changes a question or adds one with the same words, and its author
    // cannot answer it while the answer is being moved. Reading goes on. Everybody takes these two
    // in this order, so that nobody waits in a circle.
    if (verdict.action === "merge") await tx`lock table votes in share row exclusive mode`
    await tx`lock table questions in share row exclusive mode`

    const [question] = await tx<Omit<AskedRecord, "id">[]>`
      select q.status, target.id as "into" from questions q ${mergedInto(tx)} where q.id = ${id}`
    if (!question) return { done: "gone", already: true }
    const { status, into } = question
    if (status !== "review") return { done: status === "live" ? status : into ? "merged" : "declined", already: true }

    if (verdict.action === "publish") return publish(tx, id, verdict)
    if (verdict.action === "merge") return merge(tx, id, verdict.into)
    await tx`update questions set status = 'hidden' where id = ${id}`
    return { done: "declined", already: false }
  })
}

async function publish(tx: Transaction, id: string, edited: { body: string; topicId: string }): Promise<Settled> {
  const body = tidyBody(edited.body)
  const problem = checkBody(body)
  if (problem) return { problem }

  const [check] = await tx<{ topic: boolean; same: string | null }[]>`
    select exists (select from topics where id = ${edited.topicId} and not hidden) as topic,
           (select id from questions where status = 'live' and fingerprint = fingerprint(${body})) as same`
  if (!check!.topic) return { problem: "topic" }
  if (check!.same) return { problem: "duplicate", into: check!.same }

  // To everybody else it is new only now, so it goes to the top of the new ones.
  await tx`
    update questions set status = 'live', body = ${body}, topic_id = ${edited.topicId}, created_at = now()
    where id = ${id}`
  return { done: "live", already: false }
}

async function merge(tx: Transaction, id: string, into: string): Promise<Settled> {
  const [target] = await tx`select from questions where id = ${into} and status = 'live'`
  if (!target) return { problem: "into" }

  // Its author may have answered the other one as well. Then that is the answer that counts, unless
  // they have taken it back, and have answered this one since.
  await tx`
    insert into votes (user_id, question_id, choice, answered_at, day)
    select user_id, ${into}, choice, answered_at, day from votes where question_id = ${id} and choice is not null
    on conflict (user_id, question_id) do update
      set choice = excluded.choice, answered_at = excluded.answered_at, day = excluded.day
      where votes.choice is null and votes.answered_at < excluded.answered_at`
  await tx`delete from votes where question_id = ${id}`
  // This one may have been public before, with others joined to it. They go along as well.
  await tx`update questions set merged_into = ${into} where merged_into = ${id}`
  await tx`update questions set status = 'hidden', merged_into = ${into} where id = ${id}`
  return { done: "merged", already: false }
}
