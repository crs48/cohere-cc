import { type DBSchema, type IDBPDatabase, openDB } from "idb"
import type { CircleResponse, CircleRow } from "../../shared/people.ts"
import type { Question, StatsRow, Topic } from "../../shared/protocol.ts"
import type { CircleSize } from "./circle.ts"
import { type Asked, askAgain, isOlder, type Meta, type Patch, type Saved, type Vote } from "./store.ts"

interface Schema extends DBSchema {
  topics: { key: string; value: Topic }
  questions: { key: string; value: Question }
  stats: { key: string; value: StatsRow }
  votes: { key: string; value: Vote }
  asked: { key: string; value: Asked }
  circle: { key: string; value: CircleRow }
  /** "sync" holds the cursors, "circle" how many people that are, and "who" says whose answers these are. */
  meta: { key: string; value: Meta | CircleSize | string }
}
const STORES = ["topics", "questions", "stats", "votes", "asked", "circle", "meta"] as const

/**
 * The copy of everything that this browser keeps in IndexedDB, so that the next visit
 * starts at once, even with no connection.
 *
 * Several tabs may write to it. Each write is one transaction that never replaces something
 * newer with something older, so whichever tab wrote last, the copy is sound.
 *
 * If the browser will not let us store anything, the app carries on without it.
 */
export class Local {
  readonly #name: string
  readonly #who: string | null
  #database: Promise<IDBPDatabase<Schema>> | undefined

  /** If this browser has no copy with that name, it makes one that belongs to `who`. */
  constructor(name: string, who: string | null) {
    this.#name = name
    this.#who = who
  }

  #open(): Promise<IDBPDatabase<Schema>> {
    const forget = () => {
      this.#database = undefined
    }
    const who = this.#who
    this.#database ??= openDB<Schema>(this.#name, 1, {
      // Not only on the first visit: a browser may throw everything away while a page is open. Without a name on it,
      // the next page would take what is saved from then on for somebody else's.
      upgrade(database, _old, _new, tx) {
        for (const store of STORES) database.createObjectStore(store)
        if (who) void tx.objectStore("meta").put(who, "who")
      },
      // A newer version of the app in another tab wants to upgrade. Get out of its way.
      blocking(_current, _blocked, event) {
        ;(event.target as IDBDatabase).close()
        forget()
      },
      terminated: forget,
    }).catch((error) => {
      forget()
      throw error
    })
    return this.#database
  }

  /** Safari sometimes drops the connection to its storage. Opening it again is enough. */
  async #attempt<T>(work: (database: IDBPDatabase<Schema>) => Promise<T>): Promise<T | null> {
    for (const last of [false, true]) {
      let database: IDBPDatabase<Schema> | undefined
      try {
        database = await this.#open()
        return await work(database)
      } catch (error) {
        database?.close()
        this.#database = undefined
        if (last) console.warn("Could not use this browser's storage:", error)
      }
    }
    return null
  }

  /** What was saved last time, or null if the browser will not say. */
  async load(): Promise<Saved | null> {
    return this.#attempt(async (database) => {
      const tx = database.transaction(STORES)
      const [topics, questions, stats, votes, asked, rows, meta, size, who] = await Promise.all([
        tx.objectStore("topics").getAll(),
        tx.objectStore("questions").getAll(),
        tx.objectStore("stats").getAll(),
        tx.objectStore("votes").getAll(),
        tx.objectStore("asked").getAll(),
        tx.objectStore("circle").getAll(),
        tx.objectStore("meta").get("sync"),
        tx.objectStore("meta").get("circle"),
        tx.objectStore("meta").get("who"),
      ])
      return {
        topics,
        questions,
        stats,
        votes,
        asked,
        meta: (meta as Meta | undefined) ?? null,
        circle: size ? { ...(size as CircleSize), rows } : null,
        who: (who as string | undefined) ?? null,
      }
    })
  }

  /**
   * Save something you just did. The whole write is handed to the browser at once, so it
   * goes through even if the page is closed a moment later. False if the browser refuses.
   */
  async saveOwn({ votes, asked }: Patch): Promise<boolean> {
    const isSaved = await this.#attempt(async (database) => {
      const tx = database.transaction(["votes", "asked"], "readwrite")
      for (const vote of votes) void tx.objectStore("votes").put(vote, vote.questionId)
      for (const item of asked) void tx.objectStore("asked").put(item, item.question.id)
      tx.commit()
      await tx.done
      return true
    })
    return isSaved ?? false
  }

  /**
   * Save what came from the server. IndexedDB runs writes in the order they were asked for. False if the
   * browser refuses, or if this copy is not theirs.
   */
  async save(patch: Patch): Promise<boolean> {
    return (await this.#attempt((database) => writePatch(database, patch))) ?? false
  }

  /** Save what the people around you say, for as long as this copy is yours. */
  async saveCircle(who: string, { reset, rows, ready, following, followers }: CircleResponse): Promise<void> {
    await this.#attempt(async (database) => {
      const tx = database.transaction(["circle", "meta"], "readwrite")
      const [circle, meta] = [tx.objectStore("circle"), tx.objectStore("meta")]
      const work: Promise<unknown>[] = []
      if ((await meta.get("who")) === who) {
        if (reset) work.push(circle.clear())
        for (const row of rows) work.push(circle.put(row, row[0]))
        work.push(meta.put({ ready, following, followers }, "circle"))
      }
      await Promise.all([...work, tx.done])
    })
  }

  /** From now on this copy is theirs. What they deleted on another device before they came back goes away. */
  async begin(who: string): Promise<void> {
    await this.#attempt(async (database) => {
      const tx = database.transaction(STORES, "readwrite")
      if ((await tx.objectStore("meta").get("who")) !== who) {
        await Promise.all(STORES.map((store) => tx.objectStore(store).clear()))
        await tx.objectStore("meta").put(who, "who")
      }
      await tx.done
    })
  }

  /** Delete everything, unless they have signed in again since, and another tab has already begun anew. */
  async clear(who: string | null): Promise<void> {
    await this.#attempt(async (database) => {
      const tx = database.transaction(STORES, "readwrite")
      const saved = await tx.objectStore("meta").get("who")
      if (!saved || saved === who) await Promise.all(STORES.map((store) => tx.objectStore(store).clear()))
      await tx.done
    })
  }
}

async function writePatch(database: IDBPDatabase<Schema>, patch: Patch): Promise<boolean> {
  const tx = database.transaction(STORES, "readwrite")
  const topics = tx.objectStore("topics")
  const questions = tx.objectStore("questions")
  const stats = tx.objectStore("stats")
  const votes = tx.objectStore("votes")
  const asked = tx.objectStore("asked")
  const meta = tx.objectStore("meta")
  const work: Promise<unknown>[] = []

  const owner = await meta.get("who")
  // They have deleted everything and signed in again, and this tab has yet to hear of it.
  if (owner && owner !== patch.who) return false
  const saved = (await meta.get("sync")) as Meta | undefined
  const [answers, waiting] = patch.replace ? await Promise.all([votes.getAll(), asked.getAll()]) : [[], []]
  // Another tab has started over since, with a database that has been replaced or restarted.
  const isOutdated = !patch.replace && saved !== undefined && saved.epoch !== patch.meta.epoch
  if (patch.replace) {
    work.push(topics.clear(), questions.clear(), stats.clear())
    for (const topic of patch.topics) work.push(topics.put(topic, topic.id))
    for (const question of patch.questions) work.push(questions.put(question, question.id))
    for (const row of patch.stats) work.push(stats.put(row, row[0]))
    work.push(meta.put(patch.meta, "sync"))
    // This page may not know all that is saved here, if it could not read that in time, and the server may not either,
    // if it has gone back to an earlier copy. Nobody will notice that later, so the next page sends it once more.
    const theirs = new Map(patch.votes.map((vote) => [vote.questionId, vote]))
    for (const vote of answers) {
      const known = theirs.get(vote.questionId)
      if (known && !isOlder(known, vote)) continue
      work.push(votes.put({ ...vote, counted: known?.counted ?? null, dirty: true }, vote.questionId))
    }
    for (const mine of waiting) if (mine.status === "review") work.push(asked.put(askAgain(mine), mine.question.id))
  } else if (saved && !isOutdated) {
    const { cursor, votesCursor } = patch.meta
    if (cursor >= saved.cursor) {
      for (const topic of patch.topics) work.push(topics.put(topic, topic.id))
      for (const question of patch.questions) work.push(questions.put(question, question.id))
      for (const id of patch.removedTopics) work.push(topics.delete(id))
      for (const id of patch.removedQuestions) work.push(questions.delete(id), stats.delete(id))
    }
    for (const row of patch.stats) {
      work.push(stats.get(row[0]).then((old) => (old && old[5] > row[5] ? undefined : stats.put(row, row[0]))))
    }
    // A cursor promises that nothing before it is missing. If an earlier write failed, leave
    // it where it is, and the next visit will ask for everything since then.
    if (patch.from <= saved.cursor) {
      const furthest = {
        ...patch.meta,
        cursor: Math.max(cursor, saved.cursor),
        votesCursor:
          patch.fromVotes <= saved.votesCursor ? Math.max(votesCursor, saved.votesCursor) : saved.votesCursor,
      }
      work.push(meta.put(furthest, "sync"))
    }
  }

  for (const vote of patch.votes) {
    // That the old database had it says nothing about the new one.
    if (isOutdated && !vote.dirty) continue
    const id = vote.questionId
    work.push(votes.get(id).then((old) => (old && isOlder(vote, old) ? undefined : votes.put(vote, id))))
  }
  for (const id of patch.removedVotes) work.push(votes.delete(id))
  for (const item of patch.asked) work.push(asked.put(item, item.question.id))
  for (const id of patch.removedAsked) work.push(asked.delete(id))
  if (patch.who) work.push(meta.put(patch.who, "who"))
  await Promise.all([...work, tx.done])
  return true
}
