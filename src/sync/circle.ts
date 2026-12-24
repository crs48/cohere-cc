import type { CircleResponse } from "../../shared/people.ts"
import { type Engine, whenIdle } from "./engine.ts"
import type { Local } from "./local.ts"
import type { Store } from "./store.ts"

/** How some people have answered one question. */
export interface Tally {
  agree: number
  pass: number
  disagree: number
  total: number
}

/** The people you follow, and your followers. Null if none of them has answered. */
export interface Around {
  following: Tally | null
  followers: Tally | null
}

/** How many of them are here. As long as it is not `ready`, the server is still finding out whom you follow. */
export type CircleSize = Pick<CircleResponse, "ready" | "following" | "followers">
/** What this browser keeps for the next visit. */
export type SavedCircle = CircleSize & Pick<CircleResponse, "rows">

const NOBODY: Around = { following: null, followers: null }

/** What the people around you say. It is replaced and never changed, so React can compare it by identity. */
export class Circle {
  size: CircleSize = { ready: false, following: 0, followers: 0 }
  readonly #around = new Map<string, Around>()
  readonly #watchers = new Set<() => void>()

  around(questionId: string): Around {
    return this.#around.get(questionId) ?? NOBODY
  }

  readonly watch = (callback: () => void): (() => void) => {
    this.#watchers.add(callback)
    return () => {
      this.#watchers.delete(callback)
    }
  }

  /** With `reset`, these are all the rows there are, and otherwise those that are new. */
  take({ reset, rows, ready, following, followers }: SavedCircle & { reset: boolean }): void {
    const before = new Map(this.#around)
    if (reset) this.#around.clear()
    for (const [id, ...counts] of rows) {
      const now = {
        following: tallyOf(counts[0], counts[1], counts[2]),
        followers: tallyOf(counts[3], counts[4], counts[5]),
      }
      const old = before.get(id)
      const isSame = old && isEqual(old.following, now.following) && isEqual(old.followers, now.followers)
      this.#around.set(id, isSame ? old : now)
    }
    const { size } = this
    if (size.ready !== ready || size.following !== following || size.followers !== followers)
      this.size = { ready, following, followers }
    for (const callback of this.#watchers) callback()
  }
}

function tallyOf(agree: number, pass: number, disagree: number): Tally | null {
  const total = agree + pass + disagree
  return total === 0 ? null : { agree, pass, disagree, total }
}
const isEqual = (a: Tally | null, b: Tally | null): boolean =>
  a?.agree === b?.agree && a?.pass === b?.pass && a?.disagree === b?.disagree

export interface KeeperOptions {
  store: Store
  engine: Engine
  local: Local
  /** What is new can wait this long, so that a busy hour does not turn into a request for every answer. */
  quietMs?: number
  /** If there is more to come, ask again after this long, and after twice as long each time that follows. */
  retryMs?: number
  /** Nothing is asked for a page that nobody looks at. */
  isVisible?: () => boolean
}

const MAX_RETRY_MS = 60_000

/** Asks the server for it: for everything when the page opens, and for what is new once in a while. */
export class CircleKeeper {
  readonly #options: KeeperOptions
  #cursor = 0
  #epoch: string | null = null
  /** When the last request was done. */
  #asked = 0
  #isAsking = false
  /** Somebody has answered something since then. Whether it was one of them, only the server knows. */
  #news = false
  /** How many times in a row the reply was not the last word, or did not come. */
  #tries = 0
  #timer: ReturnType<typeof setTimeout> | undefined
  /** Lets the page show what has come of it. */
  #show = (change: () => void): void => change()

  constructor(options: KeeperOptions) {
    this.#options = options
  }

  /** Runs in the browser only. The page itself comes first. `show` is given every change that can be seen on it. */
  start(show: (change: () => void) => void): void {
    if (!this.#options.store.who) return
    this.#show = show
    document.addEventListener("visibilitychange", () => this.plan())
    requestAnimationFrame(() => void whenIdle().then(() => this.open()))
  }

  open(): Promise<void> {
    this.#options.store.watch("tallies", () => {
      this.#news = true
      this.plan()
    })
    return this.#ask()
  }

  /** Asks again when it is time to, if there is any reason. */
  plan(): void {
    clearTimeout(this.#timer)
    const { quietMs = 30_000, retryMs = 2_000, isVisible = () => !document.hidden } = this.#options
    const isWanted = this.#news || this.#tries > 0
    if (!isWanted || this.#isAsking || !isVisible()) return
    const pause = this.#tries > 0 ? Math.min(MAX_RETRY_MS, retryMs * 2 ** (this.#tries - 1)) : quietMs
    this.#timer = setTimeout(() => void this.#ask(), Math.max(0, this.#asked + pause - Date.now()))
  }

  async #ask(): Promise<void> {
    const { store, engine, local } = this.#options
    this.#isAsking = true
    this.#news = false
    const query = new URLSearchParams({ since: String(this.#cursor) })
    if (this.#epoch) query.set("epoch", this.#epoch)
    const reply = await engine.read<CircleResponse>(`/api/circle?${query}`).catch(() => null)
    if (reply) {
      const { following, followers } = store.circle.size
      // What is new does not include what somebody who has come or gone since had said long before.
      const isAll = reply.reset || (reply.following === following && reply.followers === followers)
      this.#cursor = isAll ? reply.cursor : 0
      this.#epoch = reply.epoch
      this.#show(() => store.circle.take(reply))
      void local.saveCircle(store.who!, reply)
    }
    this.#tries = reply && this.#cursor > 0 ? 0 : this.#tries + 1
    this.#asked = Date.now()
    this.#isAsking = false
    this.plan()
  }
}
