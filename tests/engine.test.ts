import assert from "node:assert/strict"
import { after, afterEach, before, describe, test } from "node:test"
import { pullShared } from "../server/sync.ts"
import type { LiveMessage } from "../shared/protocol.ts"
import { Local } from "../src/sync/local.ts"
import { closeAll, type Network, offline, online, browser as openBrowser, type Tab, tally } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newQuestion,
  person,
  type SignedIn,
  signIn,
  startServer,
  type TestServer,
  until,
  untilSettled,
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

  test("one answer is one request, however busy the stream is", async () => {
    const [id] = (await addQuestions(server.sql, 1, "busy")) as [string]
    const { store, engine, state } = browser()
    await engine.flush()
    const { cursor } = store.meta
    state.requests = 0
    state.network = async (_p, _i, go) => {
      for (const choice of [1, -1] as const) {
        await person(server.app).push({ [id]: choice })
        engine.receive({ ...(await live(cursor)), from: store.meta.cursor + (choice === 1 ? 0 : 1) })
      }
      return go()
    }
    engine.answer(id, 1)
    await engine.flush()
    assert.equal(store.pending, 0)
    assert.deepEqual(tally(store, id), { choice: 1, agree: 2, pass: 0, disagree: 1 })
    await new Promise((done) => setTimeout(done, 30))
    assert.equal(state.requests, 1)
  })

  test("when the server asks for patience, nothing cuts it short, and then everything goes out at once", async () => {
    const ids = (await addQuestions(server.sql, 3, "queue")) as [string, string, string]
    const { store, engine, state } = browser()
    await engine.flush()
    state.requests = 0
    state.network = async () => new Response(null, { status: 429, headers: { "retry-after": "0.5" } })
    engine.answer(ids[0], 1)
    await until(() => state.requests === 1, "it has been turned away")
    state.network = online

    engine.answer(ids[1], 1)
    engine.sync()
    engine.receive({ ...(await live(store.meta.cursor)), from: store.meta.cursor + 1 })
    await new Promise((done) => setTimeout(done, 50))
    engine.answer(ids[2], 1)
    assert.equal(state.requests, 1)
    assert.equal(store.pending, 3)
    assert.equal(store.connection.online, true, "nobody is told that they are offline")
    await until(() => store.pending === 0, "all three have been sent")
    assert.equal(state.requests, 2)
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
  const snapshotFor = ({ account }: { account: SignedIn }) => person(server.app, account).sync()

  /** While `work` is going on, this browser cannot save anything. */
  const withoutStorage = async (work: () => Promise<void>) => {
    const { save, saveOwn } = Local.prototype
    Object.assign(Local.prototype, { save: async () => false, saveOwn: async () => false })
    await work().finally(() => Object.assign(Local.prototype, { save, saveOwn }))
  }

  test("an answer given in the first moments of a first visit is not lost", async () => {
    const [id] = (await addQuestions(server.sql, 1, "first")) as [string]
    const phone = browser(server.app, offline)
    await phone.engine.load(await snapshotFor(phone))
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
    await phone.engine.load(await snapshotFor(phone))
    phone.engine.answer(id, 1)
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
    await phone.engine.load(await snapshotFor(phone))
    await phone.engine.flush()
    assert.ok((await next).store.questions.has(id))
  })

  test("something that could not be saved is asked for again", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "hole")) as [string, string]
    const { store, engine, visit } = browser()
    await engine.flush()
    const { cursor } = store.meta
    await person(server.app).push({ [one]: 1 })
    let lost = await live(cursor)
    await untilSettled(async () => {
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

  test("a tally that could not be saved the first time is saved when it comes again", async () => {
    const [mine, other] = (await addQuestions(server.sql, 2, "again")) as [string, string]
    const { store, engine, visit } = browser()
    await engine.flush()
    await Promise.all([person(server.app).push({ [mine]: 1 }), person(server.app).push({ [other]: 1 })])
    const message = await live(store.meta.cursor)
    engine.answer(mine, 1)
    const { patch } = store.applyLive(message) // the write to storage failed
    assert.ok(patch?.stats.some((row) => row[0] === other))
    await engine.flush()
    const next = await visit()
    assert.deepEqual(tally(next.store, mine), { choice: 1, agree: 2, pass: 0, disagree: 0 })
    assert.deepEqual(tally(next.store, other), { choice: null, agree: 1, pass: 0, disagree: 0 })
  })

  test("so is one of your own answers", async () => {
    const [id] = (await addQuestions(server.sql, 1, "unsaved")) as [string]
    const phone = browser()
    await phone.engine.flush()
    await server.sql.begin(async (tx) => {
      // As long as this goes on, every reply brings the same answer again.
      await tx`select pg_current_xact_id()`
      await withoutStorage(async () => {
        phone.engine.answer(id, 1)
        await phone.engine.flush()
      })
      await phone.engine.flush()
    })
    const { cursor } = phone.store.meta
    // If the phone asked each time, it would have to save everything again, and could not keep up.
    await untilSettled(async () => (await live(cursor)).cursor > cursor, "the cursor moves on")
    await phone.engine.flush()
    assert.ok(phone.store.meta.cursor > cursor)
    const next = await phone.visit()
    assert.deepEqual(tally(next.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("after a restart of the database, everything is saved afresh", async () => {
    const [id] = (await addQuestions(server.sql, 1, "afresh")) as [string]
    const phone = browser()
    await phone.engine.flush()
    await withoutStorage(async () => {
      phone.engine.answer(id, 1)
      await phone.engine.flush()
    })
    await newEpoch(server.sql)
    await phone.engine.flush()
    const next = await phone.visit()
    assert.equal(next.store.meta.epoch, phone.store.meta.epoch)
    assert.deepEqual(tally(next.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("what it could not read in time is sent again as well, if the database was restored from before that", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "unread")) as [string, string]
    const phone = browser(server.another({ reviewQuestions: true }))
    phone.engine.answer(two, -1)
    await phone.engine.flush()
    const [backup] = await server.sql`
      select user_id, question_id, choice, answered_at from votes where question_id = ${two}`
    const question = newQuestion("Does this one get lost with the database?")
    phone.engine.ask(question)
    for (const id of [one, two]) phone.engine.answer(id, 1)
    await phone.engine.flush()
    phone.close()
    await server.sql`delete from votes where question_id in ${server.sql([one, two])}`
    await server.sql`delete from questions where id = ${question.id}`
    await server.sql`delete from removed where id = ${question.id}`
    await server.sql`insert into votes ${server.sql(backup!)}`
    await newEpoch(server.sql)

    const { load } = Local.prototype
    Local.prototype.load = async () => null
    const slow = await phone.visit().finally(() => {
      Local.prototype.load = load
    })
    await slow.engine.flush()
    const known = [slow.store.view(one).choice, slow.store.view(two).choice, slow.store.asked.size]
    assert.deepEqual(known, [null, -1, 0], "this page knows no more than the backup")
    slow.close()
    const next = await phone.visit()
    await next.engine.flush()
    for (const id of [one, two])
      assert.deepEqual(tally(next.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 }, id)
    assert.deepEqual([next.store.pending, next.store.asked.get(question.id)?.status], [0, "review"])
    const answers = await server.sql`select from votes where question_id in ${server.sql([one, two])} and choice = 1`
    assert.equal(answers.length, 2)
    assert.equal((await server.sql`select from questions where id = ${question.id}`).length, 1)
  })

  test("an answer from another device that could not be saved is asked for again", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "unheard")) as [string, string]
    const laptop = browser()
    await laptop.engine.flush()
    const other = await laptop.visit()
    await other.engine.flush()
    await person(server.app, signIn(server.sql, laptop.account)).push({ [one]: 1 })
    const [vote] = await server.sql`select changed_xid::text as xid from votes where question_id = ${one}`
    const hasMovedOn = async () => {
      await laptop.engine.flush()
      return laptop.store.meta.votesCursor > Number(vote!.xid)
    }
    await withoutStorage(() => untilSettled(hasMovedOn, "the server does not send it to this tab any more"))
    assert.equal(laptop.store.view(one).choice, 1)
    // Then both tabs hear the same from the stream, which says nothing about that.
    const { cursor } = other.store.meta
    await person(server.app).push({ [two]: -1 })
    const message = await live(cursor)
    for (const { engine } of [other, laptop]) engine.receive(message)
    const next = await laptop.visit()
    await next.engine.flush()
    assert.deepEqual(tally(next.store, one), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("what you say after the browser has thrown it away is there on the next visit", async () => {
    const [id] = (await addQuestions(server.sql, 1, "thrown")) as [string]
    const phone = browser()
    await phone.engine.flush()
    await phone.evict(phone.store.who)
    phone.state.network = offline
    phone.engine.answer(id, 1)
    phone.close()
    const next = await phone.visit()
    assert.deepEqual([next.store.view(id).choice, next.store.pending], [1, 1])
    phone.state.network = online
    await next.engine.flush()
    assert.deepEqual(tally(next.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("a question that has been deleted is gone from it, too", async () => {
    const [id] = (await addQuestions(server.sql, 1, "wiped")) as [string]
    const phone = browser()
    await phone.engine.flush()
    phone.engine.answer(id, 1)
    await phone.engine.flush()
    const { answered } = phone.store
    await server.sql`delete from questions where id = ${id}`
    phone.engine.receive(await live(phone.store.meta.cursor))
    const again = await phone.visit()
    for (const { store } of [phone, again]) {
      assert.equal(store.question(id), undefined)
      assert.equal(store.answered, answered - 1)
    }
    // If the same one is put back later, it starts from nothing.
    await addQuestions(server.sql, 1, "wiped")
    await person(server.app).push({ [id]: -1 })
    await again.engine.flush()
    assert.equal(again.store.view(id).disagree, 1)
  })

  test("the owner's address is in it, and follows when it changes", async () => {
    const [id] = (await addQuestions(server.sql, 1, "contact")) as [string]
    const phone = browser(server.another({ contact: "old@example.com" }))
    await phone.engine.flush()
    assert.equal((await phone.visit()).store.contact, "old@example.com")

    const seen: (string | null)[] = []
    phone.store.watch("catalogue", () => seen.push(phone.store.contact))
    for (const contact of ["new@example.com", null]) {
      const next = server.another({ contact })
      phone.state.network = async (path, init) => next.request(path, init)
      await phone.engine.flush()
      assert.equal(seen.at(-1), contact, "the page hears of it")
      // The stream knows nothing about it.
      await person(server.app).push({ [id]: 1 })
      phone.engine.receive(await live(phone.store.meta.cursor))
      assert.equal(phone.store.contact, contact)
      assert.equal((await phone.visit()).store.contact, contact)
    }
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

  test("what you say on another device shows as well, a little later", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "elsewhere")) as [string, string]
    const { store, engine, state, account } = browser()
    state.quietMs = 50
    engine.answer(one, 1)
    await engine.flush()
    const { cursor } = store.meta
    state.requests = 0
    await person(server.app, signIn(server.sql, account)).push({ [one]: -1, [two]: 1 })
    await untilSettled(async () => (await live(cursor)).cursor > cursor, "the stream has gone on")
    engine.receive(await live(cursor))
    assert.equal(state.requests, 0, "not for every answer that anybody gives")
    await until(() => store.isAnswered(two), "it has asked")
    assert.deepEqual(tally(store, one), { choice: -1, agree: 0, pass: 0, disagree: 1 })
    assert.deepEqual(tally(store, two), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    assert.equal(state.requests, 1)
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
    store.adopt({
      epoch: store.meta.epoch,
      votes: [{ ...store.votes.get(id)!, counted: null, dirty: false }],
      stats: [],
    })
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

  test("a duplicate is explained, and its words are kept until you have dealt with it", async () => {
    const { store, engine, state, rejected, visit } = browser(server.app, offline)
    const bodies = ["Was this already asked?", "Did somebody ask this one, too?"]
    const copies = bodies.map((body, i) => ({ ...newQuestion(body), createdAt: Date.now() + i }))
    const originals = copies.map(({ body }) => newQuestion(body.toUpperCase()))
    for (const original of originals) await person(server.app).push([], [original])
    for (const copy of copies) engine.ask(copy)
    engine.answer(copies[0]!.id, 1)
    state.network = online
    await engine.flush()
    assert.deepEqual(rejected, ["duplicate", "duplicate"])
    assert.equal(store.pending, 0)
    for (const { id } of copies) assert.equal(store.question(id), undefined, "it is not on any list")

    const next = await visit()
    const into = originals[0]!.id
    assert.deepEqual(next.store.rejected, { question: copies[0], status: "rejected", problem: "duplicate", into })
    next.engine.dismiss(copies[0]!.id)
    assert.equal(next.store.rejected?.question.body, copies[1]!.body)
    next.engine.dismiss(copies[1]!.id)
    await next.engine.flush()
    assert.equal(next.store.asked.size, 0)
    assert.equal((await visit()).store.asked.size, 0)
    assert.deepEqual(next.rejected, [])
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

  test("in two tabs at once is fine", async () => {
    const one = browser(server.app, offline)
    one.engine.ask(newQuestion("Will this one be sent by both of the tabs?"))
    const two = await one.visit()
    assert.equal(two.store.asked.size, 1)
    one.state.network = online
    await Promise.all([one.engine.flush(), two.engine.flush()])
    assert.deepEqual([...one.rejected, ...two.rejected], [])
    assert.equal(one.store.pending + two.store.pending, 0)
  })

  test("the answer to a question that is still to be sent does not get lost in another tab", async () => {
    const one = browser(server.app, offline)
    const two = await one.visit()
    const question = newQuestion("Does the answer to this one survive?")
    one.engine.ask(question)
    one.engine.answer(question.id, 1)
    await new Promise((done) => setTimeout(done, 20)) // for the other tab to hear, if there were anything to hear
    one.close()
    one.state.network = online
    await two.engine.flush()
    const later = await one.visit()
    await later.engine.flush()
    assert.deepEqual(tally(later.store, question.id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("waiting for approval, then declined", async () => {
    const app = server.another({ reviewQuestions: true })
    const { store, engine, rejected } = browser(app)
    const question = newQuestion("Will this one be turned down instead?")
    engine.ask(question)
    engine.answer(question.id, 1)
    await engine.flush()
    assert.equal(store.answered, 0, "it does not count while nobody else can see it")
    await server.sql`update questions set status = 'hidden' where id = ${question.id}`
    engine.receive(await live(store.meta.cursor)) // the page is open, and the stream does not say whose it was
    await until(() => store.rejected !== undefined, "its author has heard")
    assert.deepEqual(rejected, ["declined"])
    assert.equal(store.question(question.id), undefined)
    assert.equal(store.pending, 0)
  })

  test("waiting for approval, then declined just before the database restarts", async () => {
    const phone = browser(server.another({ reviewQuestions: true }))
    const question = newQuestion("Will anybody ever tell me?")
    phone.engine.ask(question)
    await phone.engine.flush()
    phone.close()
    await server.sql`update questions set status = 'hidden' where id = ${question.id}`
    await newEpoch(server.sql)

    // This visit is over as soon as the first reply is in.
    let requests = 0
    phone.state.network = (path, init, go) => (requests++ === 0 ? go() : offline(path, init, go))
    const short = await phone.visit()
    await short.engine.flush()
    assert.ok(requests > 1)
    short.close()

    phone.state.network = online
    const next = await phone.visit()
    await next.engine.flush()
    assert.deepEqual(next.rejected, ["declined"])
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
      await own.sql`delete from votes`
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

  test("what was confirmed before the database was restored is sent again", async () => {
    const [id] = (await addQuestions(server.sql, 1, "relic")) as [string]
    const ann = browser()
    await ann.engine.flush()
    const other = await ann.visit()
    let step: "answering" | "counted" | "restored" | "replied" = "answering"
    // This tab asks for news, and gets it from the restored database.
    ann.state.network = async (_p, _i, go) => {
      await until(() => step === "restored", "the database is restored")
      return go()
    }
    const news = ann.engine.flush()
    // Meanwhile the old one counts an answer from another tab. The reply is very late.
    ann.state.network = async (_p, _i, go) => {
      const response = await go()
      step = "counted"
      await until(() => step === "replied", "the reply arrives")
      return response
    }
    other.engine.answer(id, 1)
    await until(() => step === "counted" && ann.store.pending === 1, "the answer is counted")
    ann.state.network = offline
    await server.sql.begin(async (tx) => {
      await tx`delete from votes where question_id = ${id}`
      await newEpoch(tx)
    })
    step = "restored"
    await news
    assert.equal(ann.store.pending, 1, "it is to be sent again, but there is no connection")

    step = "replied"
    await until(() => other.store.pending === 0, "the late reply is in")
    other.close()
    await new Promise((done) => setTimeout(done, 20)) // for the first tab to hear of it
    assert.equal(ann.store.pending, 1, "it still is")
    ann.close()
    ann.state.network = online
    const next = await ann.visit()
    assert.equal(next.store.pending, 1, "the saved copy says so as well")
    await next.engine.flush()
    assert.deepEqual(tally(next.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    const [row] = await server.sql`select agree from question_stats where question_id = ${id}`
    assert.equal(row!.agree, 1)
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
    assert.equal(again.store.who, null)
    await again.engine.flush()
    assert.deepEqual(tally(again.store, id), { choice: null, agree: 0, pass: 0, disagree: 0 })
  })

  test("the owner can begin from zero, and no browser puts its old answers back", async () => {
    const own = await startServer({ behindProxy: true })
    try {
      const ids = await addQuestions(own.sql, 3, "trial")
      const friends = [browser(own.app), browser(own.app)]
      for (const { engine } of friends) {
        for (const id of ids) engine.answer(id, 1)
        await engine.flush()
      }
      await own.sql`delete from users`
      await newEpoch(own.sql)
      for (const { engine } of friends) await engine.flush()
      await until(() => friends.every((friend) => friend.forgotten), "both have noticed")
      const [left] = await own.sql`
        select (select count(*) from votes)::int as votes, (select count(*) from users)::int as users,
               (select count(*) from question_stats where agree + pass + disagree > 0 or heat is not null)::int as tallies`
      assert.deepEqual({ ...left }, { votes: 0, users: 0, tallies: 0 })

      const again = await friends[0]!.comeBack()
      await again.engine.flush()
      again.engine.answer(ids[0]!, -1)
      await again.engine.flush()
      assert.deepEqual(tally(again.store, ids[0]!), { choice: -1, agree: 0, pass: 0, disagree: 1 })
      assert.equal(await countMismatches(own.sql), 0)
    } finally {
      await own.close()
    }
  })

  test("if only the reply to that gets lost, the next request finishes the job", async () => {
    const [id] = (await addQuestions(server.sql, 1, "keep")) as [string]
    const ann = browser()
    ann.engine.answer(id, 1)
    await ann.engine.flush()
    ann.state.network = async (_p, _i, go) => {
      await go()
      throw new TypeError("The connection was lost")
    }
    await assert.rejects(ann.engine.forget())
    ann.state.network = online
    await until(() => ann.forgotten, "the page has noticed")
    ann.close()

    const again = await ann.comeBack()
    await again.engine.flush()
    assert.equal(again.store.votes.size, 0)
    again.engine.answer(id, -1)
    await again.engine.flush()
    assert.deepEqual(tally(again.store, id), { choice: -1, agree: 0, pass: 0, disagree: 1 })
  })

  test("what you answer in another tab is not lost on the one that tries in vain to delete everything", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "vain")) as [string, string]
    const ann = browser()
    ann.engine.answer(one, 1)
    await ann.engine.flush()
    const other = await ann.visit()
    let giveUp = () => {}
    ann.state.network = () =>
      new Promise((_, fail) => {
        giveUp = () => fail(new TypeError("Failed to fetch"))
      })
    const deletion = assert.rejects(ann.engine.forget())
    other.engine.answer(two, -1)
    other.close() // before it could send that
    await new Promise((done) => setTimeout(done, 20)) // for the first tab to hear of it
    ann.state.network = online
    giveUp()
    await deletion
    await ann.engine.flush()
    assert.deepEqual(tally(ann.store, one), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    assert.deepEqual(tally(ann.store, two), { choice: -1, agree: 0, pass: 0, disagree: 1 })
  })

  test("a slow reply in another tab does not bring anything back either", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "revenant")) as [string, string]
    const ann = browser()
    ann.engine.answer(one, 1)
    await ann.engine.flush()
    const other = await ann.visit()
    let step: "sending" | "received" | "replied" = "sending"
    ann.state.network = async (_p, _i, go) => {
      const response = await go()
      step = "received"
      await until(() => step === "replied", "the reply arrives")
      return response
    }
    other.engine.answer(two, 1)
    await until(() => step === "received", "the other tab has sent its answer")

    // It works, but nobody gets to know. The next request finds out.
    ann.state.network = async (_p, { method }, go) => {
      const response = await go()
      if (method === "DELETE") throw new TypeError("The connection was lost")
      return response
    }
    await assert.rejects(ann.engine.forget())
    await until(() => ann.forgotten, "the page has noticed")
    ann.close()
    const fresh = await ann.comeBack()
    step = "replied"
    await until(() => other.forgotten, "the other tab has noticed")
    await new Promise((done) => setTimeout(done, 20)) // for the new page to hear of it, if there were anything
    assert.equal(fresh.store.votes.size, 0)
    assert.equal(fresh.forgotten, false)
  })

  test("not even if that tab hears of nothing, and you have signed in again meanwhile", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "deaf")) as [string, string]
    const ann = browser()
    ann.engine.answer(one, 1)
    await ann.engine.flush()
    const other = await ann.visit()
    let step: "sending" | "received" | "replied" = "sending"
    ann.state.network = async (_p, _i, go) => {
      const response = await go()
      step = "received"
      await until(() => step === "replied", "the reply arrives")
      return response
    }
    other.engine.hear = () => {}
    other.engine.answer(two, 1)
    await until(() => step === "received", "the other tab has sent its answer")

    ann.state.network = online
    await ann.engine.forget()
    ann.close()
    const fresh = await ann.comeBack()
    await fresh.engine.flush()
    ann.state.network = offline
    step = "replied"
    await until(() => other.store.pending === 0, "the other tab believes that all is well")
    await new Promise((done) => setTimeout(done, 20)) // for it to save that
    fresh.close()

    ann.state.network = online
    const next = await ann.visit()
    assert.deepEqual([next.store.who, next.store.votes.size], [fresh.store.who, 0])
    assert.ok(next.store.questions.size > 0, "it is the copy of the new one")
  })

  test("what another tab was still sending is gone too, but not what you have answered since", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "undead")) as [string, string]
    const ann = browser()
    ann.engine.answer(one, 1)
    await ann.engine.flush()
    const other = await ann.visit()
    let step: "sending" | "under way" | "arriving" = "sending"
    ann.state.network = async (_p, _i, go) => {
      step = "under way"
      await until(() => step === "arriving", "it arrives")
      return go()
    }
    // This tab hears nothing from the others, only from the server.
    other.engine.hear = () => {}
    other.engine.answer(two, 1)
    await until(() => step === "under way", "the other tab has sent its answer")

    ann.state.network = online
    await ann.engine.forget()
    ann.close()
    const fresh = await ann.comeBack()
    await fresh.engine.flush()
    fresh.engine.answer(one, -1)
    await fresh.engine.flush()
    const cookies = String(ann.cookies)
    step = "arriving"
    await until(() => other.forgotten, "the other tab has noticed")
    await new Promise((done) => setTimeout(done, 20)) // for the new page to hear of it, if it were to
    assert.equal(fresh.forgotten, false)
    other.close()

    // The reply to the old cookies has taken the new ones along, so they have to sign in once more.
    assert.equal(String(ann.cookies), "")
    ann.cookies.add(cookies)
    const next = await ann.visit()
    assert.equal(next.store.who, fresh.store.who)
    assert.equal(next.store.votes.size, 1)
    await next.engine.flush()
    assert.deepEqual(tally(next.store, one), { choice: -1, agree: 0, pass: 0, disagree: 1 })
    assert.deepEqual(tally(next.store, two), { choice: null, agree: 0, pass: 0, disagree: 0 })
  })

  for (const [what, open] of [
    [
      "refuses to store anything",
      () => {
        throw new Error("denied")
      },
    ],
    ["never gets round to storing anything", () => new IDBOpenDBRequest()],
  ] as const) {
    test(`a browser that ${what} still works`, async () => {
      const [id] = (await addQuestions(server.sql, 1, open.toString().includes("denied") ? "refuse" : "hang")) as [
        string,
      ]
      const real = globalThis.indexedDB
      const warn = console.warn
      console.warn = () => {}
      try {
        Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open } })
        const { store, engine } = openBrowser(server.app, online, 0, 50)
        await engine.load()
        await engine.flush()
        engine.answer(id, 1)
        await engine.flush()
        assert.equal(store.pending, 0)
        assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
        const [row] = await server.sql`select agree from question_stats where question_id = ${id}`
        assert.equal(row!.agree, 1)
        await engine.forget()
        assert.equal((await server.sql`select from votes where question_id = ${id}`).length, 0)
      } finally {
        Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: real })
        console.warn = warn
      }
    })
  }
})
