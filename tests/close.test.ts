import assert from "node:assert/strict"
import { once } from "node:events"
import { Agent, createServer, get, type IncomingMessage, type RequestListener } from "node:http"
import { type AddressInfo, connect } from "node:net"
import { type TestContext, test } from "node:test"
import { closeGently } from "../server/close.ts"

/** Closing a server while people are still using it. */

/** More than a computer takes off a server's hands while nobody reads it. */
const LONG = 30_000_000
/** If something is wrong here, nothing would ever end. */
const limit = { timeout: 10_000 }

async function open(t: TestContext, answer: RequestListener) {
  const server = createServer(answer)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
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

test("nobody holds it up who wants nothing", limit, async (t) => {
  const { close, port, browser, ask } = await open(t, (_, res) => res.end("Hello"))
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

test("whoever waits for an answer gets it, and so does whoever asks one last time", limit, async (t) => {
  const { promise: held, resolve: letGo } = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  const { close, browser, ask } = await open(t, async (req, res) => {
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

test("whoever is slow to take a long answer gets all of it", limit, async (t) => {
  const { close, ask } = await open(t, (_, res) => res.end(Buffer.alloc(LONG)))
  const { answer } = await ask("/")
  const closed = close()
  let size = 0
  for await (const part of answer) size += part.length
  assert.equal(size, LONG)
  await closed
})

test("whoever asks for many things at once and then leaves does not hold it up", limit, async (t) => {
  const warnings: Error[] = []
  const listen = (warning: Error) => void warnings.push(warning)
  process.on("warning", listen)
  t.after(() => process.off("warning", listen))
  const asked = Promise.withResolvers<void>()
  let count = 0
  const { close, port, ask } = await open(t, (req, res) => {
    if (req.url === "/") res.end("Hello")
    else if (++count === 30) asked.resolve()
  })
  // This one is still connected, but wants nothing.
  assert.equal(await (await ask("/")).text(), "Hello")
  const hasty = connect(port, "127.0.0.1")
  hasty.write("GET /slow HTTP/1.1\r\nHost: here\r\n\r\n".repeat(30))
  await asked.promise
  hasty.destroy()
  await close()
  assert.deepEqual(warnings, [], "and nobody can fill the log that way")
})
