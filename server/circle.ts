import type { CircleResponse, CircleRow, Neighbor, PeopleResponse } from "../shared/people.ts"
import type { Me } from "../shared/protocol.ts"
import type { Sql, Transaction } from "./db.ts"
import { position } from "./sync.ts"

const MOST_PEOPLE = 1_000

/** Everybody here whom somebody follows on Bluesky, or who follows them. */
const circleOf = (sql: Sql | Transaction, me: Me) => sql`
  circle as materialized (
    select id, bool_or(following) as following, bool_or(follower) as follower
    from (
      select u.id, true as following, false as follower
      from follows f join users u on u.did = f.subject where f.follower = ${me.id}::bigint
      union all
      select f.follower, false, true from follows f where f.subject = ${me.did}
    ) as either join users u using (id)
    where u.gone_at is null and u.id <> ${me.id}::bigint
    group by id
  )`

/** What the people around somebody say: everything, or what is new since the last time. */
export async function readCircle(sql: Sql, me: Me, request: { epoch: string | null; since: number }) {
  return sql.begin("isolation level repeatable read read only", async (tx): Promise<CircleResponse> => {
    // After a few times, Postgres would use one plan for every "since". For large circles that takes six times as long.
    await tx`set local plan_cache_mode = force_custom_plan`
    const { epoch, horizon } = await position(tx)
    const reset = request.epoch !== epoch || request.since <= 0 || request.since > horizon
    const from = String(request.since)
    // A question that waited until now has answers from before, those of whoever asked it.
    const news = tx`
      and v.question_id in (
        select question_id from votes join circle on circle.id = user_id where changed_xid >= ${from}::xid8
        union all
        select id from questions where changed_xid >= ${from}::xid8)`
    const [[size], rows] = await Promise.all([
      tx<Pick<CircleResponse, "ready" | "following" | "followers">[]>`
        with ${circleOf(tx, me)}
        select (select follows_at is not null from users where id = ${me.id}::bigint) as ready,
               count(*) filter (where following)::int as following, count(*) filter (where follower)::int as followers
        from circle`,
      tx`
        with ${circleOf(tx, me)}
        select v.question_id,
               count(*) filter (where c.following and v.choice = 1)::int,
               count(*) filter (where c.following and v.choice = 0)::int,
               count(*) filter (where c.following and v.choice = -1)::int,
               count(*) filter (where c.follower and v.choice = 1)::int,
               count(*) filter (where c.follower and v.choice = 0)::int,
               count(*) filter (where c.follower and v.choice = -1)::int
        from circle c
        join votes v on v.user_id = c.id
        join questions q on q.id = v.question_id and q.status = 'live'
        where true ${reset ? tx`` : news}
        group by v.question_id
        -- If all of them have taken their answers back, that is news as well, but nothing to begin with.
        having ${!reset} or count(v.choice) > 0`.values(),
    ])
    return { epoch, cursor: horizon, reset, ...size!, rows: rows as unknown as CircleRow[] }
  })
}

/** Who is around somebody, and how much the two have in common. Passing says nothing, so it does not count. */
export async function readPeople(sql: Sql, me: Me): Promise<PeopleResponse> {
  const [[row], people] = await Promise.all([
    sql<{ ready: boolean }[]>`select follows_at is not null as ready from users where id = ${me.id}::bigint`,
    sql<Neighbor[]>`
      with ${circleOf(sql, me)}, common as (
        select v.user_id as id, count(*)::int as questions, count(*) filter (where v.choice = mine.choice)::int as same
        from circle c
        join votes v on v.user_id = c.id and v.choice <> 0
        join votes mine on mine.user_id = ${me.id}::bigint and mine.question_id = v.question_id and mine.choice <> 0
        join questions q on q.id = v.question_id and q.status = 'live'
        group by v.user_id
      )
      select u.did, coalesce(u.handle, u.did) as handle, u.name, u.avatar, c.following, c.follower,
             coalesce(questions, 0) as "both", coalesce(same, 0) as same
      from circle c join users u using (id) left join common using (id)
      order by coalesce(questions, 0) desc, handle, did limit ${MOST_PEOPLE}`,
  ])
  return { ready: row?.ready ?? false, people }
}
