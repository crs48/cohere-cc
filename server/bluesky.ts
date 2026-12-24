import { setTimeout as sleep } from "node:timers/promises"
import type { Person } from "../shared/protocol.ts"
import { takeTurns } from "./ratelimit.ts"

/** Here anybody may ask about anybody, without a key. */
const PUBLIC = "https://public.api.bsky.app"
/** However many people come at once, Bluesky never gets more requests from us at the same time. */
const AT_ONCE = 4
/** Whoever follows more people than this is one in fifty. The ones they have followed the longest are left out. */
const MOST_FOLLOWS = 10_000
/** The most people that Bluesky says something about in one reply. */
export const PROFILES_AT_ONCE = 25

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
export function createBluesky(standIn: string | null = null, { retryMs = 1_000 } = {}) {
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
        const { ok, status, body, after } = await inTurn(() => send(address, signal))
        if (ok) return body as T
        if (status >= 400 && status < 500 && status !== 429 && body.error)
          throw new Refused(body.error, body.message ?? "")
        problem = `it said ${status}`
        wait = Math.max(wait, after * 1000)
      } catch (error) {
        if (error instanceof Refused) throw error
        problem = (error as Error).message
      }
      if (attempt >= tries || signal?.aborted) throw new Error(`Bluesky did not answer ${method}: ${problem}`)
      await sleep(wait, undefined, { signal })
    }
  }

  return {
    standIn,

    /** Up to PROFILES_AT_ONCE people. Whoever is not in the reply is gone, or is about to come back (see isGone). */
    async profiles(dids: string[], asking?: Asking): Promise<Account[]> {
      const params = dids.map((did): [string, string] => ["actors", did])
      const { profiles } = await ask<{ profiles: Profile[] }>("actor.getProfiles", params, asking)
      return profiles.map(toAccount)
    },

    /** Whether somebody has deleted their account, or paused it, or whether Bluesky has closed it. */
    async isGone(did: string): Promise<boolean> {
      try {
        await ask("actor.getProfile", [["actor", did]])
        return false
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        if (["AccountDeactivated", "AccountTakedown"].includes(error.code)) return true
        if (error.message === "Profile not found") return true
        throw error
      }
    },

    /** Everybody whom somebody follows, all of them or none: a list that breaks off half way is an error. */
    async follows(did: string): Promise<string[]> {
      const people = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await ask<{ follows: { did: string }[]; cursor?: string }>("graph.getFollows", [
          ["actor", did],
          ["limit", "100"],
          ...(cursor ? [["cursor", cursor] as [string, string]] : []),
        ])
        for (const each of page.follows) people.add(each.did)
        // People who are gone are left out, so a page can be short, or even empty, and more still to come.
        if (page.cursor && page.cursor === cursor) throw new Error("Bluesky sent the same page twice")
        cursor = page.cursor
      } while (cursor && people.size < MOST_FOLLOWS)
      return [...people].slice(0, MOST_FOLLOWS)
    },

    /** Whether one of the two blocks the other, themselves or with a list. */
    async blocks(did: string, other: string): Promise<boolean> {
      type Relation = Partial<Record<"blocking" | "blockedBy" | "blockingByList" | "blockedByList", string>>
      const { relationships } = await ask<{ relationships: Relation[] }>(
        "graph.getRelationships",
        [
          ["actor", did],
          ["others", other],
        ],
        { tries: 1, signal: AbortSignal.timeout(5_000) },
      )
      return relationships.some((each) =>
        Boolean(each.blocking || each.blockedBy || each.blockingByList || each.blockedByList),
      )
    },
  }
}

function toAccount({ did, handle, displayName, avatar, labels = [], followsCount = 0 }: Profile): Account {
  const says = (who: string, ...what: string[]) =>
    labels.some(({ src, val, neg }) => src === who && what.includes(val) && !neg)
  return {
    did,
    handle: handle === "handle.invalid" ? null : handle,
    name: tidyName(displayName ?? "") || null,
    avatar: says(MODERATORS, ...NOT_A_PICTURE_TO_SHOW) ? null : smallPicture(avatar),
    private: says(did, "!no-unauthenticated"),
    hidden: says(MODERATORS, "!hide"),
    follows: followsCount,
  }
}

/** As in Bluesky's own app. A check mark in a name passes for the seal that only some have. */
const CHECK_MARKS = /[\u2705\u2713\u2714\u2611]/g
/** Nothing that nobody can see, or that turns the text around it the other way. */
const CONTROLS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu

export const tidyName = (name: string): string =>
  name.replace(CHECK_MARKS, "").replace(CONTROLS, "").replace(/\s+/g, " ").trim()

/** The one that Bluesky's own app takes for lists: 3 kB, not 60. No other address is allowed on our pages. */
const smallPicture = (address = ""): string | null =>
  address.startsWith("https://cdn.bsky.app/") ? address.replace("/img/avatar/", "/img/avatar_thumbnail/") : null
