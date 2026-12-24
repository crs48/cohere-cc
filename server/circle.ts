import { type CircleResponse, type CircleRow, ENOUGH, type Neighbor, type PeopleResponse } from "../shared/people.ts"
import type { Me } from "../shared/protocol.ts"
import type { Sql, Transaction } from "./db.ts"
import { rateLimit } from "./ratelimit.ts"
import { position } from "./sync.ts"

const MOST_PEOPLE = 1_000

type Somebody = Pick<Me, "did" | "id">

/** Everybody here whom somebody follows on Bluesky, or who follows them. */
const circleOf = (sql: Sql | Transaction, me: Somebody) => sql`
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
export async function readCircle(sql: Sql, me: Somebody, request: { epoch: string | null; since: number }) {
  return sql.begin("isolation level repeatable read read only", async (tx): Promise<CircleResponse> => {
    // After a few times, Postgres would use one plan for every "since". For large circles that takes six times as long.
    await tx`set local plan_cache_mode = force_custom_plan`
    const [{ epoch: database, horizon }, [circle]] = await Promise.all([
      position(tx),
      tx<(Pick<CircleResponse, "ready" | "following" | "followers"> & { who: string })[]>`
        with ${circleOf(tx, me)}
        select (select follows_at is not null from users where id = ${me.id}::bigint) as ready,
               count(*) filter (where following)::int as following, count(*) filter (where follower)::int as followers,
               md5(coalesce(string_agg(concat(id, following, follower), ' ' order by id), '')) as who
        from circle`,
    ])
    const { who, ...size } = circle!
    // What is new says nothing about somebody who has come or gone since, and may have answered long ago.
    const epoch = `${database} ${who}`
    const reset = request.epoch !== epoch || request.since <= 0 || request.since > horizon
    const from = String(request.since)
    // A question that waited until now has answers from before, those of whoever asked it.
    const news = tx`
      and v.question_id in (
        select question_id from votes join circle on circle.id = user_id
        where changed_xid >= ${from}::xid8 and choice <> 0
        union all
        select id from questions where changed_xid >= ${from}::xid8)`
    const rows = await tx`
      with ${circleOf(tx, me)}
      select v.question_id,
             count(*) filter (where c.following and v.choice = 1)::int,
             count(*) filter (where c.following and v.choice = -1)::int,
             count(*) filter (where c.follower and v.choice = 1)::int,
             count(*) filter (where c.follower and v.choice = -1)::int
      from circle c
      join votes v on v.user_id = c.id and v.choice <> 0
      join questions q on q.id = v.question_id and q.status = 'live'
      where true ${reset ? tx`` : news}
      group by v.question_id`.values()
    return { epoch, cursor: horizon, reset, ...size, rows: rows as unknown as CircleRow[] }
  })
}

/** Enough for everybody who looks at the people around them within an hour or two. */
const MOST_READERS = 500

interface Common {
  id: string
  both: number
  same: number
}

/**
 * Who is around somebody, and how much the two have in common. Passing says nothing, so it does not count.
 *
 * Whoever changes one answer and then looks again could learn from the difference who agrees with it, and after
 * that go on to the next question. So the numbers are not worked out anew every time. What that gives away is
 * about as much as the profiles that somebody can open in the same time.
 */
export function createPeople(sql: Sql, now?: () => number) {
  const looks = rateLimit({ burst: 20, perSecond: 4 / 3600 }, now)
  const known = new Map<string, Common[]>()

  async function compare(me: Somebody): Promise<Common[]> {
    const before = known.get(me.id)
    if (!looks.take(me.id) && before) return before
    const rows = await sql<Common[]>`
      with ${circleOf(sql, me)}
      select v.user_id::text as id, count(*)::int as "both", count(*) filter (where v.choice = mine.choice)::int as same
      from circle c
      join votes v on v.user_id = c.id and v.choice <> 0
      join votes mine on mine.user_id = ${me.id}::bigint and mine.question_id = v.question_id and mine.choice <> 0
      join questions q on q.id = v.question_id and q.status = 'live'
      group by v.user_id having count(*) >= ${ENOUGH}
      order by count(*) desc limit ${MOST_PEOPLE}`
    const common = [...rows]
    known.delete(me.id)
    known.set(me.id, common)
    // The first one is the one that has not been worked out for the longest time.
    if (known.size > MOST_READERS) known.delete(known.keys().next().value!)
    return common
  }

  return async (me: Somebody): Promise<PeopleResponse> => {
    const common = await compare(me)
    const [[row], people] = await Promise.all([
      sql<{ ready: boolean }[]>`select follows_at is not null as ready from users where id = ${me.id}::bigint`,
      sql<Neighbor[]>`
        with ${circleOf(sql, me)}, common as (
          select * from jsonb_to_recordset(${JSON.stringify(common)}::text::jsonb) as each (id bigint, "both" int, same int)
        )
        select u.did, coalesce(u.handle, u.did) as handle, u.name, u.avatar, c.following, c.follower,
               coalesce("both", 0) as "both", coalesce(same, 0) as same
        from circle c join users u using (id) left join common using (id)
        order by coalesce("both", 0) desc, handle, did limit ${MOST_PEOPLE}`,
    ])
    return { ready: row?.ready ?? false, people }
  }
}
