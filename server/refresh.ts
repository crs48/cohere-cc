import { setTimeout as sleep } from "node:timers/promises"
import type { Me } from "../shared/protocol.ts"
import { type Account, type Bluesky, PROFILES_AT_ONCE, Refused } from "./bluesky.ts"
import type { Sql, Transaction } from "./db.ts"
import { forget } from "./forget.ts"
import { reasonOf } from "./reason.ts"

/** Only the server that holds this lock looks after everybody. While a new version starts, there are two. */
const LOCK = 7_264_016
const ROUND_MS = 60_000
/** For whoever is followed by more people here, looking for blocks among all of them would take too many requests. */
const MOST_FOLLOWERS = 300

type Somebody = Pick<Me, "did" | "id">

export type Refresher = ReturnType<typeof createRefresher>

/**
 * Keeps our copy of what Bluesky knows: who people are, and whom they follow. Nobody ever waits for this.
 * Whenever something goes wrong here, everything stays as it was, and is tried again later.
 */
export function createRefresher(sql: Sql, bluesky: Bluesky, { pauseMs = 1_000 } = {}) {
  const stop = new AbortController()
  const asking = { signal: stop.signal }
  /** One at a time for each person. */
  const underWay = new Map<string, Promise<void>>()

  const log = (error: unknown) => {
    if (!stop.signal.aborted) console.error("Could not refresh somebody:", reasonOf(error))
  }

  /** Fetches somebody's list and puts it in place of the old one, all at once. */
  async function fetchFollows({ id, did }: Somebody, account: Account): Promise<void> {
    const [row] = await sql<{ seen: string | null }[]>`
      select follows_at::text as seen from users where id = ${id}::bigint`
    if (!row) return
    const subjects = await bluesky.follows(did, asking)
    await sql.begin(async (tx) => {
      // Another server may have fetched a newer one meanwhile. Or they have deleted everything.
      const { count } = await tx`
        update users set follows_at = now(), follows_count = ${account.follows}
        where id = ${id}::bigint and follows_at is not distinct from ${row.seen}::timestamptz`
      if (count === 0) return
      await tx`
        delete from follows where follower = ${id}::bigint
          and not exists (select from unnest(${subjects}::text[]) as each (did) where each.did = subject)`
      await tx`
        insert into follows (follower, subject) select ${id}::bigint, unnest(${subjects}::text[])
        on conflict do nothing`
    })
  }

  /**
   * Bluesky leaves out of somebody's list whom they block, and who blocks them. But the list of a follower can be
   * a day old, and whoever blocks somebody wants to be out of their sight now. If there are too many of them,
   * it is others each time.
   */
  async function partFromFollowers({ did }: Somebody): Promise<void> {
    const followers = await sql<{ did: string }[]>`
      select u.did from follows join users u on u.id = follower
      where subject = ${did} order by random() limit ${MOST_FOLLOWERS}`
    const dids = followers.map((each) => each.did)
    await part(sql, did, await bluesky.blocks(did, dids, asking))
  }

  /**
   * Gets everything about somebody. How many people they follow has to come first: if they follow one more
   * while the list is on its way, the number will be another one next time, and that is how we notice.
   */
  function refresh(person: Somebody, known?: Account): Promise<void> {
    let work = underWay.get(person.id)
    if (!work) {
      const fetchAll = async () => {
        const account = known ?? (await bluesky.profiles([person.did], asking))[0]
        if (!account) return
        if (!known) await saveAccount(sql, account)
        await fetchFollows(person, account)
        await partFromFollowers(person)
      }
      work = fetchAll()
        .catch(log)
        .finally(() => underWay.delete(person.id))
      underWay.set(person.id, work)
    }
    return work
  }

  /** Does so if somebody's list has never been complete, or not for ten minutes. True if a new one is on its way. */
  async function refreshIfOld(person: Somebody): Promise<boolean> {
    const [old] = await sql`
      select from users where id = ${person.id}::bigint
        and (follows_at is null or follows_at < now() - interval '10 minutes')`
    if (old) void refresh(person)
    return underWay.has(person.id)
  }

  /** Looks at the next people whom nobody has looked at for an hour. False if there are none. */
  async function lookAfterSome(): Promise<boolean> {
    const people = await sql<(Somebody & { follows: number | null; old: boolean })[]>`
      select id::text, did, follows_count as follows,
             follows_at is null or follows_at < now() - interval '23 hours' as old
      from users where did is not null and (profile_at is null or profile_at < now() - interval '1 hour')
      order by profile_at nulls first limit ${PROFILES_AT_ONCE}`
    if (people.length === 0) return false

    const dids = people.map(({ did }) => did)
    const accounts = await bluesky.profiles(dids, asking).catch(async (error) => {
      // There is something about one of them that Bluesky does not like. The others are fine on their own.
      if (error instanceof Refused) return []
      // Is it only one of them, or all of Bluesky? One must not keep the others from ever getting their turn.
      const alone = await Promise.allSettled(dids.map((did) => bluesky.profiles([did], { ...asking, tries: 2 })))
      if (alone.every(({ status }) => status === "rejected")) throw error
      return alone.flatMap((each) => (each.status === "fulfilled" ? each.value : []))
    })
    const outdated: Promise<void>[] = []
    for (const person of people) {
      try {
        const found = accounts.find(({ did }) => did === person.did)
        const account = found ?? (await bluesky.profile(person.did, asking))
        if (account === "deleted") await letGo(person)
        else if (account === "hidden") await hide(person)
        else {
          await saveAccount(sql, account)
          const news = person.old || person.follows !== account.follows
          if (news && !account.hidden) outdated.push(refresh(person, account))
        }
      } catch (error) {
        stop.signal.throwIfAborted()
        log(error)
        // They have had their turn. Otherwise they would be the first again, and the others would never get theirs.
        await sql`update users set profile_at = now() where id = ${person.id}::bigint`
      }
    }
    await Promise.all(outdated)
    return true
  }

  /**
   * Bluesky shows them to nobody, so we do the same. But they still have their account, and may come back. What
   * they said here waits for them, so the month after which it goes does not even begin (see letGo).
   */
  async function hide({ id }: Somebody): Promise<void> {
    await sql`update users set gone_at = 'infinity', profile_at = now() where id = ${id}::bigint`
  }

  /**
   * They have deleted their account. Nobody gets to see them any more, and after a month everything they said
   * here goes as well, but not while they still come here themselves.
   */
  async function letGo({ id }: Somebody): Promise<void> {
    const [row] = await sql<{ late: boolean }[]>`
      update users set gone_at = least(gone_at, now()), profile_at = now() where id = ${id}::bigint
      returning greatest(gone_at, (select max(seen_at) from sessions where user_id = users.id))
        < now() - interval '30 days' as late`
    if (row?.late) await forget(sql, [id])
  }

  /** Looks after everybody whose turn it is, unless another server is doing that already. */
  async function round(): Promise<void> {
    const connection = await sql.reserve()
    try {
      const [lock] = await connection<{ ours: boolean }[]>`select pg_try_advisory_lock(${LOCK}) as ours`
      if (!lock!.ours) return
      try {
        // No browser has their cookies any more.
        await sql`delete from sessions where seen_at < now() - interval '400 days'`
        while (await lookAfterSome()) await sleep(pauseMs, undefined, asking)
      } finally {
        await connection`select pg_advisory_unlock(${LOCK})`
      }
    } finally {
      connection.release()
    }
  }

  let rounds: Promise<void> | undefined
  return {
    refresh,
    refreshIfOld,
    round,
    /** People come at all times, and each has an hour of their own, so there is something to do every minute. */
    start(): void {
      rounds ??= (async () => {
        while (!stop.signal.aborted) {
          await round().catch(log)
          await sleep(ROUND_MS, undefined, asking).catch(() => {})
        }
      })()
    },
    async close(): Promise<void> {
      stop.abort()
      await Promise.all([rounds, ...underWay.values()])
    },
  }
}

/** Somebody and these others have nothing to do with each other any more, because one blocks the other. */
export async function part(sql: Sql, did: string, others: string[]): Promise<void> {
  if (others.length === 0) return
  await sql`
    delete from follows using users u
    where u.id = follower
      and (u.did = ${did} and subject = any(${others}::text[]) or subject = ${did} and u.did = any(${others}::text[]))`
}

/** Puts what Bluesky says about somebody now in place of what it said before. */
export async function saveAccount(sql: Sql | Transaction, account: Account): Promise<void> {
  await sql`
    update users set
      -- Without a valid one, the DID says who they are. The last one may belong to somebody else by now.
      handle = ${account.handle},
      name = ${account.name},
      avatar = ${account.avatar},
      private = ${account.private},
      -- They still have an account, so this is not when they went, only that nobody gets to see them (see hide).
      gone_at = case when ${account.hidden}::boolean then 'infinity'::timestamptz end,
      profile_at = now()
    where did = ${account.did}`
}
