import { createHash } from "node:crypto"
import type { Context } from "hono"
import { deleteCookie, getCookie } from "hono/cookie"
import { OLD_KEY_HEADER } from "../shared/protocol.ts"
import type { Sql } from "./db.ts"
import { forget } from "./forget.ts"

/**
 * When nobody had to sign in, each browser made up a random key, and kept it in its storage and in a
 * cookie. What it answered still counts, without a name. Nothing but the key says whose that was, so
 * whoever has it can ask how much there is, and can have it deleted. That is all it is good for now.
 */
const COOKIE = "cohere_key"
const VALID_KEY = /^[A-Za-z0-9_-]{22,64}$/

const hashesOf = (c: Context): string[] =>
  [getCookie(c, COOKIE), c.req.header(OLD_KEY_HEADER)].flatMap((key) =>
    key && VALID_KEY.test(key) ? [createHash("sha256").update(key).digest("hex")] : [],
  )

export async function countBefore(c: Context, sql: Sql): Promise<number> {
  const [row] = await sql<{ answers: number }[]>`
    select count(*)::int as answers from votes join users on users.id = user_id
    where key_hash = any(${hashesOf(c)}::text[]) and choice is not null`
  return row!.answers
}

export async function forgetBefore(c: Context, sql: Sql): Promise<void> {
  const hashes = [...new Set(hashesOf(c))].sort()
  if (hashes.length > 0) {
    // During a deployment an answer may still be on its way to the server from before. It must not work any
    // more either, so a key that nobody has seen yet gets a row for a moment, and the database a note of it.
    const rows = await sql<{ id: string }[]>`
      insert into users (key_hash) select unnest(${hashes}::text[])
      on conflict (key_hash) do update set key_hash = excluded.key_hash
      returning id::text`
    await forget(
      sql,
      rows.map(({ id }) => id),
    )
  }
  deleteCookie(c, COOKIE, { path: "/" })
}
