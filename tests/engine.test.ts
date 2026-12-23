import assert from "node:assert/strict"
import { after, afterEach, before, describe, test } from "node:test"
import { pullShared } from "../server/sync.ts"
import type { LiveMessage } from "../shared/protocol.ts"
import { closeAll, type Network, offline, online, browser as openBrowser, type Tab, tally } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newQuestion,
  person,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer({ behindProxy: true })
})
afterEach(closeAll)
after(() => server.close())

const browser = (app = server.app, network: Network = online, gatherMs = 0) => openBrowser(app, network, gatherMs)

/** What the live stream would send now. */
const live = (since: number): Promise<LiveMessage> => pullShared(server.sql, since)

describe("answering", () => {
  test("shows at once, and nothing changes on screen when the server confirms", async () => {
    const [id] = (await addQuestions(server.sql, 1, "now")) as [string]
    await person(server.app).push({ [id]: -1 })
    const { store, engine } = browser()
    await engine.flush()
    assert.deepEqual(tally(store, id), { choice: null, agree: 0, pass: 0, disagree: 1 })

    const seen: unknown[] = []
    store.watch(id, () => seen.push(tally(store, id)))
    engine.answer(id, 1)
    const mine = { choice: 1, agree: 1, pass: 0, disagree: 1 }
    assert.deepEqual(tally(store, id), mine, "before any request")
    await engine.flush()
    assert.equal(store.pending, 0)
    for (const step of seen) assert.deepEqual(step, mine)

    engine.answer(id, 0)
    assert.deepEqual(tally(store, id), { choice: 0, agree: 0, pass: 1, disagree: 1 })
    await engine.flush()
    assert.deepEqual(tally(store, id), { choice: 0, agree: 0, pass: 1, disagree: 1 })
  })

  test("changing your mind while the first answer is on its way", async () => {
    const [id] = (await addQuestions(server.sql, 1, "mind")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    let changed = false
    state.network = async (path, _init, go) => {
      const response = await go()
      if (path === "/api/push" && !changed) {
        changed = true
        engine.answer(id, -1)
      }
      return response
    }
    engine.answer(id, 1)
    await engine.flush()
    await until(() => store.pending === 0, "both answers are in")
    assert.deepEqual(tally(store, id), { choice: -1, agree: 0, pass: 0, disagree: 1 })
    const [row] = await server.sql`select agree, disagree from question_stats where question_id = ${id}`
    assert.deepEqual({ ...row }, { agree: 0, disagree: 1 })
  })

  test("offline: answers are kept, survive a restart, and go out later", async () => {
    const ids = await addQuestions(server.sql, 3, "tunnel")
    const phone = browser()
    await phone.engine.flush()
    phone.state.network = offline
    for (const id of ids) phone.engine.answer(id, 1)
    await phone.engine.flush()
    assert.equal(phone.store.connection.online, false)
    assert.equal(phone.store.pending, 3)
    await assert.rejects(phone.engine.forget(), "cannot be done offline")
    assert.equal(phone.store.pending, 3)

    phone.close()
    const later = await phone.visit()
    assert.equal(later.store.pending, 3)
    assert.deepEqual(tally(later.store, ids[0]!), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    assert.ok(later.store.questions.size > 0, "the questions are there without a connection")
    phone.state.network = online
    await later.engine.flush()
    assert.equal(later.store.pending, 0)
    assert.equal(later.store.connection.online, true)
    const [row] = await server.sql`select count(*)::int as n from votes where question_id = any(${ids}::text[])`
    assert.equal(row!.n, 3)
  })

  test("a lost reply does not count anybody twice", async () => {
    const [id] = (await addQuestions(server.sql, 1, "lost")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    let losses = 3
    state.network = async (_p, _i, go) => {
      const response = await go()
      if (losses-- > 0) throw new TypeError("The connection was lost")
      return response
    }
    engine.answer(id, 1)
    await engine.flush()
    assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    await until(() => store.pending === 0, "it gets through")
    assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("hundreds of answers go out in batches", async () => {
    const ids = await addQuestions(server.sql, 450, "many")
    const { store, engine, state } = browser()
    await engine.flush()
    state.requests = 0
    for (const id of ids) engine.answer(id, 1)
    await engine.flush()
    assert.equal(store.pending, 0)
    assert.ok(state.requests <= 4, `${state.requests} requests`)
  })

  test("an answer to a question that has been taken down is dropped, not sent forever", async () => {
    const [id] = (await addQuestions(server.sql, 1, "down")) as [string]
    const { store, engine } = browser()
    await engine.flush()
    await server.sql`update questions set status = 'hidden' where id = ${id}`
    engine.answer(id, 1)
    await engine.flush()
    assert.equal(store.pending, 0)
    assert.equal(store.question(id), undefined)
  })
})

describe("the saved copy", () => {
  /** What a first visit gets along with the page. */
  const snapshot = async () => ({ ...(await person(server.app, null).sync()), key: null, asked: [] })

  test("an answer given in the first moments of a first visit is not lost", async () => {
    const [id] = (await addQuestions(server.sql, 1, "first")) as [string]
    const phone = browser(server.app, offline)
    await phone.engine.load(await snapshot())
    phone.engine.answer(id, 1)
    phone.close() // long before the questions have been saved
    phone.state.network = online
    const again = await phone.visit()
    assert.equal(again.store.view(id).choice, 1)
    await again.engine.flush()
    assert.equal(again.store.pending, 0)
    assert.deepEqual(tally(again.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("the last answer goes out while the page is closing, even on a first visit", async () => {
    const [id] = (await addQuestions(server.sql, 1, "bye")) as [string]
    const phone = browser(server.app, online, 60_000) // it would have waited a while for more answers
    await phone.engine.load(await snapshot())
    phone.engine.answer(id, 1)
    await until(() => phone.store.key !== null, "it has an identity")
    phone.engine.farewell()
    phone.close()
    const count = async () => (await server.sql`select 1 from votes where question_id = ${id}`).length
    await until(async () => (await count()) === 1, "the answer has arrived")
  })

  test("a page that is too old for the server leaves its questions to the one that replaces it", async () => {
    const [id] = (await addQuestions(server.sql, 1, "old")) as [string]
    const phone = browser(server.app, async () => new Response(null, { status: 409 }))
    const next = new Promise<Tab>((done) => {
      phone.state.onOutdated = () => {
        phone.close()
        done(phone.visit())
      }
    })
    await phone.engine.load(await snapshot())
    await phone.engine.flush()
    assert.ok((await next).store.questions.has(id))
  })

  test("something that could not be saved is asked for again", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "hole")) as [string, string]
    const { store, engine, visit } = browser()
    await engine.flush()
    const { cursor } = store.meta
    await person(server.app).push({ [one]: 1 })
    // (A transaction that is still open somewhere on the same Postgres holds the cursor back.)
    let lost = await live(cursor)
    await until(async () => {
      lost = await live(cursor)
      return lost.cursor > cursor
    }, "the cursor moves on")
    store.applyLive(lost) // applied, but the write to storage failed
    await person(server.app).push({ [two]: 1 })
    engine.receive(await live(store.meta.cursor))
    const next = await visit()
    assert.ok(next.store.meta.cursor <= cursor, "the saved copy does not claim to be complete")
    await next.engine.flush()
    assert.equal(next.store.view(one).agree, 1)
    assert.equal(next.store.view(two).agree, 1)
  })

  test("a slower tab cannot undo what a faster one has saved", async () => {
    const [id] = (await addQuestions(server.sql, 1, "slow")) as [string]
    const fast = browser()
    await fast.engine.flush()
    const slow = await fast.visit()
    const { cursor } = fast.store.meta
    await server.sql`update questions set body = 'Is this the first wording?' where id = ${id}`
    const first = await live(cursor)
    await server.sql`update questions set body = 'Is this the second wording?' where id = ${id}`
    fast.engine.receive(await live(cursor))
    slow.engine.receive(first)
    assert.equal(slow.store.question(id)?.body, "Is this the first wording?")
    const next = await fast.visit()
    await next.engine.flush()
    assert.equal(next.store.question(id)?.body, "Is this the second wording?")
  })
})

describe("hearing from others", () => {
  test("tallies move as other people answer, without asking the server", async () => {
    const [id] = (await addQuestions(server.sql, 1, "others")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    engine.answer(id, 1)
    await engine.flush()
    const { cursor } = store.meta
    state.requests = 0
    await person(server.app).push({ [id]: -1 })
    engine.receive(await live(cursor))
    assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 1 })
    assert.equal(state.requests, 0)
  })

  test("the stream can overtake the reply to your own answer", async () => {
    const [id] = (await addQuestions(server.sql, 1, "race")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    const { cursor } = store.meta
    state.network = async (_p, _i, go) => {
      const response = await go()
      engine.receive(await live(cursor)) // already counts this answer, but we do not know that yet
      assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
      return response
    }
    engine.answer(id, 1)
    await engine.flush()
    assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("a message that does not follow on makes it catch up by itself", async () => {
    const [id] = (await addQuestions(server.sql, 1, "gap")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    await person(server.app).push({ [id]: 1 })
    const message = await live(store.meta.cursor)
    state.requests = 0
    engine.receive({ ...message, from: store.meta.cursor + 1000, cursor: store.meta.cursor + 1000, stats: [] })
    await until(() => store.view(id).agree === 1, "it has caught up")
    assert.equal(state.requests, 1)
  })

  test("old news never replaces new", async () => {
    const [id] = (await addQuestions(server.sql, 1, "stale")) as [string]
    const { store, engine } = browser()
    await engine.flush()
    const { cursor } = store.meta
    await person(server.app).push({ [id]: 1 })
    const old = await live(cursor)
    await person(server.app).push({ [id]: 1 })
    engine.receive(await live(cursor))
    assert.equal(store.view(id).agree, 2)
    engine.receive(old)
    assert.equal(store.view(id).agree, 2)
  })

  test("a tally that has to wait for your own answer is not forgotten", async () => {
    const [id] = (await addQuestions(server.sql, 1, "wait")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    state.network = offline
    engine.answer(id, 1)
    await engine.flush()
    await person(server.app).push({ [id]: -1 })
    engine.receive(await live(store.meta.cursor))
    assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    // The answer turns out to be on record already, sent by a tab that has since closed. That
    // settles it without a word about anybody else.
    store.adopt([{ ...store.votes.get(id)!, counted: null, dirty: false }], [])
    state.network = online
    await engine.flush()
    assert.deepEqual([store.view(id).agree, store.view(id).disagree], [1, 1])
  })

  test("two tabs agree with each other", async () => {
    const [id] = (await addQuestions(server.sql, 1, "tabs")) as [string]
    const one = browser()
    await one.engine.flush()
    one.engine.answer(id, 1)
    await one.engine.flush()
    const two = await one.visit()
    await two.engine.flush()
    one.engine.answer(id, -1)
    const expected = { choice: -1, agree: 0, pass: 0, disagree: 1 }
    await until(() => two.store.view(id).choice === -1, "the other tab has heard")
    assert.deepEqual(tally(two.store, id), expected)
    await one.engine.flush()
    await until(() => two.store.pending === 0, "the other tab knows it has been sent")
    assert.deepEqual(tally(two.store, id), expected)
  })
})

describe("asking", () => {
  test("a new question is there at once, with your answer, and then for everybody", async () => {
    const { store, engine } = browser()
    await engine.flush()
    const question = newQuestion("Is this visible before it is sent?")
    engine.ask(question)
    engine.answer(question.id, 1)
    assert.equal(store.question(question.id)?.body, question.body)
    assert.deepEqual(tally(store, question.id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    await engine.flush()
    assert.equal(store.pending, 0)
    assert.equal(store.asked.size, 0)
    assert.ok(store.questions.has(question.id))
    assert.deepEqual(tally(store, question.id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    const other = browser()
    await other.engine.flush()
    assert.deepEqual(tally(other.store, question.id), { choice: null, agree: 1, pass: 0, disagree: 0 })
  })

  test("a duplicate is explained and cleared away", async () => {
    const { store, engine, rejected } = browser()
    await person(server.app).push([], [newQuestion("Was this already asked?")])
    const copy = newQuestion("was this already asked")
    engine.ask(copy)
    engine.answer(copy.id, 1)
    await engine.flush()
    assert.deepEqual(rejected, ["duplicate"])
    assert.equal(store.pending, 0)
    assert.equal(store.question(copy.id), undefined)
  })

  test("more than one request can carry, with answers to each", async () => {
    const app = server.another({ behindProxy: true })
    const { store, engine, rejected } = browser(app)
    const questions = Array.from({ length: 15 }, (_, i) => newQuestion(`Is this the question numbered ${i}?`))
    for (const question of questions) {
      engine.ask(question)
      engine.answer(question.id, -1)
    }
    await engine.flush()
    assert.deepEqual(rejected, [])
    assert.equal(store.pending, 0)
    for (const { id } of questions) assert.deepEqual(tally(store, id), { choice: -1, agree: 0, pass: 0, disagree: 1 })
  })

  test("waiting for approval, then approved", async () => {
    const app = server.another({ reviewQuestions: true })
    const { store, engine } = browser(app)
    const question = newQuestion("Will this one be approved in the end?")
    engine.ask(question)
    engine.answer(question.id, 1)
    await engine.flush()
    assert.equal(store.asked.get(question.id)?.status, "review")
    assert.equal(store.pending, 0)
    assert.deepEqual(tally(store, question.id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    await server.sql`update questions set status = 'live' where id = ${question.id}`
    await engine.flush()
    assert.equal(store.asked.size, 0)
    assert.ok(store.questions.has(question.id))
    assert.deepEqual(tally(store, question.id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })
})

describe("when things go badly wrong", () => {
  test("after the database is restored from a backup, browsers put back what it lost", async () => {
    const own = await startServer({ behindProxy: true })
    try {
      const ids = await addQuestions(own.sql, 5, "backup")
      const ann = browser(own.app)
      const bob = browser(own.app)
      ann.engine.answer(ids[0]!, 1)
      bob.engine.answer(ids[0]!, -1)
      await Promise.all([ann.engine.flush(), bob.engine.flush()])
      // The backup is from before either of them ever answered.
      await own.sql`delete from users`
      await newEpoch(own.sql)
      await ann.engine.flush()
      await bob.engine.flush()
      await ann.engine.flush()
      const expected = { agree: 1, pass: 0, disagree: 1 }
      assert.deepEqual(tally(ann.store, ids[0]!), { choice: 1, ...expected })
      assert.deepEqual(tally(bob.store, ids[0]!), { choice: -1, ...expected })
      assert.equal(await countMismatches(own.sql), 0)
    } finally {
      await own.close()
    }
  })

  test("deleting your answers leaves nothing behind, here or there", async () => {
    const [id] = (await addQuestions(server.sql, 1, "erase")) as [string]
    const ann = browser()
    await ann.engine.flush()
    ann.engine.answer(id, 1)
    await ann.engine.forget()
    ann.close()
    const again = await ann.visit()
    assert.equal(again.store.votes.size, 0)
    assert.equal(again.store.key, null)
    await again.engine.flush()
    assert.deepEqual(tally(again.store, id), { choice: null, agree: 0, pass: 0, disagree: 0 })
  })

  test("a browser that refuses to store anything still works", async () => {
    const [id] = (await addQuestions(server.sql, 1, "private")) as [string]
    const real = globalThis.indexedDB
    const warn = console.warn
    console.warn = () => {}
    try {
      Object.defineProperty(globalThis, "indexedDB", {
        configurable: true,
        value: {
          open: () => {
            throw new Error("denied")
          },
        },
      })
      const { store, engine } = browser()
      await engine.load()
      await engine.flush()
      engine.answer(id, 1)
      await engine.flush()
      assert.equal(store.pending, 0)
      assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    } finally {
      Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: real })
      console.warn = warn
    }
  })
})
