/**
 * Fills the database on this computer with made-up people and their answers, and then plays a Bluesky
 * where you can be any of them, so that there is something to look at while developing:  npm run demo
 */
import { join } from "node:path"
import { connect } from "../server/db.ts"
import { migrate, seed } from "../server/migrate.ts"
import { startBluesky } from "../tests/bluesky.ts"

const url = new URL(process.env.DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere")
if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
  throw new Error(`Made-up answers are only for a database on this computer, not for ${url.hostname}.`)
}
/** The one that BLUESKY_API leads to in package.json. */
const PORT = 3002

/** Nobody can have a handle like this for real. */
const somebody = (first: string, last: string, follows: string[] = []) => ({
  did: `did:plc:${(first + last).toLowerCase().padEnd(24, "a")}`,
  handle: `${first}-${last}.test`.toLowerCase(),
  name: `${first} ${last}`,
  follows,
})
const FIRST = "Ada Ben Cleo Dan Eva Finn Gus Hana Ida Jon Kim Leo Mia Nia Oto Pia Quin Rosa Sam Tara"
const LAST = "Adler Berg Cole Diaz Engel Fox Gray Holm Iyer Jung Kato Lund Moss Nagy Okoye Park Reed Silva Tran Voss"

// Think of them as standing in a line. Neighbours think alike, and the two ends hardly ever agree.
const people = LAST.split(" ").flatMap((last) => FIRST.split(" ").map((first) => somebody(first, last)))
// Everybody follows some people nearby, only a few of whom follow them back, and the same five famous ones.
const NEARBY = new Set([-32, -19, -11, -6, -3, -1, 1, 2, 4, 7, 12, 20, 33])
for (const [here, person] of people.entries()) {
  const theirs = people.filter((_, there) => there !== here && (there % 80 === 0 || NEARBY.has(there - here)))
  person.follows = theirs.map(({ did }) => did)
}

const sql = connect(url.href, { patient: true })
const root = join(import.meta.dirname, "..")
await migrate(sql, root)
await seed(sql, root)
const count = await sql.begin(async (tx) => {
  await tx`set local statement_timeout = 0`
  await tx`select setseed(0.42)`
  const line = people.map((person, i) => ({ ...person, side: (2 * i) / (people.length - 1) - 1 }))
  const { count } = await tx`
    with
      line as (
        select * from jsonb_to_recordset(${JSON.stringify(line)}::text::jsonb)
          as each (did text, handle text, name text, follows text[], side float8)
      ),
      -- Nobody ever has to look after them, and the real Bluesky does not know them.
      people as (
        insert into users (did, handle, name, follows_at, follows_count, profile_at)
        select did, handle, name, now(), cardinality(follows), 'infinity' from line
        on conflict do nothing
        returning id, did
      ),
      lists as (
        insert into follows (follower, subject) select id, unnest(follows) from people join line using (did)
      ),
      -- Some questions reach nearly everybody and some hardly anybody. Some unite people, and some divide
      -- one end of the line from the other. Some are the talk of the day, and some were a while ago. And some
      -- leave most people cold.
      nature as materialized (
        select id, 0.02 + 0.95 * random() ^ 2 as reach, random() as lean, 2 * random() - 1 as pull,
               0.02 + 0.3 * random() ^ 2 as pass, 12 * random() as age, 0.7 * random() ^ 2 as fire
        from questions where status = 'live'
      )
    insert into votes (user_id, question_id, choice, answered_at, day, care)
    select people.id, nature.id,
      case when dice.a < pass then 0 when dice.b < lean + pull * side then 1 else -1 end,
      now() - age * interval '1 day', today() - age,
      case when dice.a < pass then 0 when dice.d < fire then 1 when dice.d > 0.9 then -1 else 0 end
    from nature
    cross join people join line using (did)
    -- These look at both the person and the question. Otherwise Postgres rolls them only once for either.
    cross join lateral (
      select random() a, random() b, random() c, random() d where people.id > 0 and nature.id > ''
    ) dice
    where dice.c < reach
    on conflict do nothing`
  return count
})
await sql.end()
console.log(`${count} made-up answers added.`)

const newcomer = somebody("New", "Here", people[190]!.follows)
const bluesky = await startBluesky([newcomer, ...people], PORT)
console.log(`A made-up Bluesky is at ${bluesky.url}. Everybody follows ${people[0]!.handle}. Sign in as her,`)
console.log(`as anybody else from Ada Adler to Tara Voss, or as ${newcomer.handle}, who has never been here.`)
