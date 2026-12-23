import { createHash } from "node:crypto"
import type { Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { KEY_HEADER } from "../shared/protocol.ts"
import type { Sql } from "./db.ts"

/**
 * Who is this? There are no accounts. Each browser makes up a random key and keeps it in
 * two places: its own database, and a cookie the server sets. Browsers clear the two on
 * different schedules (Safari drops site storage after a week away, but keeps the cookie),
 * so either one is enough to be recognised. The server stores only a hash of the key, and
 * only once somebody answers something.
 */
export interface Identity {
  key: string | null
  /** Null for somebody who has not answered anything yet. */
  userId: string | null
  /** Whether the cookie alone was enough to tell. */
  fromCookie: boolean
  /** This comes from a page that has not heard yet that they deleted everything. */
  forgotten: boolean
}

const COOKIE = "cohere_key"
const VALID_KEY = /^[A-Za-z0-9_-]{22,64}$/

const hash = (key: string) => createHash("sha256").update(key).digest("hex")

const keysOf = (c: Context) => ({ cookie: valid(getCookie(c, COOKIE)), header: valid(c.req.header(KEY_HEADER)) })
const valid = (key: string | undefined) => (key && VALID_KEY.test(key) ? key : null)
const present = (key: string | null) => key !== null

export async function identify(c: Context, sql: Sql): Promise<Identity> {
  const { cookie, header } = keysOf(c)
  const keys = [cookie, header].filter(present)
  if (keys.length === 0) return { key: null, userId: null, fromCookie: false, forgotten: false }

  const hashes = keys.map(hash)
  const rows = await sql<{ keyHash: string; userId: string | null }[]>`
    select key_hash as "keyHash", id::text as "userId" from users where key_hash = any(${hashes}::text[])
    union all
    select key_hash, null from forgotten where key_hash = any(${hashes}::text[])`
  const isForgotten = (key: string) => rows.some((row) => row.keyHash === hash(key) && row.userId === null)
  const forgotten = header !== null && isForgotten(header)

  // An old cookie is no trouble. The next answer replaces it.
  const usable = keys.filter((key) => !isForgotten(key))
  for (const key of usable) {
    const user = rows.find((row) => row.keyHash === hash(key))
    if (user) return { key, userId: user.userId, fromCookie: key === cookie, forgotten }
  }
  const key = usable[0] ?? null
  return { key, userId: null, fromCookie: key !== null && key === cookie, forgotten }
}

/**
 * Safe to repeat: if a reply gets lost and the browser tries again, it is still one person.
 * Null if they have deleted everything in the meantime.
 */
export async function register(sql: Sql, key: string): Promise<string | null> {
  const [user] = await sql<{ id: string }[]>`
    insert into users (key_hash) values (${hash(key)})
    on conflict (key_hash) do update set key_hash = excluded.key_hash
    returning id::text`
  // A statement of its own, because the one above may have had to wait for exactly that.
  const late = await sql`
    delete from users where id = ${user!.id}::bigint and key_hash in (select key_hash from forgotten) returning id`
  return late.length > 0 ? null : user!.id
}

export function remember(c: Context, key: string, secure: boolean): void {
  setCookie(c, COOKIE, key, { path: "/", httpOnly: true, sameSite: "Lax", secure, maxAge: 400 * 24 * 60 * 60 })
}

/** Delete a person and every answer they gave, for good. Questions they asked stay, with no author. */
export async function forget(c: Context, sql: Sql): Promise<void> {
  const { cookie, header } = keysOf(c)
  const hashes = [cookie, header].filter(present).map(hash)
  if (hashes.length > 0) {
    await sql.begin(async (tx) => {
      // Take the locks in the order everybody else does, so that nobody waits in a circle.
      await tx`lock table votes in row exclusive mode`
      // Whatever another tab is just sending comes either before this or after it. That goes for
      // a very first answer as well, so somebody we do not know yet gets a row for a moment.
      await tx`insert into users (key_hash) select unnest(${hashes}::text[]) on conflict do nothing`
      await tx`select from users where key_hash = any(${hashes}::text[]) order by id for update`
      await tx`
        select from question_stats
        where question_id in (
          select question_id from votes join users on users.id = user_id
          where key_hash = any(${hashes}::text[])
        )
        order by question_id for update`
      // The database makes a note of it, so that none of these keys ever works again.
      await tx`delete from users where key_hash = any(${hashes}::text[])`
    })
  }
  deleteCookie(c, COOKIE, { path: "/" })
}
