import { setTimeout as sleep } from "node:timers/promises"
import { tidyBody } from "../shared/ask.ts"
import type { Person } from "../shared/protocol.ts"
import { takeTurns } from "./ratelimit.ts"
import { reasonOf } from "./reason.ts"

/** Here anybody may ask about anybody, without a key. */
const PUBLIC = "https://public.api.bsky.app"
/** However many people come at once, Bluesky never gets more requests from us at the same time. */
const AT_ONCE = 4
/** Whoever follows more people than this is one in fifty. The ones they have followed the longest are left out. */
const MOST_FOLLOWS = 10_000
/** Twice as many as those need, for lists with gaps in them. One that never ends would keep everybody else waiting. */
const MOST_PAGES = 200
/** The most people that Bluesky says something about in one reply. */
export const PROFILES_AT_ONCE = 25
const RELATIONS_AT_ONCE = 30

/** Bluesky's own moderators. Anybody can put a label on anybody, but only theirs count here. */
const MODERATORS = "did:plc:ar7c4by46qjdydhdevvrndac"
const NOT_A_PICTURE_TO_SHOW = ["!warn", "porn", "sexual", "graphic-media"]

/** What Bluesky says about somebody, as far as it matters here. */
export interface Account extends Omit<Person, "handle"> {
  /** Null if it could not be verified. It may belong to somebody else by now. */
  handle: string | null
  /** They want to be shown to nobody who is not signed in. */
  private: boolean
  /** Bluesky shows them to nobody. */
  hidden: boolean
  /** How many people they follow. */
  follows: number
}

interface Label {
  src: string
  val: string
  neg?: boolean
}
interface Profile {
  did: string
  handle: string
  displayName?: string
  avatar?: string
  labels?: Label[]
  followsCount?: number
}

/**
 * Bluesky answered, and the answer was no. Everything else, like no answer at all, says nothing about
 * anybody, and nothing may change because of it.
 */
export class Refused extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

interface Asking {
  signal?: AbortSignal
  /** How often to try. For somebody who is waiting, once is enough. */
  tries?: number
}

export type Bluesky = ReturnType<typeof createBluesky>

/**
 * What Bluesky says about people in public. A `stand-in` is the address of a server that plays all the parts
 * of Bluesky, for tests and for trying things out (see tests/bluesky.ts). Signing in goes there as well.
 */
export function createBluesky(standIn: string | null = null, { retryMs = 1_000, longestMs = 60_000 } = {}) {
  const inTurn = takeTurns(AT_ONCE)

  async function send(address: string, signal?: AbortSignal) {
    const limits = [AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]
    const response = await fetch(address, { signal: AbortSignal.any(limits) })
    const body = (await response.json()) as { error?: string; message?: string }
    return { ok: response.ok, status: response.status, body, after: Number(response.headers.get("retry-after")) || 0 }
  }

  async function ask<T>(method: string, params: [string, string][], { signal, tries = 5 }: Asking = {}): Promise<T> {
    const address = `${standIn ?? PUBLIC}/xrpc/app.bsky.${method}?${new URLSearchParams(params)}`
    for (let attempt = 1; ; attempt++) {
      let wait = retryMs * 2 ** (attempt - 1) * (0.75 + Math.random() / 2)
      let problem: string
      try {
        const { ok, status, body, after } = await orGiveUp(
          // Somebody is waiting for whatever is only tried once. Lists can wait.
          inTurn(() => send(address, signal), tries === 1),
          signal,
        )
        if (ok) return body as T
        if (status >= 400 && status < 500 && status !== 429 && body.error)
          throw new Refused(body.error, body.message ?? "")
        problem = `it said ${status}`
        // Everybody whose turn comes later waits as well, so an hour is out of the question.
        wait = Math.max(wait, Math.min(longestMs, after * 1000))
      } catch (error) {
        if (error instanceof Refused) throw error
        problem = reasonOf(error)
      }
      if (attempt >= tries || signal?.aborted) throw new Error(`Bluesky did not answer ${method}: ${problem}`)
      await sleep(wait, undefined, { signal })
    }
  }

  return {
    standIn,

    /** Up to PROFILES_AT_ONCE people. Somebody who is not in the reply may be gone, and `profile` knows for sure. */
    async profiles(dids: string[], asking?: Asking): Promise<Account[]> {
      const params = dids.map((did): [string, string] => ["actors", did])
      const { profiles } = await ask<{ profiles: Profile[] }>("actor.getProfiles", params, asking)
      return profiles.map(toAccount)
    },

    /**
     * One of them, or what has become of them. Whoever has deactivated their account, or is suspended, can
     * come back at any time, so they are only "hidden". If there is no such account any more, it is "deleted".
     */
    async profile(did: string, asking?: Asking): Promise<Account | "hidden" | "deleted"> {
      try {
        return toAccount(await ask<Profile>("actor.getProfile", [["actor", did]], asking))
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        if (["AccountDeactivated", "AccountTakedown"].includes(error.code)) return "hidden"
        if (error.message === "Profile not found") return "deleted"
        throw error
      }
    },

    /** Everybody whom somebody follows, the newest first. A list that breaks off half way is an error, and not a list. */
    async follows(did: string, asking?: Asking): Promise<string[]> {
      const people = new Set<string>()
      let cursor: string | undefined
      let pages = 0
      do {
        const params: [string, string][] = [
          ["actor", did],
          ["limit", "100"],
        ]
        if (cursor) params.push(["cursor", cursor])
        const page = await ask<{ follows: { did: string }[]; cursor?: string }>("graph.getFollows", params, asking)
        for (const each of page.follows) people.add(each.did)
        // People who are gone are left out, so a page can be short, or even empty, and more still to come.
        if (page.cursor && page.cursor === cursor) throw new Error("Bluesky sent the same page twice")
        cursor = page.cursor
      } while (cursor && people.size < MOST_FOLLOWS && ++pages < MOST_PAGES)
      return [...people].slice(0, MOST_FOLLOWS)
    },

    /** Those of the others whom somebody blocks, or who block them, themselves or with a list. */
    async blocks(did: string, others: string[], asking?: Asking): Promise<string[]> {
      type Block = "blocking" | "blockedBy" | "blockingByList" | "blockedByList"
      type Relation = { did: string } & Partial<Record<Block, string>>
      const blocked: string[] = []
      for (let i = 0; i < others.length; i += RELATIONS_AT_ONCE) {
        const some = others.slice(i, i + RELATIONS_AT_ONCE).map((other): [string, string] => ["others", other])
        const params: [string, string][] = [["actor", did], ...some]
        const { relationships } = await ask<{ relationships: Relation[] }>("graph.getRelationships", params, asking)
        for (const each of relationships)
          if (each.blocking || each.blockedBy || each.blockingByList || each.blockedByList) blocked.push(each.did)
      }
      return blocked
    },
  }
}

/** Whoever is waiting for this stops waiting when the signal says so, even if it has not had its turn yet. */
function orGiveUp<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  let giveUp = () => {}
  const over = new Promise<never>((_, fail) => {
    giveUp = () => fail(signal.reason)
    if (signal.aborted) giveUp()
    signal.addEventListener("abort", giveUp)
  })
  // The signal may last as long as the server does, and would keep every reply in memory until then.
  return Promise.race([work, over]).finally(() => signal.removeEventListener("abort", giveUp))
}

function toAccount({ did, handle, displayName, avatar, labels = [], followsCount = 0 }: Profile): Account {
  const says = (who: string, ...what: string[]) =>
    labels.some(({ src, val, neg }) => src === who && what.includes(val) && !neg)
  return {
    did,
    handle: handle === "handle.invalid" ? null : handle,
    name: tidyBody((displayName ?? "").replace(CHECK_MARKS, "")) || null,
    avatar: says(MODERATORS, ...NOT_A_PICTURE_TO_SHOW) ? null : smallPicture(avatar),
    private: says(did, "!no-unauthenticated"),
    hidden: says(MODERATORS, "!hide"),
    follows: followsCount,
  }
}

/** In a name these pass for the seal that only some people have. Bluesky's own app leaves them out as well. */
const CHECK_MARKS = /[\u2705\u2713\u2714\u2611]\uFE0F?/g

/** The one that Bluesky's own app takes for lists: 3 kB, not 60. No other address is allowed on our pages. */
const smallPicture = (address = ""): string | null =>
  address.startsWith("https://cdn.bsky.app/") ? address.replace("/img/avatar/", "/img/avatar_thumbnail/") : null
