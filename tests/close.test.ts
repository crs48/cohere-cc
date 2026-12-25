import assert from "node:assert/strict"
import { once } from "node:events"
import { Agent, createServer, get, type IncomingMessage, type RequestListener } from "node:http"
import { type AddressInfo, connect } from "node:net"
import { test } from "node:test"
import { closeGently } from "../server/close.ts"

/** Closing a server while people are still using it. */

/** More than a computer takes off a server's hands while nobody reads it. */
const LONG = 30_000_000

async function open(answer: RequestListener) {
  const server = createServer(answer)
  // As in production: whoever has their answer could keep the connection for longer than any of this may take.
  server.keepAliveTimeout = 75_000
  const close = closeGently(server)
  await once(server.listen(0, "127.0.0.1"), "listening")
  const { port } = server.address() as AddressInfo
  // One connection for each, kept for the next request.
  const browser = () => new Agent({ keepAlive: true, maxSockets: 1 })
  const ask = async (path: string, agent = browser()) => {
    const [answer] = (await once(get({ port, path, agent, host: "127.0.0.1" }), "response")) as [IncomingMessage]
    return { answer, text: async () => Buffer.concat(await answer.toArray()).toString() }
  }
  return { close, port, browser, ask }
}

test("nobody holds it up who wants nothing", async () => {
  const { close, port, browser, ask } = await open((_, res) => res.end("Hello"))
  const agent = browser()
  assert.equal(await (await ask("/", agent)).text(), "Hello")
  const silent = connect(port, "127.0.0.1")
  await once(silent, "connect")
  // Make sure that the server has noticed them.
  assert.equal(await (await ask("/")).text(), "Hello")
  const ended = once(silent.resume(), "close")
  await close()
  await ended
  await assert.rejects(ask("/", agent))
})

test("whoever waits for an answer gets it, and so does whoever asks one last time", async () => {
  const { promise: held, resolve: letGo } = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  const { close, browser, ask } = await open(async (req, res) => {
    if (req.url === "/slow") {
      asked.resolve()
      await held
    }
    res.end("Hello")
  })
  const agent = browser()
  assert.equal((await ask("/", agent)).answer.resume().headers.connection, "keep-alive")
  const slow = ask("/slow")
  await asked.promise
  let isClosed = false
  const closed = close().then(() => {
    isClosed = true
  })
  await assert.rejects(ask("/"), /ECONNREFUSED/, "nobody new gets in")
  const last = await ask("/", agent)
  assert.deepEqual([await last.text(), last.answer.headers.connection], ["Hello", "close"])
  assert.equal(isClosed, false)
  letGo()
  assert.equal(await (await slow).text(), "Hello")
  await closed
})

test("whoever is slow to take a long answer gets all of it", async () => {
  const { close, ask } = await open((_, res) => res.end(Buffer.alloc(LONG)))
  const { answer } = await ask("/")
  const closed = close()
  let size = 0
  for await (const part of answer) size += part.length
  assert.equal(size, LONG)
  await closed
})
