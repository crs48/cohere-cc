/**
 * Fills the database on this computer with made-up people and their answers, so that there
 * is something to look at while developing:  npm run demo
 */
import { connect } from "../server/db.ts"

const url = new URL(process.env.DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere")
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
  throw new Error(`Made-up answers are only for a database on this computer, not for ${url.hostname}.`)
}
const PEOPLE = 400

const sql = connect(url.href)
const count = await sql.begin(async (tx) => {
  await tx`select setseed(0.42)`
  await tx`
    insert into users (key_hash)
    select encode(sha256(('demo-' || n)::bytea), 'hex') from generate_series(1, ${PEOPLE}::int) n
    on conflict do nothing`
  const { count } = await tx`
    with
      people as (
        select id from users
        where key_hash in (select encode(sha256(('demo-' || n)::bytea), 'hex') from generate_series(1, ${PEOPLE}::int) n)
      ),
      -- Some questions reach nearly everybody and some hardly anybody. Some unite people and some divide them.
      nature as materialized (
        select id, 0.02 + 0.95 * random() ^ 2 as reach, random() as lean, 0.02 + 0.3 * random() ^ 2 as pass
        from questions where status = 'live'
      )
    insert into votes (user_id, question_id, choice, answered_at)
    select people.id, nature.id,
      case when dice.a < pass then 0 when dice.b < lean then 1 else -1 end,
      now() - dice.c * interval '30 days'
    from nature
    cross join people
    cross join lateral (select random() a, random() b, random() c, random() d where people.id > 0) dice
    where dice.d < reach
    on conflict do nothing`
  // As if some of them had been answered long ago.
  await tx`update question_stats set heat = heat - 12 * random() where heat is not null`
  return count
})
console.log(`${count} made-up answers added.`)
await sql.end()
