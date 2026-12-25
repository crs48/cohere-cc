import {
  type Choice,
  type LiveMessage,
  MAX_QUESTIONS_PER_PUSH,
  MAX_VOTES_PER_PUSH,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type Question,
  type StatsRow,
  type SyncResponse,
  type VoteRow,
  WHO_HEADER,
  whoIs,
} from "../../shared/protocol.ts"
import type { Local } from "./local.ts"
import { type Accepted, type Asked, type Marks, type Patch, rowOf, type Store, type Vote } from "./store.ts"

export interface EngineOptions {
  store: Store
  local: Local
  fetch: (path: string, init?: RequestInit) => Promise<Response>
  /** Answers given this close together go out in one request. */
  gatherMs?: number
  /** Wait this long after a first failure, and twice as long after each one that follows. */
  retryMs?: number
  /** This browser's storage has been known to hang. Carry on without it after this long. */
  storageMs?: number
  /** Whether it was you who has answered something on another device can wait this long. */
  quietMs?: number
  /** For telling this browser's other tabs. */
  channel?: BroadcastChannel
  onRejected?: (rejected: Asked[]) => void
  onAccepted?: (accepted: Accepted[]) => void
  /** The server has moved on and cannot talk to this version of the page. */
  onOutdated?: () => void
  /** Another tab has deleted all your answers. */
  onForgotten?: () => void
  /** This page is not for whoever is signed in now. */
  onSomebodyElse?: () => void
  /**
   * Whether it still belongs to whoever is signed in here, which another window can change at any moment. If
   * not, it has to make room for one that does.
   */
  isCurrent?: () => boolean
}

type News = { epoch: string | null; votes: Vote[]; stats: StatsRow[] } | { forgotten: true } | { signedOut: true }
/** With whose news this is. */
export type TabMessage = News & { who: string | null }

const TIMEOUT_MS = 15_000
const MAX_RETRY_MS = 60_000
/** A busy page may never have an idle moment. After this long, any moment will do. */
const IDLE_MS = 2_000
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
  readonly #gatherMs: number
  readonly #storageMs: number
  #timer: ReturnType<typeof setTimeout> | undefined
  #due = 0
  /** The server is busy and has asked us to stay away until then. */
  #notBefore = 0
  /** How far the stream has got, if it brought something during this round that could not be used. */
  #missed: { epoch: string; cursor: number } | undefined
  #running: Promise<void> | undefined
  /** Done when the questions that came with the page have been saved. */
  #kept: Promise<unknown> = Promise.resolve()
  #again = false
  #failures = 0
  #stopped = false

  constructor(options: EngineOptions) {
    this.#options = options
    this.#gatherMs = options.gatherMs ?? 700
    this.#storageMs = options.storageMs ?? 3_000
    this.store = options.store
    this.#local = options.local
  }

  /** Fill the store with what this browser saved or, on a first visit, with what came with the page. */
  async load(snapshot: SyncResponse | null = null): Promise<void> {
    const { who } = this.store
    const saved = await atMost(this.#storageMs, this.#local.load())
    if (saved?.who === who) this.store.hydrate(saved)
    // Either this is new, or it is from before they deleted everything on another device.
    else if (who) void this.#local.begin(who)
    if (this.store.meta.epoch || !snapshot) return
    // Somebody may have signed in or out since the server made it.
    if ((snapshot.me && whoIs(snapshot.me)) !== who) return
    const { patch } = this.store.applyResponse(snapshot)
    // Hundreds of rows take a moment to write. Let the page appear first.
    this.#kept = whenIdle().then(() => this.#local.save(patch))
  }

  // ---------------------------------------------------------------- what you do

  /**
   * False if nothing has come of it: nobody is signed in, so there is nobody who could answer, or somebody else
   * is by now, and the page is about to load again.
   */
  answer(id: string, choice: Choice): boolean {
    return this.#say(() => this.store.answer(id, choice, Date.now()))
  }

  /** From now on it is as if you had never answered this. */
  takeBack(id: string): boolean {
    return this.#say(() => this.store.answer(id, null, Date.now()))
  }

  /** How much you care about something you have answered, or that you want to come back to it. */
  mark(id: string, marks: Partial<Marks>): boolean {
    return this.#say(() => this.store.mark(id, marks, Date.now()))
  }

  /**
   * Asked before anything is written down in somebody's name. Whoever uses a window that was left open may be
   * anybody, and what they say there would still be here when the one it belongs to signs in again.
   */
  #isTheirs(): boolean {
    const isCurrent = this.#options.isCurrent?.() ?? true
    return isCurrent && this.store.who !== null && !this.store.connection.signedOut
  }

  #say(change: () => Patch | null): boolean {
    if (!this.#isTheirs()) return false
    const patch = change()
    if (!patch) return true
    void this.#local.saveOwn(patch)
    this.#share(patch)
    this.sync(this.#gatherMs)
    return true
  }

  /** False if nothing has come of it, as with an answer. */
  ask(question: Question): boolean {
    if (!this.#isTheirs()) return false
    void this.#local.saveOwn(this.store.ask(question))
    this.sync()
    return true
  }

  /** Answers from before you had a name here are yours now. Throws if they could not be saved. */
  async takeOver(rows: VoteRow[]): Promise<void> {
    if (!this.#isTheirs()) throw new Error("This page is not theirs any more")
    const patch = this.store.takeOver(rows)
    // Not like something you have just done: there may be something newer in there that this page does not know of.
    const isSaved = await this.#local.save(patch)
    this.#share(patch)
    this.sync()
    if (!isSaved) throw new Error("This browser did not save them")
  }

  /** Let go of a question that was rejected. */
  dismiss(id: string): void {
    void this.#local.save(this.store.dismiss(id))
  }

  /** Delete every answer from the server and from this browser. Throws if the server cannot be reached. */
  async forget(): Promise<void> {
    this.stop()
    try {
      await this.request("/api/me", { method: "DELETE" })
    } catch (error) {
      // It may have worked all the same, and only the reply got lost. The next request will tell.
      this.#stopped = false
      this.sync()
      throw error
    }
    this.#tellTabs({ forgotten: true })
    await atMost(this.#storageMs, this.#local.clear(this.store.who))
  }

  /** They have signed out. The other windows are not theirs any more either, and must not go on showing their answers. */
  leave(): void {
    this.stop()
    this.#tellTabs({ signedOut: true })
  }

  /** Everything has been deleted, and this page is late to hear of it. */
  async #startAgain(): Promise<void> {
    this.stop()
    await atMost(this.#storageMs, this.#local.clear(this.store.who))
    this.#options.onForgotten?.()
  }

  stop(): void {
    this.#stopped = true
    clearTimeout(this.#timer)
    this.#timer = undefined
  }

  // ---------------------------------------------------------------- talking to the server

  /** Catch up with the server within `delay` milliseconds, or as soon as it will have us. */
  sync(delay = 0): void {
    if (this.#stopped) return
    if (this.#running && delay === 0) {
      this.#again = true
      return
    }
    const now = Date.now()
    const due = Math.max(now + delay, this.#notBefore)
    if (this.#timer !== undefined && this.#due <= due) return
    clearTimeout(this.#timer)
    this.#due = due
    this.#timer = setTimeout(() => void this.flush(), due - now)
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
      this.#missed = undefined
      try {
        await this.#exchange()
      } catch (error) {
        return this.#fail(error)
      }
      if (this.#stopped) return
      this.#failures = 0
      this.store.setConnection({ online: true, caughtUp: true, signedOut: false })
      if (this.#again || this.store.pending > 0 || this.#isBehind()) continue
      // Whatever was planned for later has come with this reply.
      clearTimeout(this.#timer)
      this.#timer = undefined
      this.#lookForYours()
      return
    }
    this.sync(5_000)
  }

  /**
   * The stream brings what everybody has said, but not that it was you, on another device. Until this page knows, it
   * counts you twice. So once in a while it asks, if the stream has gone on ahead.
   */
  #lookForYours(): void {
    const { cursor, votesCursor } = this.store.meta
    if (this.store.who && cursor > votesCursor) this.sync(this.#options.quietMs ?? 30_000)
  }

  /** Whether the stream has overtaken the reply with something that could not be used without it. */
  #isBehind(): boolean {
    const { epoch, cursor } = this.store.meta
    return this.#missed !== undefined && (this.#missed.epoch !== epoch || this.#missed.cursor > cursor)
  }

  async #exchange(): Promise<void> {
    const { epoch, cursor, votesCursor } = this.store.meta
    const { votes, questions } = this.store.outbox(MAX_VOTES_PER_PUSH, MAX_QUESTIONS_PER_PUSH)
    let response: Response
    if (votes.length + questions.length > 0) {
      response = await this.request("/api/push", this.#push(votes, questions))
    } else {
      const query = new URLSearchParams({ since: String(cursor), votesSince: String(votesCursor) })
      if (epoch) query.set("epoch", epoch)
      response = await this.request(`/api/sync?${query}`)
    }
    const reply = (await response.json()) as SyncResponse
    if (this.#stopped) return
    const { patch, rejected, accepted } = this.store.applyResponse(reply, votes)
    void this.#local.save(patch)
    this.#share(patch)
    if (rejected.length > 0) this.#options.onRejected?.(rejected)
    if (accepted.length > 0) this.#options.onAccepted?.(accepted)
  }

  #push(votes: Vote[], questions: Question[]): RequestInit {
    const { epoch, cursor, votesCursor } = this.store.meta
    const body: PushRequest = {
      epoch,
      since: cursor,
      votesSince: votesCursor,
      votes: votes.map(rowOf),
      questions,
    }
    return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
  }

  /** Asks the server in the name of whoever this page belongs to. Throws if it does not work out. */
  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set(PROTOCOL_HEADER, String(PROTOCOL))
    if (this.store.who) headers.set(WHO_HEADER, this.store.who)
    const response = await this.#options.fetch(path, { signal: after(TIMEOUT_MS), ...init, headers })
    if (!response.ok) throw new HttpError(response.status, Number(response.headers.get("retry-after")) || 0)
    return response
  }

  /**
   * Asks for something that is not kept in step here, such as who somebody is. If it `dependsOnYou`, the server first
   * gets to hear what you have just said, unless there is no way to tell it now. Throws if there is no answer.
   */
  async read<T>(path: string, { dependsOnYou = false } = {}): Promise<T> {
    // The server would say the same.
    if (this.#stopped || !this.store.who) throw new HttpError(401, 0)
    const listens = this.store.connection.online && Date.now() >= this.#notBefore
    if (dependsOnYou && listens && this.store.pending > 0) await this.flush()
    try {
      const response = await this.request(path)
      return (await response.json()) as T
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 0
      // This page is not theirs any more, or too old. What to do about that is decided in one place.
      const isOver = [401, 403, 409, 410].includes(status)
      // So is whether there is a connection at all. Whoever has to do without this asks again once it is back, and
      // would wait for that in vain if the page had never noticed that it was gone.
      const isCutOff = (status === 0 || status >= 500) && this.store.connection.online
      if (isOver || isCutOff) this.sync()
      throw error
    }
  }

  #fail(error: unknown): void {
    if (this.#stopped) return
    const http = error instanceof HttpError ? error : null
    if (http?.status === 410) {
      // The tab where it was done may never have had the reply, so the others may not know either.
      this.#tellTabs({ forgotten: true })
      return void this.#startAgain()
    }
    if (http?.status === 401) {
      // Nothing gets lost, and there is nothing more to do until they have signed in again.
      this.stop()
      this.store.setConnection({ online: true, signedOut: true })
      return
    }
    // This page is about to be replaced by one that starts from what this one has saved.
    if (http?.status === 409)
      void atMost(IDLE_MS + this.#storageMs, this.#kept).then(() => this.#options.onOutdated?.())
    // And this one by a page for whoever is signed in now.
    if (http?.status === 403) this.#options.onSomebodyElse?.()
    // Being told to wait or to go is not the same as being offline, and nothing to bother anybody with.
    else if (http?.status !== 429) this.store.setConnection({ online: false })
    // Spread out, so that everybody does not come back in the same instant after an outage.
    const spread = 1 + Math.random()
    if (http?.retryAfter) {
      // Nothing cuts this short. Whatever you answer in the meantime goes out together afterwards.
      this.#notBefore = Date.now() + Math.min(MAX_RETRY_MS, http.retryAfter * 1_000 * spread)
      clearTimeout(this.#timer)
      this.#timer = undefined
    }
    const backoff = Math.min(MAX_RETRY_MS, (this.#options.retryMs ?? 1_000) * 2 ** this.#failures++)
    this.sync((backoff / 2) * spread)
  }

  /**
   * The page may be about to disappear. Send what is left in a request that outlives it.
   * Nobody waits for the reply: if the page does come back, it sends the same again.
   */
  farewell(): void {
    const { votes, questions } = this.store.outbox(MAX_VOTES_PER_PUSH, MAX_QUESTIONS_PER_PUSH)
    if (this.#stopped || votes.length + questions.length === 0) return
    void this.request("/api/push", { ...this.#push(votes, questions), keepalive: true }).catch(() => {})
  }

  // ---------------------------------------------------------------- hearing about changes

  receive(message: LiveMessage): void {
    if (this.#stopped) return
    const { patch, complete } = this.store.applyLive(message)
    if (patch) void this.#local.save(patch)
    if (complete) return void this.#lookForYours()
    this.#missed = { epoch: message.epoch, cursor: message.cursor }
    // If a request is under way, its reply most likely has this too. So does the one to an
    // answer that is about to be sent.
    if (!this.#running) this.sync(this.store.pending > 0 ? this.#gatherMs : 0)
  }

  /** Something another tab of this browser has to say. */
  hear(message: TabMessage): void {
    // After everything was deleted, one of us has already signed in again, and the other has yet to notice.
    if (message.who !== this.store.who) return
    if ("forgotten" in message) {
      if (!this.#stopped || this.store.connection.signedOut) void this.#startAgain()
      return
    }
    if ("signedOut" in message) return void this.#options.isCurrent?.()
    // Even while everything is being deleted here, because that can fail.
    this.store.adopt(message)
    // The tab that sent these will deliver them. This is only in case it was closed first.
    if (message.votes.some((vote) => vote.dirty)) this.sync(5_000)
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
    this.#options.channel?.addEventListener("message", ({ data }: MessageEvent<TabMessage>) => this.hear(data))
    // If something between here and the server blocks the stream, asking now and then still works.
    setInterval(() => {
      if (!document.hidden && stream?.readyState !== EventSource.OPEN) this.sync()
    }, MAX_RETRY_MS)

    this.sync()
    connect()
  }

  /** Show your answers in the other tabs as well. */
  #share(patch: Patch): void {
    // They know nothing of a question that has yet to be sent, and could only lose the answer to it.
    const votes = patch.votes.filter((vote) => this.store.asked.get(vote.questionId)?.status !== "sending")
    if (votes.length === 0) return
    const about = new Set(votes.map((vote) => vote.questionId))
    this.#tellTabs({ epoch: patch.meta.epoch, votes, stats: patch.stats.filter((row) => about.has(row[0])) })
  }

  #tellTabs(news: News): void {
    this.#options.channel?.postMessage({ ...news, who: this.store.who } satisfies TabMessage)
  }
}

/** The result of some work, or null if it takes too long. */
export function atMost<T>(ms: number, work: Promise<T>): Promise<T | null> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => done(null), ms)
    work.then(done, fail).finally(() => clearTimeout(timer))
  })
}

/** AbortSignal.timeout, for Safari 15 as well. */
export function after(ms: number): AbortSignal {
  if ("timeout" in AbortSignal) return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

export function whenIdle(): Promise<unknown> {
  return new Promise((done) => {
    if ("requestIdleCallback" in globalThis) requestIdleCallback(done, { timeout: IDLE_MS })
    else setTimeout(done, 200)
  })
}

export class HttpError extends Error {
  readonly status: number
  readonly retryAfter: number
  constructor(status: number, retryAfter: number) {
    super(`The server answered ${status}`)
    this.status = status
    this.retryAfter = retryAfter
  }
}
