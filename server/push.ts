import { z } from "zod"
import { checkBody, tidyBody } from "../shared/ask.ts"
import {
  type AskResult,
  MAX_QUESTIONS_PER_PUSH,
  MAX_VOTES_PER_PUSH,
  type PushRequest,
  type Question,
  type VoteRow,
} from "../shared/protocol.ts"
import type { Sql } from "./db.ts"

const ASKS_PER_DAY = 20

const cursor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const time = z.number().nonnegative().max(8.64e15)
const vote = z.tuple([
  z.string().regex(/^[A-Za-z0-9_-]{4,64}$/),
  z.union([z.literal(-1), z.literal(0), z.literal(1)]),
  time,
])
const question = z.object({
  // The prefix keeps made-up ids clear of the starter questions'.
  id: z.string().regex(/^u_[A-Za-z0-9]{12,32}$/),
  topicId: z.string().regex(/^[\w-]{1,40}$/),
  body: z.string().max(1000),
  createdAt: time,
})
const push = z.object({
  epoch: z.string().max(64).nullable(),
  since: cursor,
  votesSince: cursor,
  votes: z.array(z.unknown()).max(MAX_VOTES_PER_PUSH),
  questions: z.array(z.unknown()).max(MAX_QUESTIONS_PER_PUSH),
})

/**
 * Read a request, or return null if it makes no sense. A single bad item is dropped and
 * the rest kept, because a browser that is refused outright would send the same batch
 * again forever.
 */
export function parsePush(input: unknown): PushRequest | null {
  const parsed = push.safeParse(input)
  if (!parsed.success) return null
  return {
    ...parsed.data,
    votes: keepValid(vote, parsed.data.votes),
    questions: keepValid(question, parsed.data.questions),
  }
}

function keepValid<T>(schema: z.ZodType<T>, items: unknown[]): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * Save answers. One statement, so a batch lands completely or not at all.
 *
 * Safe to repeat: an answer only counts if it is newer than the one on record, and the
 * tallies follow from the rows themselves (see count_vote in the migration), so sending
 * the same batch twice cannot count anybody twice.
 */
export async function recordVotes(sql: Sql, userId: string, votes: VoteRow[]): Promise<void> {
  // One statement may not touch the same row twice, so keep the last answer to each question.
  const latest = new Map<string, VoteRow>()
  for (const vote of votes) {
    const seen = latest.get(vote[0])
    if (!seen || seen[2] <= vote[2]) latest.set(vote[0], vote)
  }
  if (latest.size === 0) return
  const rows = [...latest.values()]

  await sql`
    insert into votes (user_id, question_id, choice, answered_at)
    select ${userId}::bigint, q.id, v.choice,
           -- Only the browser knows in which order its owner said things, so its clock decides, right
           -- or wrong. A time that makes no sense at all must not stand in the way of every later one.
           least(to_timestamp(v.at / 1000), now() + interval '1 day')
    from unnest(
      ${rows.map((r) => r[0])}::text[],
      ${rows.map((r) => r[1])}::smallint[],
      ${rows.map((r) => r[2])}::float8[]
    ) as v (question_id, choice, at)
    join questions q on q.id = v.question_id
      -- Until a question is approved, it is only there for whoever asked it.
      and (q.status = 'live' or q.status = 'review' and q.author_id = ${userId}::bigint)
    -- Everybody takes locks in the same order, so two busy batches never wait on each other.
    order by q.id
    on conflict (user_id, question_id) do update
      set choice = excluded.choice, answered_at = excluded.answered_at
      where votes.answered_at < excluded.answered_at`
}

interface AskOptions {
  /** Hold the question back until somebody approves it. */
  review: boolean
  /** Asked once for each question that would be added. */
  allow: () => boolean
}

export async function addQuestions(
  sql: Sql,
  userId: string,
  questions: Question[],
  options: AskOptions,
): Promise<AskResult[]> {
  const results: AskResult[] = []
  for (const question of questions) results.push(await addQuestion(sql, userId, question, options))
  return results
}

async function addQuestion(
  sql: Sql,
  userId: string,
  { id, topicId, body: typed }: Question,
  { review, allow }: AskOptions,
): Promise<AskResult> {
  const body = tidyBody(typed)
  const problem = checkBody(body)
  if (problem) return { id, status: "rejected", problem }

  // They may have sent it before, without ever getting the reply.
  const before = await find(sql, userId, id)
  if (before) return before

  const [check] = await sql<{ topic: boolean; removed: boolean; asked: number }[]>`
    select exists (select from topics where id = ${topicId} and not hidden) as topic,
           exists (select from questions where status = 'hidden' and fingerprint = fingerprint(${body})) as removed,
           (select count(*)::int from questions
            where author_id = ${userId}::bigint and created_at > now() - interval '1 day') as asked`
  if (!check!.topic) return { id, status: "rejected", problem: "topic" }
  // What the owner has taken down does not come back because somebody asks it again.
  if (check!.removed) return { id, status: "rejected" }
  if (check!.asked >= ASKS_PER_DAY || !allow()) return { id, status: "rejected", problem: "limit" }

  const status = review ? "review" : "live"
  const added = await sql`
    insert into questions (id, topic_id, body, author_id, status)
    values (${id}, ${topicId}, ${body}, ${userId}::bigint, ${status})
    on conflict do nothing
    returning id`
  if (added.length > 0) return { id, status }
  // Two tabs can send the same question in the same instant.
  return (await find(sql, userId, id)) ?? { id, status: "rejected", problem: "duplicate" }
}

export interface AskedRecord {
  id: string
  status: "live" | "review" | "hidden"
}
export const whatBecameOf = ({ id, status }: AskedRecord): AskResult =>
  status === "hidden" ? { id, status: "rejected", problem: "declined" } : { id, status }

/** What became of a question this person sent before, or null if it never got here. */
async function find(sql: Sql, userId: string, id: string): Promise<AskResult | null> {
  const [mine] = await sql<AskedRecord[]>`
    select id, status from questions where id = ${id} and author_id = ${userId}::bigint
    union all
    select id, 'hidden' from removed where kind = 'question' and id = ${id}`
  return mine ? whatBecameOf(mine) : null
}
