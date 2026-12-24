import assert from "node:assert/strict"
import { after, afterEach, before, test } from "node:test"
import type { SyncResponse } from "../shared/protocol.ts"
import { browser, closeAll, offline, online, tally } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newQuestion,
  owner,
  person,
  signIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

const KEY = "correct horse battery staple"

let server: TestServer
before(async () => {
  server = await startServer({ reviewKey: KEY })
})
after(() => server.close())
afterEach(async () => {
  closeAll()
  assert.equal(await countMismatches(server.sql), 0, "tallies equal a fresh count")
})

const statsOf = ({ stats }: SyncResponse, id: string) => stats.find((row) => row[0] === id)?.slice(1, 4)
const voteOn = ({ votes }: SyncResponse, id: string) => votes.find((row) => row[0] === id)
/** The trending score. Zero is what a single answer is worth today, and null is nothing at all. */
const scoreOf = async (id: string) => {
  const [row] = await server.sql<{ score: number | null }[]>`
    select heat - today() as score from question_stats where question_id = ${id}`
  return row!.score
}
const about = (score: number | null, wanted: number) =>
  assert.ok(score !== null && Math.abs(score - wanted) < 0.01, `${score}, not ${wanted}`)

test("an answer that is taken back counts nowhere, and the row stays", async () => {
  const [id] = (await addQuestions(server.sql, 1, "back")) as [string]
  const [ann, bob] = [person(server.app), person(server.app)]
  await ann.push({ [id]: 1 })
  await bob.push({ [id]: -1 })
  about(await scoreOf(id), 1)

  const reply = await ann.push([[id, null, Date.now() + 1]])
  assert.deepEqual(statsOf(reply, id), [0, 0, 1])
  assert.equal(voteOn(reply, id)?.[1], null)
  about(await scoreOf(id), 0)

  const last = await bob.push([[id, null, Date.now() + 1]])
  assert.deepEqual(statsOf(last, id), [0, 0, 0])
  assert.equal(await scoreOf(id), null, "nobody has answered, so it is not trending")
  const rows = await server.sql`select choice from votes where question_id = ${id}`
  assert.deepEqual([...rows], [{ choice: null }, { choice: null }])
})

test("the newest word wins, whichever arrives first", async () => {
  const [first, second, third] = (await addQuestions(server.sql, 3, "order")) as [string, string, string]
  const ann = person(server.app)
  const now = Date.now()
  // The answer comes late, after she has taken it back.
  await ann.push([[first, null, now]])
  assert.equal(voteOn(await ann.push([[first, 1, now - 1]]), first)?.[1], null)
  // She has answered again since she took it back.
  await ann.push([[second, 1, now]])
  assert.equal(voteOn(await ann.push([[second, null, now - 1]]), second)?.[1], 1)
  // All of it at once.
  const reply = await ann.push([
    [third, 1, now],
    [third, null, now + 2],
    [third, -1, now + 1],
  ])
  assert.equal(voteOn(reply, third)?.[1], null)
  const seen = await person(server.app, null).sync()
  assert.deepEqual(statsOf(seen, first), [0, 0, 0])
  assert.deepEqual(statsOf(seen, second), [1, 0, 0])
  assert.deepEqual(statsOf(seen, third), [0, 0, 0])
})

test("sending it twice takes nothing away twice, and deleting everything afterwards neither", async () => {
  const [id] = (await addQuestions(server.sql, 1, "twice")) as [string]
  const [ann, bob] = [person(server.app), person(server.app)]
  await bob.push({ [id]: 1 })
  await ann.push({ [id]: 1 })
  const at = Date.now() + 1
  for (let i = 0; i < 3; i++) await ann.push([[id, null, at]])
  assert.deepEqual(statsOf(await bob.push({ [id]: 1 }), id), [1, 0, 0])
  await ann.forget()
  assert.deepEqual(statsOf(await person(server.app, null).sync(), id), [1, 0, 0])
  about(await scoreOf(id), 0)
})

test("answering and taking back, over and over, leads no question to the top", async () => {
  const [id] = (await addQuestions(server.sql, 1, "loop")) as [string]
  const [ann, bob] = [person(server.app), person(server.app)]
  await bob.push({ [id]: 0 })
  let at = Date.now()
  for (let i = 0; i < 20; i++) {
    await ann.push([[id, 1, ++at]])
    await ann.push([[id, null, ++at]])
  }
  about(await scoreOf(id), 0)
  const reply = await ann.push([[id, -1, ++at]])
  assert.deepEqual(statsOf(reply, id), [0, 1, 1], "and answering again is as good as the first time")
  about(await scoreOf(id), 1)
})

test("other devices hear of it, also after a restart of the database", async () => {
  const [id] = (await addQuestions(server.sql, 1, "device")) as [string]
  const phone = person(server.app)
  const laptop = person(server.app, signIn(server.sql, phone.account!))
  await phone.push({ [id]: 1 })
  assert.equal(voteOn(await laptop.sync(), id)?.[1], 1)
  await phone.push([[id, null, Date.now() + 1]])
  const news = await laptop.sync()
  assert.equal(news.reset, false)
  assert.equal(voteOn(news, id)?.[1], null)
  await newEpoch(server.sql)
  const all = await laptop.sync()
  assert.equal(all.reset, true)
  assert.equal(voteOn(all, id)?.[1], null, "or it would send its old answer once more")
})

test("it shows at once, also without a connection, and goes out later", async () => {
  const [id] = (await addQuestions(server.sql, 1, "tunnel")) as [string]
  await person(server.app).push({ [id]: -1 })
  const phone = browser(server.app)
  phone.engine.answer(id, 1)
  await phone.engine.flush()
  phone.state.network = offline
  const seen: unknown[] = []
  phone.store.watch(id, () => seen.push(tally(phone.store, id)))
  assert.equal(phone.engine.takeBack(id), true)
  const without = { choice: null, agree: 0, pass: 0, disagree: 1 }
  assert.deepEqual(tally(phone.store, id), without)
  assert.deepEqual([phone.store.isAnswered(id), phone.store.answered, phone.store.pending], [false, 0, 1])
  phone.close()

  const later = await phone.visit()
  later.store.watch(id, () => seen.push(tally(later.store, id)))
  await later.engine.flush()
  assert.deepEqual([tally(later.store, id), later.store.pending], [without, 1])
  phone.state.network = online
  await later.engine.flush()
  assert.deepEqual([tally(later.store, id), later.store.pending], [without, 0])
  assert.deepEqual(voteOn(await person(server.app, signIn(server.sql, phone.account)).sync(), id)?.[1], null)
  for (const step of seen) assert.deepEqual(step, without, "nothing changes on screen when the server confirms")

  // There is nothing to take back any more, and nothing to say about a question that was never answered.
  const [other] = (await addQuestions(server.sql, 1, "never")) as [string]
  for (const each of [id, other]) assert.equal(later.engine.takeBack(each), true)
  assert.deepEqual([later.store.pending, later.store.votes.has(other)], [0, false])

  later.engine.answer(id, -1)
  assert.deepEqual(tally(later.store, id), { choice: -1, agree: 0, pass: 0, disagree: 2 })
  await later.engine.flush()
  assert.deepEqual(tally(later.store, id), { choice: -1, agree: 0, pass: 0, disagree: 2 })
  assert.deepEqual([later.store.isAnswered(id), later.store.answered], [true, 1])
})

test("changing your mind about it while it is on its way", async () => {
  const [one, two] = (await addQuestions(server.sql, 2, "way")) as [string, string]
  const { store, engine, state } = browser(server.app)
  engine.answer(two, 1)
  await engine.flush()
  let changed = false
  state.network = async (path, _init, go) => {
    const response = await go()
    if (path === "/api/push" && !changed) {
      changed = true
      engine.takeBack(one)
      engine.answer(two, -1)
    }
    return response
  }
  engine.answer(one, 1)
  engine.takeBack(two)
  await engine.flush()
  await until(() => store.pending === 0, "all of it has arrived")
  assert.deepEqual(tally(store, one), { choice: null, agree: 0, pass: 0, disagree: 0 })
  assert.deepEqual(tally(store, two), { choice: -1, agree: 0, pass: 0, disagree: 1 })
})

test("the other tabs hear of it, and a late one cannot bring it back", async () => {
  const [id] = (await addQuestions(server.sql, 1, "tabs")) as [string]
  const one = browser(server.app)
  one.engine.answer(id, 1)
  await one.engine.flush()
  const two = await one.visit()
  await two.engine.flush()
  one.engine.takeBack(id)
  await until(() => !two.store.isAnswered(id), "the other tab has heard")
  await one.engine.flush()
  await until(() => two.store.pending === 0, "the other tab knows it has been sent")
  assert.deepEqual(tally(two.store, id), { choice: null, agree: 0, pass: 0, disagree: 0 })

  // This one hears nothing from the others, and when the reply to its answer comes, that has been taken back.
  const deaf = await one.visit()
  deaf.engine.hear = () => {}
  let step: "sending" | "received" | "replied" = "sending"
  one.state.network = async (_path, _init, go) => {
    const response = await go()
    step = "received"
    await until(() => step === "replied", "the reply arrives")
    return response
  }
  deaf.engine.answer(id, 1)
  await until(() => step === "received" && one.store.isAnswered(id), "the first tab knows of the new answer")
  one.state.network = online
  one.engine.takeBack(id)
  await one.engine.flush()
  step = "replied"
  await until(() => deaf.store.pending === 0, "the late one believes that all is well")
  await new Promise((done) => setTimeout(done, 20)) // for it to save that, and to tell the others
  const next = await one.visit()
  for (const { store } of [one, next]) assert.deepEqual([store.isAnswered(id), store.pending], [false, 0])
})

test("a browser that still shows the answer lets go of it, unless it has a newer one", async () => {
  const [id, other] = (await addQuestions(server.sql, 2, "shown")) as [string, string]
  const laptop = browser(server.app)
  laptop.engine.answer(id, 1)
  laptop.engine.answer(other, 1)
  await laptop.engine.flush()
  const phone = person(server.app, signIn(server.sql, laptop.account))

  laptop.state.network = offline
  const at = Date.now() + 1
  await phone.push([
    [id, null, at],
    [other, null, at],
  ])
  // On the laptop she changes her mind later than that, without a connection.
  await until(() => Date.now() > at, "it is later")
  laptop.engine.answer(other, -1)
  laptop.state.network = online
  await laptop.engine.flush()
  assert.deepEqual(tally(laptop.store, id), { choice: null, agree: 0, pass: 0, disagree: 0 })
  assert.deepEqual(tally(laptop.store, other), { choice: -1, agree: 0, pass: 0, disagree: 1 })

  await newEpoch(server.sql)
  await laptop.engine.flush()
  const later = await laptop.visit()
  await later.engine.flush()
  for (const { store } of [laptop, later]) {
    assert.deepEqual(tally(store, id), { choice: null, agree: 0, pass: 0, disagree: 0 })
    assert.deepEqual(tally(store, other), { choice: -1, agree: 0, pass: 0, disagree: 1 })
  }
})

test("it is taken back once more if the database was restored from before that", async () => {
  const [id, other] = (await addQuestions(server.sql, 2, "backup")) as [string, string]
  const phone = browser(server.app)
  for (const each of [id, other]) phone.engine.answer(each, 1)
  await phone.engine.flush()
  const [old] = await server.sql`
    select user_id, question_id, choice, answered_at from votes where question_id = ${id}`
  for (const each of [id, other]) phone.engine.takeBack(each)
  await phone.engine.flush()
  phone.close()

  // One of them is as it was then, and of the other one there is no trace.
  await server.sql`delete from votes where question_id in ${server.sql([id, other])}`
  await server.sql`insert into votes ${server.sql(old!)}`
  await newEpoch(server.sql)
  const later = await phone.visit()
  await later.engine.flush()
  assert.equal(later.store.pending, 0)
  for (const each of [id, other]) {
    assert.deepEqual(tally(later.store, each), { choice: null, agree: 0, pass: 0, disagree: 0 })
    const all = await person(server.app, signIn(server.sql, phone.account)).sync()
    assert.equal(voteOn(all, each)?.[1], null)
  }
})

test("joining a question with another brings no answer back that was taken back", async () => {
  const app = server.another({ reviewQuestions: true })
  const ids = (await addQuestions(server.sql, 4, "joined")) as [string, string, string, string]
  /** What she says on hers and on the public one, and when. Then the two become one. */
  const join = async (into: string, hers: [1 | -1 | null, number], theirs?: [1 | -1 | null, number]) => {
    const ann = person(app)
    const question = newQuestion(`Is this the same as ${into}?`)
    const now = Date.now()
    await ann.push([[question.id, hers[0], now + hers[1]]], [question])
    if (theirs) await ann.push([[into, theirs[0], now + theirs[1]]])
    await owner(app, KEY).settle(question.id, { action: "merge", into })
    return statsOf(await person(app, null).sync(), into)
  }
  assert.deepEqual(await join(ids[0], [null, 0]), [0, 0, 0])
  assert.deepEqual(await join(ids[1], [1, 0], [-1, 1]), [0, 0, 1], "she has answered the other one herself")
  assert.deepEqual(await join(ids[2], [1, 0], [null, 1]), [0, 0, 0], "and here she took that back in the end")
  assert.deepEqual(await join(ids[3], [1, 1], [null, 0]), [1, 0, 0], "but here she has answered hers since")
  about(await scoreOf(ids[3]), 0)
})
