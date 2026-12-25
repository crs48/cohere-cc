import assert from "node:assert/strict"
import { once } from "node:events"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { after, before, test } from "node:test"
import { serve } from "@hono/node-server"
import { startLive } from "../server/live.ts"
import { type LiveMessage, PROTOCOL } from "../shared/protocol.ts"
import { addQuestions, newEpoch, person, startServer, type TestServer, until } from "./helpers.ts"

let server: TestServer
let http: Server
let address: string
before(async () => {
  server = await startServer()
  http = serve({ fetch: server.app.fetch, port: 0 }) as Server
  if (!http.listening) await once(http, "listening")
  address = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
})
after(async () => {
  http.closeAllConnections()
  http.close()
  await server.close()
})

async function listen() {
  const controller = new AbortController()
  const response = await fetch(`${address}/api/live?protocol=${PROTOCOL}`, { signal: controller.signal })
  const messages: LiveMessage[] = []
  let ended = false
  const reading = (async () => {
    let buffer = ""
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      buffer += chunk
      const parts = buffer.split("\n\n")
      buffer = parts.pop()!
      for (const part of parts) if (part.startsWith("data: ")) messages.push(JSON.parse(part.slice(6)))
    }
  })()
    .catch(() => {})
    .finally(() => {
      ended = true
    })
  const stop = () => {
    controller.abort()
    return reading
  }
  return { response, messages, stop, ended: () => ended }
}

test("everybody hears about an answer, and a burst is only a few messages", async () => {
  const ids = await addQuestions(server.sql, 10, "live")
  const watcher = person(server.app, null)
  const { cursor, epoch } = await watcher.sync()
  const [one, two] = await Promise.all([listen(), listen()])
  assert.match(one.response.headers.get("content-type")!, /^text\/event-stream/)
  assert.equal(one.response.headers.get("content-encoding"), null)

  await Promise.all(
    Array.from({ length: 30 }, () => person(server.app).push(Object.fromEntries(ids.map((id) => [id, 1])))),
  )
  const tally = (messages: LiveMessage[]) =>
    messages
      .flatMap((m) => m.stats)
      .filter((row) => row[0] === ids[0])
      .at(-1)?.[1]
  await until(() => tally(one.messages) === 30 && tally(two.messages) === 30, "both have seen all thirty answers")
  assert.ok(one.messages.length < 20, `${one.messages.length} messages for 30 batches`)

  // Each message picks up exactly where the last one ended, so nothing can fall between them.
  assert.ok(one.messages[0]!.from <= cursor)
  for (const [i, message] of one.messages.entries()) {
    assert.equal(message.epoch, epoch)
    if (i > 0) assert.equal(message.from, one.messages[i - 1]!.cursor)
  }
  await Promise.all([one.stop(), two.stop()])
})

test("hiding or deleting a question reaches open pages, however it was done", async () => {
  const [hidden, deleted] = (await addQuestions(server.sql, 2, "gone")) as [string, string]
  const page = await listen()
  await server.sql`update questions set status = 'hidden' where id = ${hidden}`
  await until(() => page.messages.some((m) => m.removedQuestions.includes(hidden)), "the page is told")
  await server.sql`delete from questions where id = ${deleted}`
  await until(() => page.messages.some((m) => m.removedQuestions.includes(deleted)), "the page is told again")
  await page.stop()
})

test("a page that has gone away is forgotten", async () => {
  await until(() => server.live.size === 0, "earlier pages are cleaned up")
  const page = await listen()
  assert.equal(server.live.size, 1)
  await page.stop()
  await until(() => server.live.size === 0, "the stream is cleaned up")
})

test("nobody can take every place alone", async () => {
  const streams = Array.from({ length: 501 }, () => server.live.connect("greedy"))
  assert.equal(streams.filter((stream) => stream === null).length, 1)
  const other = server.live.connect("somebody else")
  assert.ok(other)
  await Promise.all([other, ...streams].map((stream) => stream?.cancel()))
  assert.equal(server.live.size, 0)
})

const dropListener = () => server.sql`
  select pg_terminate_backend(pid) from pg_stat_activity
  where datname = current_database() and pid <> pg_backend_pid() and query ilike 'listen%'`

test("a change that nobody was told about is found all the same", async () => {
  const [id] = (await addQuestions(server.sql, 1, "quiet")) as [string]
  const live = await startLive(server.sql, { gatherMs: 20, heartbeatMs: 100 })
  try {
    const stream = live.connect("somebody")!
    let seen = ""
    const reading = (async () => {
      const decoder = new TextDecoder()
      for await (const bytes of stream) seen += decoder.decode(bytes, { stream: true })
    })()
    await new Promise((done) => setTimeout(done, 80)) // it takes a first look by itself
    // As when the connection that listens to the database has died without a word.
    await server.sql`alter table questions disable trigger announce`
    await server.sql`update questions set body = 'Did anybody notice this change?' where id = ${id}`
    await until(() => seen.includes("Did anybody notice this change?"), "somebody looks")
    await live.close()
    await reading
  } finally {
    await server.sql`alter table questions enable trigger announce`
    await live.close()
  }
})

test("a database connection that drops comes back, and nothing is lost", async () => {
  const [id] = (await addQuestions(server.sql, 1, "drop")) as [string]
  const page = await listen()
  await dropListener()
  await person(server.app).push({ [id]: 1 })
  await until(
    () => page.messages.some((m) => m.stats.some((s) => s[0] === id && s[1] === 1)),
    "the answer arrives",
    15_000,
  )
  await page.stop()
})

test("after a restart of the database, open pages hear that they have to start over, and then go on", async () => {
  const page = await listen()
  const [id] = (await addQuestions(server.sql, 1, "restart")) as [string]
  await until(() => page.messages.some((m) => m.questions.some((q) => q.id === id)), "nothing else is on its way")
  await newEpoch(server.sql)
  await dropListener()
  const ann = person(server.app)
  const { epoch } = await ann.sync()
  await until(() => page.messages.at(-1)?.epoch === epoch, "the page is told", 15_000)
  await ann.push({ [id]: 1 })
  await until(() => page.messages.at(-1)?.stats.some((s) => s[0] === id && s[1] === 1) === true, "news arrives")
  await page.stop()
})

test("closing the server ends every stream, so pages reconnect to the next one", async () => {
  const page = await listen()
  await server.live.close()
  await until(page.ended, "the stream has ended")
  const refused = await fetch(`${address}/api/live?protocol=${PROTOCOL}`)
  assert.equal(refused.status, 503)
})
