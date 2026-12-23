import {
  type Choice,
  KEY_HEADER,
  type LiveMessage,
  MAX_QUESTIONS_PER_PUSH,
  MAX_VOTES_PER_PUSH,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type Question,
  type StatsRow,
  type SyncResponse,
} from "../../shared/protocol.ts"
import { type Local, randomKey } from "./local.ts"
import type { Patch, Rejection, Store, Vote } from "./store.ts"

export interface EngineOptions {
  store: Store
  local: Local
  fetch: (path: string, init?: RequestInit) => Promise<Response>
  /** Answers given this close together go out in one request. */
  gatherMs?: number
  /** Wait this long after a first failure, and twice as long after each one that follows. */
  retryMs?: number
  /** For telling this browser's other tabs. */
  channel?: BroadcastChannel
  onRejected?: (rejections: Rejection[]) => void
  /** The server has moved on and cannot talk to this version of the page. */
  onOutdated?: () => void
  /** Another tab has deleted all your answers. */
  onForgotten?: () => void
}

export type TabMessage = { votes: Vote[]; stats: StatsRow[] } | "forgotten"

const TIMEOUT_MS = 15_000
const STORAGE_MS = 3_000
const MAX_RETRY_MS = 60_000
/** The server sends a heartbeat every 25 seconds. If two go missing, the connection is dead. */
const SILENCE_MS = 60_000

/**
 * Keeps the store, this browser's saved copy and the server in step.
 *
 * Answers go into the store at once, are saved in the background and are sent to the server
 * in small batches. Everything that is sent can safely be sent again, so whatever goes
 * wrong the cure is the same: wait a little and repeat.
 */
export class Engine {
  readonly store: Store
  readonly #local: Local
  readonly #options: EngineOptions
  #timer: ReturnType<typeof setTimeout> | undefined
  #due = 0
  #running: Promise<void> | undefined
  #identity: Promise<void> | undefined
  /** Done when the questions that came with the page have been saved. */
  #kept: Promise<unknown> = Promise.resolve()
  #again = false
  #failures = 0
  #stopped = false

  constructor(options: EngineOptions) {
    this.#options = options
    this.store = options.store
    this.#local = options.local
  }

  /** Fill the store with what this browser saved or, on a first visit, with what came with the page. */
  async load(snapshot: SyncResponse | null = null): Promise<void> {
    // Storage has been known to hang. The page must open regardless.
    const saved = await atMost(STORAGE_MS, this.#local.load())
    if (saved) this.store.hydrate(saved)
    if (this.store.meta.epoch || !snapshot) return
    const { patch } = this.store.applyResponse(snapshot)
    // Hundreds of rows take a moment to write. Let the page appear first.
    this.#kept = whenIdle().then(() => this.#local.save(patch))
  }

  // ---------------------------------------------------------------- what you do

  answer(id: string, choice: Choice): void {
    const patch = this.store.answer(id, choice, Date.now())
    if (!patch) return
    void this.#local.saveOwn(patch)
    void this.#identify()
    this.#tellTabs(patch)
    this.sync(this.#options.gatherMs ?? 700)
  }

  ask(question: Question): void {
    void this.#local.saveOwn(this.store.ask(question))
    void this.#identify()
    this.sync()
  }

  /** People who only look around get no identity. It is made up with the first answer. */
  #identify(): Promise<void> {
    this.#identity ??= this.#local.identity().then((key) => {
      this.store.key ??= key ?? randomKey()
    })
    return this.#identity
  }

  /** Delete every answer from the server and from this browser. Throws if the server cannot be reached. */
  async forget(): Promise<void> {
    this.stop()
    try {
      await this.#running
      await this.#request("/api/me", { method: "DELETE" })
    } catch (error) {
      this.#stopped = false
      this.sync()
      throw error
    }
    await this.#local.clear()
    this.#options.channel?.postMessage("forgotten" satisfies TabMessage)
  }

  stop(): void {
    this.#stopped = true
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  // ---------------------------------------------------------------- talking to the server

  /** Catch up with the server within `delay` milliseconds. */
  sync(delay = 0): void {
    if (this.#stopped) return
    const due = Date.now() + delay
    if (this.#timer !== undefined && this.#due <= due) return
    clearTimeout(this.#timer)
    this.#due = due
    this.#timer = setTimeout(() => void this.flush(), delay)
  }

  /** Catch up now. Only one request is ever under way, so replies cannot overtake each other. */
  flush(): Promise<void> {
    clearTimeout(this.#timer)
    this.#timer = undefined
    if (this.#running) this.#again = true
    else
      this.#running = this.#run().finally(() => {
        this.#running = undefined
      })
    return this.#running
  }

  async #run(): Promise<void> {
    // One round is nearly always enough. The limit is only there so that a mistake
    // somewhere can never turn into an endless stream of requests.
    for (let round = 0; round < 20; round++) {
      this.#again = false
      try {
        await this.#exchange()
      } catch (error) {
        return this.#fail(error)
      }
      if (this.#stopped) return
      this.#failures = 0
      this.store.setConnection({ online: true, caughtUp: true })
      if (!this.#again && this.store.pending === 0) return
    }
    this.sync(5_000)
  }

  async #exchange(): Promise<void> {
    const { epoch, cursor, votesCursor } = this.store.meta
    const { votes, questions } = this.store.outbox(MAX_VOTES_PER_PUSH, MAX_QUESTIONS_PER_PUSH)
    let response: Response
    if (votes.length + questions.length > 0) {
      await this.#identify()
      response = await this.#request("/api/push", this.#push(votes, questions))
    } else {
      const query = new URLSearchParams({ since: String(cursor), votesSince: String(votesCursor) })
      if (epoch) query.set("epoch", epoch)
      response = await this.#request(`/api/sync?${query}`)
    }
    const reply = (await response.json()) as SyncResponse
    if (this.#stopped) return
    const { patch, rejected } = this.store.applyResponse(reply, votes)
    void this.#local.save(patch)
    this.#tellTabs(patch)
    if (rejected.length > 0) this.#options.onRejected?.(rejected)
  }

  #push(votes: Vote[], questions: Question[]): RequestInit {
    const { epoch, cursor, votesCursor } = this.store.meta
    const body: PushRequest = {
      epoch,
      since: cursor,
      votesSince: votesCursor,
      votes: votes.map((vote) => [vote.questionId, vote.choice, vote.at]),
      questions,
    }
    return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
  }

  async #request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set(PROTOCOL_HEADER, String(PROTOCOL))
    if (this.store.key) headers.set(KEY_HEADER, this.store.key)
    const response = await this.#options.fetch(path, { signal: AbortSignal.timeout(TIMEOUT_MS), ...init, headers })
    if (!response.ok) throw new HttpError(response.status, Number(response.headers.get("retry-after")) || 0)
    return response
  }

  #fail(error: unknown): void {
    const http = error instanceof HttpError ? error : null
    // This page is about to be replaced by one that starts from what this one has saved.
    if (http?.status === 409) void atMost(STORAGE_MS, this.#kept).then(() => this.#options.onOutdated?.())
    this.store.setConnection({ ...this.store.connection, online: false })
    const backoff = Math.min(MAX_RETRY_MS, (this.#options.retryMs ?? 1_000) * 2 ** this.#failures++)
    // Spread out, so that everybody does not come back in the same instant after an outage.
    this.sync(Math.max((http?.retryAfter ?? 0) * 1000, backoff * (0.5 + Math.random() / 2)))
  }

  /**
   * The page may be about to disappear. Send what is left in a request that outlives it.
   * Nobody waits for the reply: if the page does come back, it sends the same again.
   */
  farewell(): void {
    const { votes, questions } = this.store.outbox(MAX_VOTES_PER_PUSH, MAX_QUESTIONS_PER_PUSH)
    if (this.#stopped || !this.store.key || votes.length + questions.length === 0) return
    void this.#request("/api/push", { ...this.#push(votes, questions), keepalive: true }).catch(() => {})
  }

  // ---------------------------------------------------------------- hearing about changes

  receive(message: LiveMessage): void {
    const { patch, complete } = this.store.applyLive(message)
    if (patch) void this.#local.save(patch)
    // With part of it applied there is no hurry: an answer of yours is on its way anyway.
    if (!complete) this.sync(patch ? 2_000 : 0)
  }

  /** Something another tab of this browser has to say. */
  async hear(message: TabMessage): Promise<void> {
    if (message !== "forgotten") {
      this.store.adopt(message.votes, message.stats)
      // The tab that sent these will deliver them. This is only in case it was closed first.
      if (message.votes.some((vote) => vote.dirty)) this.sync(5_000)
      return
    }
    // Clear up after ourselves as well, in case a reply came in while that tab was clearing up.
    this.stop()
    await this.#local.clear()
    this.#options.onForgotten?.()
  }

  /** Runs in the browser only: follow the live stream while the page is on screen. */
  start(): void {
    let stream: EventSource | undefined
    let failures = 0
    let reconnect: ReturnType<typeof setTimeout> | undefined
    let silence: ReturnType<typeof setTimeout> | undefined
    let linger: ReturnType<typeof setTimeout> | undefined

    const disconnect = () => {
      clearTimeout(reconnect)
      clearTimeout(silence)
      stream?.close()
      stream = undefined
    }
    const retry = () => {
      disconnect()
      if (document.hidden) return
      const backoff = Math.min(MAX_RETRY_MS, 1_000 * 2 ** failures++)
      reconnect = setTimeout(connect, backoff * (0.5 + Math.random() / 2))
    }
    const alive = () => {
      clearTimeout(silence)
      silence = setTimeout(retry, SILENCE_MS)
    }
    const connect = () => {
      if (stream || document.hidden || this.#stopped) return
      stream = new EventSource(`/api/live?protocol=${PROTOCOL}`)
      stream.onopen = () => {
        failures = 0
        alive()
        // Whatever happened while nobody was listening.
        this.sync()
      }
      stream.onmessage = (event) => {
        alive()
        this.receive(JSON.parse(event.data) as LiveMessage)
      }
      stream.addEventListener("beat", alive)
      stream.onerror = retry
      alive()
    }

    document.addEventListener("visibilitychange", () => {
      clearTimeout(linger)
      if (document.hidden) {
        this.farewell()
        // A quick look at another app should not cost a reconnection.
        linger = setTimeout(disconnect, 15_000)
      } else {
        this.sync()
        connect()
      }
    })
    addEventListener("pagehide", () => this.farewell())
    addEventListener("online", () => {
      failures = 0
      this.sync()
      connect()
    })
    this.#options.channel?.addEventListener("message", ({ data }: MessageEvent<TabMessage>) => void this.hear(data))
    // If something between here and the server blocks the stream, asking now and then still works.
    setInterval(() => {
      if (!document.hidden && stream?.readyState !== EventSource.OPEN) this.sync()
    }, MAX_RETRY_MS)

    this.sync()
    connect()
  }

  #tellTabs({ votes, stats }: Patch): void {
    if (votes.length === 0) return
    const about = new Set(votes.map((vote) => vote.questionId))
    this.#options.channel?.postMessage({ votes, stats: stats.filter((row) => about.has(row[0])) } satisfies TabMessage)
  }
}

/** The result of some work, or null if it takes too long. */
function atMost<T>(ms: number, work: Promise<T>): Promise<T | null> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => done(null), ms)
    work.then(done, fail).finally(() => clearTimeout(timer))
  })
}

function whenIdle(): Promise<unknown> {
  return new Promise((done) => {
    if ("requestIdleCallback" in globalThis) requestIdleCallback(done, { timeout: 2_000 })
    else setTimeout(done, 200)
  })
}

class HttpError extends Error {
  readonly status: number
  readonly retryAfter: number
  constructor(status: number, retryAfter: number) {
    super(`The server answered ${status}`)
    this.status = status
    this.retryAfter = retryAfter
  }
}
