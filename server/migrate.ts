import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Sql } from "./db.ts"

const LOCK = 7_264_015 // any fixed number: it keeps two starting servers from migrating at once

interface SeedArea {
  id: string
  name: string
  description: string
  topics: { id: string; name: string; description: string; questions: { id: string; body: string }[] }[]
}

/** Bring the database up to date. Safe to run on every start, from several servers at once. */
export async function migrate(sql: Sql, root: string): Promise<{ applied: string[] }> {
  const connection = await sql.reserve()
  try {
    // Waiting for another server to finish its migration may take longer than an ordinary query is allowed.
    await connection`set statement_timeout = 0`
    await connection`select pg_advisory_lock(${LOCK})`
    await connection`create table if not exists schema_migrations (
      name text primary key, applied_at timestamptz not null default now())`
    const done = new Set((await connection<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name))

    const applied: string[] = []
    const directory = join(root, "migrations")
    const files = (await readdir(directory)).filter((f) => f.endsWith(".sql")).sort()
    for (const file of files) {
      if (done.has(file)) continue
      const text = await readFile(join(directory, file), "utf8")
      await connection`begin`
      try {
        await connection.unsafe(text)
        await connection`insert into schema_migrations (name) values (${file})`
        await connection`commit`
      } catch (error) {
        await connection`rollback`
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`, { cause: error })
      }
      applied.push(file)
    }
    // Rows that were copied here from another Postgres carry the numbers of its transactions. If
    // this one has not come that far yet, every browser would be sent them again and again.
    for (const table of ["topics", "questions", "question_stats", "votes", "removed"]) {
      await connection`
        update ${connection(table)} set changed_xid = pg_current_xact_id() where changed_xid > pg_current_xact_id()`
    }
    return { applied }
  } finally {
    await connection`select pg_advisory_unlock(${LOCK})`.catch(() => {})
    await connection`reset statement_timeout`.catch(() => {})
    connection.release()
  }
}

/**
 * Load the starter questions from seed/questions.json.
 *
 * Edit that file and deploy to add a question or fix its wording: ids tie each question to
 * its votes, so they survive a rewrite. Unchanged rows are left alone, and whatever you have
 * hidden or deleted in the database stays that way.
 */
export async function seed(sql: Sql, root: string): Promise<void> {
  const areas = JSON.parse(await readFile(join(root, "seed", "questions.json"), "utf8")) as SeedArea[]
  const allTopics = areas.flatMap((area, i) => [
    { id: area.id, parent_id: null as string | null, name: area.name, description: area.description, position: i },
    ...area.topics.map((topic, j) => ({
      id: topic.id,
      parent_id: area.id,
      name: topic.name,
      description: topic.description,
      position: j,
    })),
  ])
  const allQuestions = areas.flatMap((a) => a.topics.flatMap((t) => t.questions.map((q) => ({ ...q, topic_id: t.id }))))

  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK})`
    const removed = await tx<{ kind: string; id: string }[]>`select kind, id from removed`
    const gone = new Set(removed.map(({ kind, id }) => `${kind} ${id}`))
    const topics = allTopics.filter((t) => !gone.has(`topic ${t.id}`) && !gone.has(`topic ${t.parent_id}`))
    const here = new Set(topics.map((topic) => topic.id))
    const questions = allQuestions.filter((q) => !gone.has(`question ${q.id}`) && here.has(q.topic_id))
    await tx`
      insert into topics (id, parent_id, name, description, position)
      select id, parent_id, name, description, position
      from jsonb_to_recordset(${JSON.stringify(topics)}::text::jsonb)
        as t (id text, parent_id text, name text, description text, position int)
      on conflict (id) do update
        set parent_id = excluded.parent_id, name = excluded.name,
            description = excluded.description, position = excluded.position
        where (topics.parent_id, topics.name, topics.description, topics.position)
          is distinct from (excluded.parent_id, excluded.name, excluded.description, excluded.position)`
    await tx`
      insert into questions (id, topic_id, body)
      select id, topic_id, body
      from jsonb_to_recordset(${JSON.stringify(questions)}::text::jsonb) as q (id text, topic_id text, body text)
      -- Somebody may already have asked the same thing. Theirs has the votes, so theirs stays.
      -- One that is still waiting is not there for anybody yet, and can be joined with this one.
      where not exists (
        select from questions other
        where other.fingerprint = fingerprint(q.body) and other.id <> q.id and other.status = 'live')
      on conflict (id) do update
        set topic_id = excluded.topic_id, body = excluded.body
        where (questions.topic_id, questions.body) is distinct from (excluded.topic_id, excluded.body)`
  })
}
