import type { Changes, Choice, LiveMessage, SyncResponse, Topic } from "../shared/protocol.ts"
import type { Sql, Transaction } from "./db.ts"

interface TopicRecord extends Topic {
  hidden: boolean
}
interface QuestionRecord {
  id: string
  topicId: string
  body: string
  createdAt: number
  live: boolean
}
interface StatsRecord {
  id: string
  agree: number
  pass: number
  disagree: number
  heat: number | null
  rev: number
}
interface VoteRecord {
  questionId: string
  choice: Choice
  at: number
}

export interface PullRequest {
  epoch: string | null
  since: number
  votesSince: number
  userId: string | null
  /** Questions to include whatever the cursors say, because the browser just sent answers to them. */
  touched?: string[]
}

export type Pulled = Omit<SyncResponse, "key" | "asked">

/**
 * Read everything that changed since the browser's cursors, as of one instant.
 *
 * All of it comes from a single database snapshot. That matters: a browser works out what
 * to show from the tallies plus its own answers, so the two must agree with each other.
 */
export async function pull(sql: Sql, request: PullRequest): Promise<Pulled> {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const { epoch, horizon } = await position(tx)
    // A cursor from another epoch means nothing in this one, and one from the future means nothing at all.
    const reset =
      request.epoch !== epoch || request.since <= 0 || request.since > horizon || request.votesSince > horizon
    const since = reset ? 0 : request.since
    const votesSince = reset ? 0 : request.votesSince
    const touched = request.touched ?? []

    const [changes, votes] = await Promise.all([
      readChanges(tx, since, horizon, request.userId, touched),
      request.userId === null
        ? []
        : tx<VoteRecord[]>`
            select question_id as "questionId", choice, floor(extract(epoch from answered_at) * 1000)::float8 as at
            from votes
            where user_id = ${request.userId}::bigint
              and (changed_xid >= ${String(votesSince)}::xid8 or question_id = any(${touched}::text[]))`,
    ])
    return {
      ...changes,
      epoch,
      reset,
      votes: votes.map((v) => [v.questionId, v.choice, v.at]),
      votesCursor: horizon,
    }
  })
}

/** The part everybody shares, for the live stream. */
export async function pullShared(sql: Sql, since: number): Promise<LiveMessage> {
  return sql.begin("isolation level repeatable read read only", async (tx) => {
    const { epoch, horizon } = await position(tx)
    return { epoch, ...(await readChanges(tx, Math.min(since, horizon), horizon, null, [])) }
  })
}

/** Every transaction older than the horizon has finished, and this snapshot can see its work. */
async function position(tx: Transaction): Promise<{ epoch: string; horizon: number }> {
  const [row] = await tx<{ epoch: string; horizon: string }[]>`
    select epoch, pg_snapshot_xmin(pg_current_snapshot())::text as horizon from sync_meta`
  return { epoch: row!.epoch, horizon: Number(row!.horizon) }
}

async function readChanges(
  tx: Transaction,
  since: number,
  horizon: number,
  userId: string | null,
  touched: string[],
): Promise<Changes> {
  const from = String(since)
  const [topics, questions, stats] = await Promise.all([
    tx<TopicRecord[]>`
      select id, parent_id as "parentId", name, description, position, hidden
      from topics where changed_xid >= ${from}::xid8 order by position, id`,
    tx<QuestionRecord[]>`
      select id, topic_id as "topicId", body, status = 'live' as live,
             floor(extract(epoch from created_at) * 1000)::float8 as "createdAt"
      from questions where changed_xid >= ${from}::xid8 order by id`,
    // A question that has just become visible needs its tallies too, however old they are.
    // One that is waiting for approval is only there for whoever asked it.
    tx<StatsRecord[]>`
      select s.question_id as id, s.agree, s.pass, s.disagree, s.heat, s.rev
      from question_stats s join questions q on q.id = s.question_id
      where (q.status = 'live' and (s.changed_xid >= ${from}::xid8 or q.changed_xid >= ${from}::xid8))
         or (s.question_id = any(${touched}::text[])
             and (q.status = 'live' or q.status = 'review' and q.author_id = ${userId}::bigint))`,
  ])
  const everything = since === 0
  return {
    from: since,
    cursor: horizon,
    topics: topics.filter((t) => !t.hidden).map(({ hidden: _, ...topic }) => topic),
    questions: questions.filter((q) => q.live).map(({ live: _, ...question }) => question),
    stats: stats.map((s) => [
      s.id,
      s.agree,
      s.pass,
      s.disagree,
      s.heat === null ? null : Math.round(s.heat * 1e4) / 1e4,
      s.rev,
    ]),
    // Someone starting from nothing has nothing to remove.
    removedTopics: everything ? [] : topics.filter((t) => t.hidden).map((t) => t.id),
    removedQuestions: everything ? [] : questions.filter((q) => !q.live).map((q) => q.id),
  }
}
