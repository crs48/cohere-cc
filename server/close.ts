import type { Server } from "node:http"
import { Server as Listener } from "node:net"

/**
 * How to close a server without cutting anybody off, and without waiting for anybody who wants nothing. Node does
 * one or the other. It waits for connections that browsers and proxies only keep for their next request. Or it
 * closes those, and with them the one of somebody who is slow to take the last part of a long page.
 */
export function closeGently(server: Server): () => Promise<void> {
  let waiting = 0
  let closing = false
  const hangUp = () => {
    if (closing && waiting === 0) server.closeAllConnections()
  }
  // Before anything else happens to a request, because an answer can be on its way at once.
  server.prependListener("request", (_, answer) => {
    waiting++
    if (closing) answer.setHeader("Connection", "close")
    // They have all of it, or they are gone.
    answer.once("close", () => {
      waiting--
      hangUp()
    })
  })
  return async () => {
    closing = true
    // Only the door. Closing an HTTP server would also close every connection that looks idle to Node.
    const closed = new Promise((done) => Listener.prototype.close.call(server, done))
    hangUp()
    await closed
  }
}
