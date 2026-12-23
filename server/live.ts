import type { LiveMessage } from "../shared/protocol.ts"
import type { Sql } from "./db.ts"
import { pullShared } from "./sync.ts"

/** Gather changes for this long before sending, so a busy moment is one message and not hundreds. */
const GATHER_MS = 400
const HEARTBEAT_MS = 25_000
/** A browser this many bytes behind is cut off. It reconnects and catches up in one go. */
const MAX_BACKLOG = 1_000_000
const MAX_CLIENTS = 5_000
/** Room for a conference behind a single address, while nobody can take every place alone. */
const MAX_PER_CALLER = 500

export interface Live {
  /** Server-sent events for one browser, or null if there is no more room. */
  connect(caller: string): ReadableStream<Uint8Array> | null
  /** Counts up whenever anything everybody can see has changed. */
  readonly version: number
  /** How many browsers are listening. */
  readonly size: number
  close(): Promise<void>
}

/**
 * Tell browsers about changes as they happen. Postgres announces every commit that touched
 * something visible; this reads the changes once and hands the same bytes to everybody.
 */
export async function startLive(sql: Sql, options: { gatherMs?: number; heartbeatMs?: number } = {}): Promise<Live> {
  const encoder = new TextEncoder()
  const clients = new Map<ReadableStreamDefaultController<Uint8Array>, string>()
  let { epoch, cursor } = await pullShared(sql, Number.MAX_SAFE_INTEGER)
  let version = 1
  let timer: NodeJS.Timeout | undefined
  let reading = false
  let again = false
  let closed = false

  // The more people are listening, the longer it gathers, so that a crowd costs little more than a few.
  function schedule(delay = Math.max(options.gatherMs ?? GATHER_MS, clients.size)): void {
    if (closed) return
    if (reading) again = true
    else timer ??= setTimeout(read, delay)
  }

  async function read(): Promise<void> {
    timer = undefined
    reading = true
    let retry: number | undefined
    try {
      const message: LiveMessage = await pullShared(sql, cursor)
      // In a new epoch everybody has to start over. Browsers do when they see it in a message.
      if (hasChanges(message) || message.epoch !== epoch) {
        ;({ epoch, cursor } = message)
        version++
        broadcast(`data: ${JSON.stringify(message)}\n\n`)
      }
    } catch (error) {
      if (!closed) console.error("live: could not read changes, will try again:", (error as Error).message)
      retry = 2_000
    }
    reading = false
    if (retry !== undefined || again) {
      again = false
      schedule(retry)
    }
  }

  function broadcast(text: string): void {
    const bytes = encoder.encode(text)
    for (const client of clients.keys()) send(client, bytes)
  }

  function send(client: ReadableStreamDefaultController<Uint8Array>, bytes: Uint8Array): void {
    if ((client.desiredSize ?? 0) < -MAX_BACKLOG) {
      drop(client)
      return
    }
    client.enqueue(bytes)
  }

  function drop(client: ReadableStreamDefaultController<Uint8Array>): void {
    if (clients.delete(client)) client.close()
  }

  // An event rather than a comment, so the browser can notice when a connection has quietly died.
  // The one to the database can as well, and then nothing would be announced. So look now and then.
  const heartbeat = setInterval(() => {
    broadcast("event: beat\ndata: 1\n\n")
    schedule()
  }, options.heartbeatMs ?? HEARTBEAT_MS)

  // Runs on every reconnect too, which covers anything announced while the connection was down.
  const subscription = await sql.listen(
    "cohere",
    () => schedule(),
    () => schedule(),
    (error) => console.error("live: lost the database, reconnecting:", error.message),
  )

  return {
    get version() {
      return version
    },
    get size() {
      return clients.size
    },
    connect(caller) {
      if (closed || clients.size >= MAX_CLIENTS) return null
      if ([...clients.values()].filter((each) => each === caller).length >= MAX_PER_CALLER) return null
      let self: ReadableStreamDefaultController<Uint8Array>
      return new ReadableStream<Uint8Array>(
        {
          start(controller) {
            self = controller
            clients.set(controller, caller)
            controller.enqueue(encoder.encode("event: beat\ndata: 1\n\n"))
          },
          cancel() {
            clients.delete(self)
          },
        },
        new ByteLengthQueuingStrategy({ highWaterMark: 16_384 }),
      )
    },
    async close() {
      closed = true
      clearTimeout(timer)
      clearInterval(heartbeat)
      for (const client of clients.keys()) drop(client)
      await subscription.unlisten().catch(() => {})
    },
  }
}

const hasChanges = (m: LiveMessage) =>
  m.topics.length + m.questions.length + m.stats.length + m.removedTopics.length + m.removedQuestions.length > 0
