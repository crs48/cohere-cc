import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, test } from "node:test"
import { connect, type Sql } from "../server/db.ts"
import { migrate } from "../server/migrate.ts"
import type { Choice } from "../shared/protocol.ts"
import { addQuestions, countMismatches, newDatabase, newKey, root } from "./helpers.ts"

/** What the migration has to do with a database from before, and with a server from before that still uses it. */

const LAST = "0007_people.sql"

let sql: Sql
let drop: () => Promise<void>
beforeEach(async () => {
  const database = await newDatabase()
  sql = connect(database.url)
  drop = database.drop
})
afterEach(async () => {
  await sql.end({ timeout: 5 })
  await drop()
})

/** Everything but the last migration. */
async function migrateBefore(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "cohere-before-"))
  await cp(join(root, "migrations"), join(directory, "migrations"), { recursive: true })
  await rm(join(directory, "migrations", LAST))
  await migrate(sql, directory)
}
const addTopic = () => sql`insert into topics (id, name) values ('topic-a', 'Topic A')`
const totalOf = async (id: string) =>
  Object.values((await sql`select agree, pass, disagree from question_stats where question_id = ${id}`)[0]!)

const hash = (key: string) => createHash("sha256").update(key).digest("hex")
/** The statements of the server from before, word for word. It knows nothing but keys. */
const old = {
  async recognise(key: string): Promise<string | null | undefined> {
    const [row] = await sql<{ userId: string | null }[]>`
      select key_hash as "keyHash", id::text as "userId" from users where key_hash = any(${[hash(key)]}::text[])
      union all
      select key_hash, null from forgotten where key_hash = any(${[hash(key)]}::text[])`
    return row?.userId
  },
  async register(key: string): Promise<string | null> {
    const [user] = await sql<{ id: string }[]>`
      insert into users (key_hash) values (${hash(key)})
      on conflict (key_hash) do update set key_hash = excluded.key_hash
      returning id::text`
    const late = await sql`
      delete from users where id = ${user!.id}::bigint and key_hash in (select key_hash from forgotten) returning id`
    return late.length > 0 ? null : user!.id
  },
  answer: (userId: string, id: string, choice: Choice, at = Date.now()) => sql`
    insert into votes (user_id, question_id, choice, answered_at)
    select ${userId}::bigint, q.id, v.choice, least(to_timestamp(v.at / 1000), now() + interval '1 day')
    from unnest(${[id]}::text[], ${[choice]}::smallint[], ${[at]}::float8[]) as v (question_id, choice, at)
    join questions q on q.id = v.question_id
      and (q.status = 'live' or q.status = 'review' and q.author_id = ${userId}::bigint)
    order by q.id
    on conflict (user_id, question_id) do update
      set choice = excluded.choice, answered_at = excluded.answered_at
      where votes.answered_at < excluded.answered_at`,
  ask: (userId: string, id: string, body: string) => sql`
    insert into questions (id, topic_id, body, author_id, status)
    values (${id}, 'topic-a', ${body}, ${userId}::bigint, 'live') on conflict do nothing returning id`,
  async forget(key: string): Promise<void> {
    const hashes = [hash(key)]
    await sql.begin(async (tx) => {
      await tx`lock table votes in row exclusive mode`
      await tx`insert into users (key_hash) select unnest(${hashes}::text[]) on conflict do nothing`
      await tx`select from users where key_hash = any(${hashes}::text[]) order by id for update`
      await tx`
        select from question_stats
        where question_id in (
          select question_id from votes join users on users.id = user_id
          where key_hash = any(${hashes}::text[])
        )
        order by question_id for update`
      await tx`delete from users where key_hash = any(${hashes}::text[])`
    })
  },
}

test("the server from before works on it for the seconds until the new one takes over", async () => {
  await migrate(sql, root)
  await addTopic()
  const [id] = (await addQuestions(sql, 1, "old")) as [string]
  const key = newKey()
  assert.equal(await old.recognise(key), undefined)
  const ann = await old.register(key)
  assert.ok(ann)
  assert.equal(await old.register(key), ann, "one key is one person")
  assert.equal(await old.recognise(key), ann)
  await old.answer(ann, id, 1)
  await old.answer(ann, id, -1, Date.now() + 1)
  assert.deepEqual(await totalOf(id), [0, 0, 1])
  assert.equal((await old.ask(ann, "u_old1", "Did the old server take this?")).length, 1)

  // Somebody has signed in on the new server already, and the old one leaves them alone.
  const [bob] = await sql<{ id: string }[]>`insert into users (did) values ('did:plc:bob') returning id::text`
  await old.answer(bob!.id, id, 1)
  await old.forget(key)
  assert.deepEqual(await totalOf(id), [1, 0, 0])
  assert.equal(await old.recognise(key), null, "their key is used up")
  assert.equal(await old.register(key), null)
  assert.equal((await sql`select from users where did = 'did:plc:bob'`).length, 1)
  assert.equal((await sql`select from questions where id = 'u_old1' and author_id is null`).length, 1)
  assert.equal(await countMismatches(sql), 0)
})

test("what browsers have answered before stays in the totals, and whoever begins from zero still does", async () => {
  await migrateBefore()
  await addTopic()
  const ids = await addQuestions(sql, 10, "kept")
  const [id] = ids as [string]
  const key = newKey()
  const ann = (await old.register(key))!
  await old.answer(ann, id, 1)
  const tallies = async () => [...(await sql`select agree, heat from question_stats order by question_id`)]
  const before = await tallies()

  assert.deepEqual((await migrate(sql, root)).applied, [LAST])
  assert.deepEqual(await tallies(), before)
  const revs = await sql<{ rev: number }[]>`select rev from question_stats where question_id <> ${id}`
  assert.ok(new Set(revs.map(({ rev }) => rev)).size > 1, "nobody can tell that these have never changed")
  assert.equal(await old.recognise(key), ann)
  const [user] = await sql`select did, private, gone_at from users`
  assert.deepEqual({ ...user }, { did: null, private: false, gone_at: null })

  await sql`insert into users (did) values ('did:plc:bob')`
  await sql`delete from users`
  assert.deepEqual(await totalOf(id), [0, 0, 0])
  assert.equal((await sql`select from forgotten`).length, 2)
})

test("a backup from before can be brought up to date, and so can a mixture of old and new", async () => {
  /** Every part that the migration makes, as the database describes it. */
  const parts = async () =>
    (
      await sql<{ part: string }[]>`
        select concat_ws(' ', table_name, column_name, data_type, is_nullable, column_default) as part
        from information_schema.columns where table_schema = 'public'
        union all select indexdef from pg_indexes where schemaname = 'public'
        union all select pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace
        union all select pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
        union all select pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace
        order by 1`
    ).map(({ part }) => part)
  await migrate(sql, root)
  const wanted = await parts()
  const again = async () => {
    await sql`delete from schema_migrations where name = ${LAST}`
    assert.deepEqual((await migrate(sql, root)).applied, [LAST])
    assert.deepEqual(await parts(), wanted)
  }
  // The tables are the new ones already, and only the list of what has been done is old.
  await again()
  // Some of it is missing.
  await sql`drop table sessions, follows, secrets`
  await sql`drop trigger touch_questions on users`
  await sql`alter table users drop column gone_at, drop constraint users_key_or_did`
  await sql`drop index votes_said`
  await again()
})
