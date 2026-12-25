import type { Care, Changes, Choice, LiveMessage, Person, SyncResponse, Topic } from "../shared/protocol.ts"
import type { Sql, Transaction } from "./db.ts"
import { type AskedRecord, mergedInto, whatBecameOf } from "./push.ts"

interface TopicRecord extends Topic {
  hidden: boolean
}
interface QuestionRecord {
  id: string
  topicId: string
  body: string
  createdAt: number
  live: boolean
  by: Person | null
}
interface StatsRecord {
  id: string
  agree: number
  pass: number
  disagree: number
  heat: number | null
  rev: number
  agreeCare: number | null
  disagreeCare: number | null
}
interface VoteRecord {
  questionId: string
  choice: Choice | null
  at: number
  care: Care
  revisit: boolean
}
interface RemovedRecord {
  kind: "topic" | "question"
  id: string
}

export interface PullRequest {
  epoch: string | null
  since: number
  votesSince: number
  userId: string | null
  /** Questions to include whatever the cursors say, because the browser just sent answers to them. */
  touched?: string[]
}

/** With fewer answers, the score of a question says little more than on which days people gave them. */
const ENOUGH_TO_TREND = 5

/** Everything but what comes from the settings and from the session. */
export type Pulled = Omit<SyncResponse, "me" | "contact" | "review">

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
    const { userId } = request

    const [changes, votes, asked] = await Promise.all([
      readChanges(tx, since, horizon, userId, touched),
      userId === null
        ? []
        : tx<VoteRecord[]>`
            select question_id as "questionId", choice, floor(extract(epoch from answered_at) * 1000)::float8 as at,
                   care, revisit
            from votes
            where user_id = ${userId}::bigint
              and (changed_xid >= ${String(votesSince)}::xid8 or question_id = any(${touched}::text[]))`,
      // Questions of their own that nobody else gets to see. Somebody who starts over asks about those again.
      userId === null || reset
        ? []
        : tx<AskedRecord[]>`
            select q.id, q.status, target.id as "into" from questions q ${mergedInto(tx)}
            where q.author_id = ${userId}::bigint and q.status <> 'live' and q.changed_xid >= ${String(since)}::xid8
            union all
            select id, 'hidden', null from removed
            where kind = 'question' and author_id = ${userId}::bigint and changed_xid >= ${String(since)}::xid8`,
    ])
    return {
      ...changes,
      epoch,
      reset,
      votes: votes.map((v) => [v.questionId, v.choice, v.at, v.care, v.revisit]),
      votesCursor: horizon,
      asked: asked.map(whatBecameOf),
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
export async function position(tx: Transaction): Promise<{ epoch: string; horizon: number }> {
  const [row] = await tx<{ epoch: string; horizon: string }[]>`
    select epoch, pg_snapshot_xmin(pg_current_snapshot())::text as horizon from sync_meta`
  return { epoch: row!.epoch, horizon: Number(row!.horizon) }
}

/**
 * Who asked a question `q`, as everybody may know it, or null. Not if they have asked Bluesky to show them
 * only to people who are signed in, because these rows go to everybody, and not if they are gone.
 */
export const askedBy = (sql: Sql | Transaction) => sql`(
  select json_build_object('did', did, 'handle', coalesce(handle, did), 'name', name, 'avatar', avatar)
  from users where id = q.author_id and did is not null and gone_at is null and not private)`

async function readChanges(
  tx: Transaction,
  since: number,
  horizon: number,
  userId: string | null,
  touched: string[],
): Promise<Changes> {
  const from = String(since)
  // Someone starting from nothing has nothing to remove.
  const everything = since === 0
  const [topics, questions, stats, removed] = await Promise.all([
    tx<TopicRecord[]>`
      select id, parent_id as "parentId", name, description, position, hidden
      from topics where changed_xid >= ${from}::xid8 order by position, id`,
    tx<QuestionRecord[]>`
      select id, topic_id as "topicId", body, status = 'live' as live,
             floor(extract(epoch from created_at) * 1000)::float8 as "createdAt", ${askedBy(tx)} as by
      from questions q where changed_xid >= ${from}::xid8 order by id`,
    // A question that has just become visible needs its tallies too, however old they are.
    // One that is waiting for approval is only there for whoever asked it.
    tx<StatsRecord[]>`
      select s.question_id as id, s.agree, s.pass, s.disagree, s.heat, s.rev,
             care_share(s.agree_care, s.agree) as "agreeCare", care_share(s.disagree_care, s.disagree) as "disagreeCare"
      from question_stats s join questions q on q.id = s.question_id
      where (q.status = 'live' and (s.changed_xid >= ${from}::xid8 or q.changed_xid >= ${from}::xid8))
         or (s.question_id = any(${touched}::text[])
             and (q.status = 'live' or q.status = 'review' and q.author_id = ${userId}::bigint))`,
    everything ? [] : tx<RemovedRecord[]>`select kind, id from removed where changed_xid >= ${from}::xid8`,
  ])
  const gone = (kind: RemovedRecord["kind"]) => removed.filter((r) => r.kind === kind).map((r) => r.id)
  return {
    from: since,
    cursor: horizon,
    topics: topics.filter((t) => !t.hidden).map(({ hidden: _, ...topic }) => topic),
    questions: questions
      .filter((q) => q.live)
      .map(({ live: _, by, ...question }) => ({ ...question, ...(by && { by }) })),
    stats: stats.map((s) => [
      s.id,
      s.agree,
      s.pass,
      s.disagree,
      s.heat === null || s.agree + s.pass + s.disagree < ENOUGH_TO_TREND ? null : Math.round(s.heat * 1e4) / 1e4,
      s.rev,
      s.agreeCare,
      s.disagreeCare,
    ]),
    removedTopics: everything ? [] : [...topics.filter((t) => t.hidden).map((t) => t.id), ...gone("topic")],
    removedQuestions: everything ? [] : [...questions.filter((q) => !q.live).map((q) => q.id), ...gone("question")],
  }
}
