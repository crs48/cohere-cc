import type { Neighbor, PeopleResponse, Profile } from "../../shared/people.ts"
import { Signal } from "../lib/signal.ts"
import { type Engine, HttpError } from "./engine.ts"

/** Who of the people around you is here. Until it is "ready", these are the ones that are known so far. */
export interface Neighbors {
  state: "loading" | "ready" | "offline"
  people: Neighbor[]
}

/** One person. "missing" can mean many things, and "limit" that you have looked at a lot of people lately. */
export interface Portrait {
  state: "loading" | "ready" | "missing" | "offline" | "limit"
  profile?: Profile
}

/** The server allows only so many profiles, so going back and forth between two of them costs nothing. */
const FRESH_MS = 10 * 60_000

/** Asks about people when a screen needs to know, and remembers it for as long as the page is open. */
export class People {
  readonly around = new Signal<Neighbors>({ state: "loading", people: [] })
  readonly #portraits = new Map<string, { now: Signal<Portrait>; askAgain: number }>()
  readonly #engine: Engine
  readonly #now: () => number
  #latest = 0
  #heardAt = Number.NEGATIVE_INFINITY

  constructor(engine: Engine, now: () => number = Date.now) {
    this.#engine = engine
    this.#now = now
  }

  /**
   * Asks who is around you and how much you agree, unless what is known is newer than `freshMs`. It stays on the
   * screen until the reply is here.
   */
  async refresh(freshMs = 0): Promise<void> {
    if (this.around.get().state === "ready" && this.#now() - this.#heardAt < freshMs) return
    const mine = ++this.#latest
    const next = await this.#engine.read<PeopleResponse>("/api/people", { dependsOnYou: true }).then(
      ({ ready, people }): Neighbors => ({ state: ready ? "ready" : "loading", people }),
      (): Neighbors => ({ state: "offline", people: this.around.get().people }),
    )
    if (mine !== this.#latest) return
    if (next.state !== "offline") this.#heardAt = this.#now()
    this.around.set(next)
  }

  portrait(did: string): Signal<Portrait> {
    return this.#entry(did).now
  }

  /** Asks about one person, unless that is not long ago. */
  async look(did: string): Promise<void> {
    const entry = this.#entry(did)
    if (this.#now() < entry.askAgain) return
    entry.askAgain = Number.POSITIVE_INFINITY
    try {
      const profile = await this.#engine.read<Profile>(`/api/people/${encodeURIComponent(did)}`)
      entry.now.set({ state: "ready", profile })
      entry.askAgain = this.#now() + FRESH_MS
    } catch (error) {
      const http = error instanceof HttpError ? error : null
      const isMissing = http?.status === 404
      entry.askAgain = this.#now() + (isMissing ? FRESH_MS : (http?.retryAfter ?? 0) * 1_000)
      if (isMissing) entry.now.set({ state: "missing" })
      else if (!entry.now.get().profile) entry.now.set({ state: http?.status === 429 ? "limit" : "offline" })
    }
  }

  #entry(did: string) {
    const entry = this.#portraits.get(did) ?? { now: new Signal<Portrait>({ state: "loading" }), askAgain: 0 }
    this.#portraits.set(did, entry)
    return entry
  }
}
