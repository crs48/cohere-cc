import type { Profile } from "../shared/people.ts"
import type { Me, Person } from "../shared/protocol.ts"
import type { Bluesky } from "./bluesky.ts"
import type { Sql } from "./db.ts"

/** Whoever blocks somebody expects it to work soon, but not that we ask Bluesky with every page. */
const REMEMBER_MS = 10 * 60_000

/** Whether one of two people blocks the other. It is an error if Bluesky does not say. */
export function createBlocks(bluesky: Pick<Bluesky, "blocks">, now: () => number = Date.now) {
  const known = new Map<string, { blocked: boolean; until: number }>()
  return async (one: string, other: string): Promise<boolean> => {
    const pair = [one, other].sort().join(" ")
    const remembered = known.get(pair)
    if (remembered && remembered.until > now()) return remembered.blocked
    const blocks = await bluesky.blocks(one, [other], { tries: 1, signal: AbortSignal.timeout(5_000) })
    const blocked = blocks.length > 0
    if (known.size > 10_000) for (const [key, { until }] of known) if (until <= now()) known.delete(key)
    known.set(pair, { blocked, until: now() + REMEMBER_MS })
    return blocked
  }
}

/** Whether somebody could have this DID. Neither Bluesky nor the database has to hear of anything else. */
export const isDid = (text: string): boolean => /^did:[a-z]+:[\w.:%-]{1,2000}$/.test(text)

/** Somebody who is here, and what they said. Null if they are not, or if they are gone from Bluesky. */
export async function readProfile(sql: Sql, me: Me, did: string): Promise<Profile | null> {
  const [row] = await sql<(Person & { id: string; following: boolean; follower: boolean })[]>`
    select id::text, did, coalesce(handle, did) as handle, name, avatar,
           exists (select from follows where follower = ${me.id}::bigint and subject = did) as following,
           exists (select from follows where follower = users.id and subject = ${me.did}) as follower
    from users where did = ${did} and (gone_at is null or id = ${me.id}::bigint)`
  if (!row) return null
  const { id, following, follower, ...person } = row
  // In the order of the questions, because any other would say what they answered first. That somebody
  // passed stays between them and the totals: it is how they can take an answer back.
  const answers = await sql<{ questionId: string; choice: 1 | -1 }[]>`
    select v.question_id as "questionId", v.choice
    from votes v join questions q on q.id = v.question_id and q.status = 'live'
    where v.user_id = ${id}::bigint and v.choice <> 0 order by v.question_id`
  return { person, following, follower, answers: answers.map(({ questionId, choice }) => [questionId, choice]) }
}
