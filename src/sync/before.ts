import { deleteDB, openDB } from "idb"
import { OLD_KEY_HEADER, type VoteRow } from "../../shared/protocol.ts"
import { atMost, type Engine } from "./engine.ts"
import type { Vote } from "./store.ts"

/** What this browser has answered without a name, and the key that says whose answers these are. */
export interface Before {
  key: string
  answers: VoteRow[]
}

/** Another tab can stand in the way of deleting a database. The browser then does it once that is closed. */
const PATIENCE_MS = 3_000

/**
 * When nobody had to sign in, a browser kept its answers in a database that was simply called "cohere". It is
 * still there, and so are they. Whoever signs in may not be the one who gave them, or may not want their name
 * on them. So nothing happens to them until somebody says that they are theirs, or that they have to go.
 */
export function createBefore(engine: Engine, name = "cohere") {
  /** Null if there are none. */
  async function before(): Promise<Before | null> {
    try {
      // Opening a database that is not there would make one.
      const databases = await indexedDB.databases()
      if (!databases.some((database) => database.name === name)) return null
      const database = await openDB(name)
      try {
        const tx = database.transaction(["votes", "meta"])
        const votes: Vote[] = await tx.objectStore("votes").getAll()
        const key: string | undefined = await tx.objectStore("meta").get("key")
        const answers = votes.map(({ questionId, choice, at }): VoteRow => [questionId, choice, at])
        return answers.length > 0 ? { key: key ?? "", answers } : null
      } finally {
        // As long as it is open, nobody can delete it.
        database.close()
      }
    } catch {
      return null
    }
  }

  /** The server only knows them by their key. */
  const deleteThere = (key: string) =>
    engine.request("/api/before", { method: "DELETE", headers: { [OLD_KEY_HEADER]: key } })
  const deleteHere = () => atMost(PATIENCE_MS, deleteDB(name))

  return {
    before,

    /** They are yours, with the times they are from. Can be repeated. Throws if it has to be. */
    async adopt(): Promise<void> {
      const old = await before()
      if (!old || !engine.store.who) return
      await deleteThere(old.key)
      // So that nobody sees them counted twice, not even for a moment.
      await engine.flush()
      await engine.takeOver(old.answers)
      await deleteHere()
    },

    /** They disappear, from here and from everybody's totals. Throws if the server cannot be reached. */
    async discard(): Promise<void> {
      const old = await before()
      if (!old) return
      await deleteThere(old.key)
      await deleteHere()
    },
  }
}
