import type { Server } from "node:http"
import { Server as Listener, type Socket } from "node:net"

/**
 * How to close a server without cutting anybody off, and without waiting for anybody who wants nothing. Node does
 * one or the other. It waits for connections that browsers and proxies only keep for their next request. Or it
 * closes those, and with them the one of somebody who is slow to take the last part of a long page.
 *
 * Somebody has their answer once the system has taken all of it from us. If the whole container ends right then,
 * whoever reads slowly loses what was still on its way, unless there is a proxy in front, as on Railway. One that
 * we tried took 200 KB off our hands at once, and the largest file here has 100.
 *
 * It takes as long as whoever has to wait the longest for an answer, so there has to be a limit somewhere else.
 */
export function closeGently(server: Server): () => Promise<void> {
  /** How many answers each connection still waits for. Whoever has all of theirs is not in here. */
  const waiting = new Map<Socket, number>()
  let closing = false
  const hangUp = () => {
    if (closing && waiting.size === 0) server.closeAllConnections()
  }
  // Whoever is gone waits for nothing any more. If they had asked for several things at once, Node 22 says so only
  // of the connection, and not of every answer.
  server.on("connection", (socket) => {
    socket.once("close", () => {
      waiting.delete(socket)
      hangUp()
    })
  })
  // Before anything else happens to a request, because an answer can be on its way at once.
  server.prependListener("request", ({ socket }, answer) => {
    waiting.set(socket, (waiting.get(socket) ?? 0) + 1)
    if (closing) answer.setHeader("Connection", "close")
    // They have all of it, or they are gone.
    answer.once("close", () => {
      const left = (waiting.get(socket) ?? 1) - 1
      if (left > 0) waiting.set(socket, left)
      else waiting.delete(socket)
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
