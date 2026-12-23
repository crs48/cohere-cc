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
}

const COOKIE = "cohere_key"
const VALID_KEY = /^[A-Za-z0-9_-]{22,64}$/

const hash = (key: string) => createHash("sha256").update(key).digest("hex")

export async function identify(c: Context, sql: Sql): Promise<Identity> {
  const cookie = getCookie(c, COOKIE)
  const keys = [cookie, c.req.header(KEY_HEADER)].filter((k): k is string => !!k && VALID_KEY.test(k))
  if (keys.length === 0) return { key: null, userId: null, fromCookie: false }

  const known = await sql<{ id: string; keyHash: string }[]>`
    select id::text, key_hash as "keyHash" from users where key_hash = any(${keys.map(hash)}::text[])`
  for (const key of keys) {
    const user = known.find((u) => u.keyHash === hash(key))
    if (user) return { key, userId: user.id, fromCookie: key === cookie }
  }
  return { key: keys[0] ?? null, userId: null, fromCookie: keys[0] === cookie }
}

/** Safe to repeat: if a reply gets lost and the browser tries again, it is still one person. */
export async function register(sql: Sql, key: string): Promise<string> {
  const [user] = await sql<{ id: string }[]>`
    insert into users (key_hash) values (${hash(key)})
    on conflict (key_hash) do update set key_hash = excluded.key_hash
    returning id::text`
  return user!.id
}

export function remember(c: Context, key: string, secure: boolean): void {
  setCookie(c, COOKIE, key, { path: "/", httpOnly: true, sameSite: "Lax", secure, maxAge: 400 * 24 * 60 * 60 })
}

/** Delete a person and every answer they gave. Questions they asked stay, with no author. */
export async function forget(c: Context, sql: Sql, userId: string | null): Promise<void> {
  if (userId !== null) {
    await sql.begin(async (tx) => {
      // Take the locks in the order everybody else does, so that nobody waits in a circle.
      await tx`lock table votes in row exclusive mode`
      await tx`
        select from question_stats
        where question_id in (select question_id from votes where user_id = ${userId}::bigint)
        order by question_id for update`
      await tx`delete from users where id = ${userId}::bigint`
    })
  }
  deleteCookie(c, COOKIE, { path: "/" })
}
