import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { after, afterEach, before, describe, test } from "node:test"
import { openDB } from "idb"
import type { Choice } from "../shared/protocol.ts"
import { createBefore } from "../src/sync/before.ts"
import { Local } from "../src/sync/local.ts"
import { closeAll, offline, online, browser as openBrowser, type Tab } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newKey,
  type SignedIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer({ behindProxy: true })
})
after(() => server.close())
afterEach(closeAll)

const LONG_AGO = Date.UTC(2026, 5, 1)
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex")

/** What a browser had in its storage when nobody had to sign in, and what the server had of that. */
async function fromBefore(given: Record<string, { choice: Choice; sent?: boolean }>) {
  const [name, key] = [randomUUID(), newKey()]
  const save = async () => {
    const database = await openDB(name, 1, {
      upgrade(database) {
        for (const store of ["topics", "questions", "stats", "votes", "asked", "meta"])
          database.createObjectStore(store)
      },
    })
    await database.put("meta", key, "key")
    for (const [questionId, { choice, sent = true }] of Object.entries(given)) {
      const vote = { questionId, choice, at: LONG_AGO, counted: sent ? choice : null, dirty: !sent }
      await database.put("votes", vote, questionId)
    }
    database.close()
  }
  await save()
  const [user] = await server.sql`insert into users (key_hash) values (${hashOf(key)}) returning id`
  for (const [id, { choice, sent = true }] of Object.entries(given)) {
    if (sent)
      await server.sql`
        insert into votes (user_id, question_id, choice, answered_at)
        values (${user!.id}, ${id}, ${choice}, ${new Date(LONG_AGO)})`
  }
  return { name, key, save }
}
const isThere = async (name: string) => (await indexedDB.databases()).some((database) => database.name === name)
/** Whether the server still has anything with this key. */
const isKnown = async (key: string) => (await server.sql`select from users where key_hash = ${hashOf(key)}`).length > 0
/** What the server has in somebody's name. */
async function answersOf({ id }: SignedIn): Promise<Record<string, [choice: Choice, at: number]>> {
  const rows = await server.sql<{ question_id: string; choice: Choice; answered_at: Date }[]>`
    select question_id, choice, answered_at from votes where user_id = ${id}::bigint`
  return Object.fromEntries(rows.map((row) => [row.question_id, [row.choice, row.answered_at.getTime()]]))
}
const totals = ({ store }: Tab, id: string) => {
  const { agree, pass, disagree } = store.view(id)
  return [agree, pass, disagree]
}

describe("what a browser has answered without a name", () => {
  test("gets one when somebody says that it is theirs, and not before", async () => {
    const [one, two, three, four] = (await addQuestions(server.sql, 4, "adopt")) as [string, string, string, string]
    const old = await fromBefore({
      [one]: { choice: 1 },
      [two]: { choice: -1 },
      [three]: { choice: 0, sent: false },
      [four]: { choice: 1 },
    })
    const ann = openBrowser(server.app)
    const { before, adopt } = createBefore(ann.engine, old.name)
    await ann.engine.flush()
    await newEpoch(server.sql)
    await ann.engine.flush()
    const next = await ann.visit()
    await next.engine.flush()
    assert.deepEqual([await answersOf(ann.account), next.store.votes.size], [{}, 0])
    // It would send them for her in the end, and here she has to do that herself.
    next.close()

    const rows = [
      [one, 1, LONG_AGO],
      [two, -1, LONG_AGO],
      [three, 0, LONG_AGO],
      [four, 1, LONG_AGO],
    ]
    assert.deepEqual(await before(), { key: old.key, answers: rows })

    // She has said something else since, and on another device something else even earlier.
    ann.engine.answer(two, 1)
    await server.sql`
      insert into votes (user_id, question_id, choice, answered_at)
      values (${ann.account.id}::bigint, ${four}, -1, ${new Date(LONG_AGO - 1)})`
    await ann.engine.flush()
    const shown: number[] = []
    for (const id of [one, four]) ann.store.watch(id, () => shown.push(ann.store.view(id).total))
    await adopt()
    await until(() => ann.store.pending === 0, "they have been sent without being asked for")
    assert.ok(Math.max(...shown) === 1, `never counted twice: ${shown}`)
    const now = await answersOf(ann.account)
    assert.deepEqual([now[one], now[two]![0], now[three], now[four]], [[1, LONG_AGO], 1, [0, LONG_AGO], [1, LONG_AGO]])
    assert.deepEqual(
      [totals(ann, one), totals(ann, two), totals(ann, three), totals(ann, four)],
      [
        [1, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [1, 0, 0],
      ],
    )
    assert.equal(ann.store.answered, 4)
    assert.equal(await countMismatches(server.sql), 0)
    assert.deepEqual([await isKnown(old.key), await isThere(old.name), await before()], [false, false, null])
    // Everything that this browser keeps is hers now.
    assert.equal((await ann.saved(ann.store.who))?.votes.length, 4)
  })

  test("is there at once, in every tab, and gives way to what has been said since", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "at-once")) as [string, string]
    const old = await fromBefore({ [one]: { choice: 1 }, [two]: { choice: -1 } })
    const ann = openBrowser(server.app)
    await ann.engine.flush()
    const other = await ann.visit()
    const shown = ({ store }: Tab) => [one, two].map((id) => store.view(id).choice)
    assert.deepEqual([shown(ann), shown(other)], [Array(2).fill(null), Array(2).fill(null)])

    // Nothing but the deletion gets through, so all of this happens in her browser.
    ann.state.network = (path, init, go) => (path === "/api/before" ? go() : offline(path, init, go))
    ann.engine.answer(two, 1)
    await createBefore(ann.engine, old.name).adopt()
    assert.deepEqual(shown(ann), [1, 1])
    await until(() => shown(other)[0] === 1, "the other tab has heard of them")
    assert.deepEqual(shown(other), [1, 1])
  })

  test("gets lost at no point, wherever that is interrupted", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "halfway")) as [string, string]
    const old = await fromBefore({ [one]: { choice: 1 }, [two]: { choice: -1, sent: false } })
    const ann = openBrowser(server.app)
    const { before, adopt } = createBefore(ann.engine, old.name)
    await ann.engine.flush()

    ann.state.network = offline
    await assert.rejects(adopt())
    assert.deepEqual([ann.store.votes.size, await isKnown(old.key)], [0, true])
    // The server does it, but its reply gets lost.
    ann.state.network = async (_path, _init, go) => {
      await go()
      throw new TypeError("Failed to fetch")
    }
    await assert.rejects(adopt())
    assert.deepEqual([ann.store.votes.size, await isKnown(old.key)], [0, false])
    assert.equal((await before())?.answers.length, 2)

    // This time they do not get any further than this browser, and that has to do until there is a connection.
    ann.state.network = (path, init, go) => (path === "/api/before" ? go() : offline(path, init, go))
    await adopt()
    assert.equal(await isThere(old.name), false)
    ann.close()
    ann.state.network = online
    const next = await ann.visit()
    await next.engine.flush()
    const now = await answersOf(ann.account)
    assert.deepEqual(now, { [one]: [1, LONG_AGO], [two]: [-1, LONG_AGO] })

    // The browser was closed before the old database was gone. In the meantime, she has thought again.
    await old.save()
    next.engine.answer(one, -1)
    next.engine.takeBack(two)
    await createBefore(next.engine, old.name).adopt()
    await next.engine.flush()
    const last = await answersOf(ann.account)
    assert.deepEqual([last[one]![0], last[two]![0], await isThere(old.name)], [-1, null, false])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("never replaces something newer, even if this page could not read that in time", async () => {
    const [id] = (await addQuestions(server.sql, 1, "newer")) as [string]
    const old = await fromBefore({ [id]: { choice: 1 } })
    const ann = openBrowser(server.app, offline)
    ann.engine.answer(id, -1)
    ann.close()
    ann.state.network = online
    const { load } = Local.prototype
    Local.prototype.load = async () => null
    const page = await ann.visit().finally(() => {
      Local.prototype.load = load
    })
    await createBefore(page.engine, old.name).adopt()
    await page.engine.flush()
    page.close()
    const next = await ann.visit()
    await next.engine.flush()
    assert.equal(next.store.view(id).choice, -1)
    assert.equal((await answersOf(ann.account))[id]![0], -1)
  })

  test("stays where it is if this browser saves nothing", async () => {
    const [id] = (await addQuestions(server.sql, 1, "unsaved")) as [string]
    const old = await fromBefore({ [id]: { choice: 1 } })
    const ann = openBrowser(server.app)
    await ann.engine.flush()
    const real = IDBDatabase.prototype.transaction
    const warn = console.warn
    console.warn = () => {}
    IDBDatabase.prototype.transaction = function (stores, mode) {
      if (mode === "readwrite") throw new DOMException("There is no room left", "QuotaExceededError")
      return real.call(this, stores, mode)
    }
    try {
      await assert.rejects(createBefore(ann.engine, old.name).adopt())
    } finally {
      IDBDatabase.prototype.transaction = real
      console.warn = warn
    }
    assert.equal(await isThere(old.name), true)
  })

  test("disappears if somebody wants that, also without signing in", async () => {
    const [id] = (await addQuestions(server.sql, 1, "discard")) as [string]
    const old = await fromBefore({ [id]: { choice: 1 } })
    const ann = openBrowser(server.app)
    ann.cookies.clear()
    const nobody = await ann.visit()
    await nobody.engine.flush()
    const { adopt, discard } = createBefore(nobody.engine, old.name)
    await adopt()
    assert.deepEqual([await isKnown(old.key), await isThere(old.name)], [true, true], "they would be nobody's")

    ann.state.network = offline
    await assert.rejects(discard())
    assert.deepEqual([await isKnown(old.key), await isThere(old.name)], [true, true])
    ann.state.network = online
    await discard()
    assert.deepEqual([await isKnown(old.key), await isThere(old.name)], [false, false])
    await nobody.engine.flush()
    assert.deepEqual(totals(nobody, id), [0, 0, 0])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("is not made by looking for it", async () => {
    const ann = openBrowser(server.app)
    await ann.engine.flush()
    const { requests } = ann.state
    const missing = randomUUID()
    const nothing = createBefore(ann.engine, missing)
    assert.equal(await nothing.before(), null)
    await nothing.adopt()
    await nothing.discard()
    assert.equal(await isThere(missing), false)
    // Somebody has only looked around, or it is something else altogether.
    const empty = await fromBefore({})
    assert.equal(await createBefore(ann.engine, empty.name).before(), null)
    const strange = randomUUID()
    ;(await openDB(strange, 7, { upgrade: (database) => void database.createObjectStore("things") })).close()
    assert.equal(await createBefore(ann.engine, strange).before(), null)
    assert.equal(ann.state.requests, requests)
    assert.deepEqual([await isThere(empty.name), await isThere(strange)], [true, true], "neither has been touched")
  })
})
