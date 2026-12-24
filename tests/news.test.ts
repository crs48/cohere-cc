import assert from "node:assert/strict"
import { after, afterEach, before, describe, test } from "node:test"
import { pullShared } from "../server/sync.ts"
import type { Choice, Question } from "../shared/protocol.ts"
import type { Verdict } from "../shared/review.ts"
import { welcome } from "../src/lib/asking.ts"
import { closeAll, type Network, offline, online, browser as openBrowser, type Tab, tally } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newQuestion,
  owner,
  person,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

const KEY = "correct horse battery staple"

let server: TestServer
before(async () => {
  server = await startServer({ reviewQuestions: true, reviewKey: KEY, behindProxy: true })
})
afterEach(closeAll)
after(() => server.close())

const settle = (id: string, verdict: Verdict) => owner(server.app, KEY).settle(id, verdict)
const publish = (id: string, body: string, topicId = "topic-a") => settle(id, { action: "publish", body, topicId })
const live = async () => (await addQuestions(server.sql, 1, `other-${++others}`))[0]!
let others = 0

/** Somebody asks something, answers it, and now it waits. */
async function ask(body: string, choice: Choice | null = 1) {
  const page = openBrowser(server.app)
  const question = newQuestion(body)
  page.engine.ask(question)
  if (choice !== null) page.engine.answer(question.id, choice)
  await page.engine.flush()
  assert.equal(page.store.isWaiting(question.id), true)
  return { page, question, id: question.id }
}

/** The page is open, and the stream brings what is new. */
async function hear({ store, engine }: Tab): Promise<void> {
  engine.receive(await pullShared(server.sql, store.meta.cursor))
}

describe("whoever asked a question hears what became of it", () => {
  test("it is live, in the words that everybody sees", async () => {
    const { page, question, id } = await ask("is this one ok like taht??")
    await publish(id, "Is this one fine like that?", "topic-b")
    await hear(page)
    assert.equal(page.accepted.length, 1)
    const [{ mine, now }] = page.accepted as [(typeof page.accepted)[0]]
    assert.deepEqual(mine, question)
    assert.deepEqual([now.id, now.body, now.topicId], [id, "Is this one fine like that?", "topic-b"])
    assert.deepEqual([page.store.question(id), page.store.isWaiting(id), page.store.asked.size], [now, false, 0])
    assert.deepEqual(tally(page.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })

    await page.engine.flush()
    const later = await page.visit()
    await later.engine.flush()
    assert.deepEqual([page.accepted.length, later.accepted.length, page.rejected.length], [1, 0, 0], "once is enough")
  })

  test("also on the next visit, and after the database came back from a backup", async () => {
    for (const restart of [false, true]) {
      const { page, id } = await ask(`Will I hear of it later${restart ? " all the same" : ""}?`)
      page.close()
      await publish(id, `Will they hear of it later${restart ? " all the same" : ""}?`)
      if (restart) await newEpoch(server.sql)
      const next = await page.visit()
      await next.engine.flush()
      assert.deepEqual(
        next.accepted.map(({ mine, now }) => [mine.id, mine.body === now.body]),
        [[id, false]],
      )
      assert.equal(next.store.asked.size, 0)
    }
  })

  test("one that began to wait before the page knew how to tell is no exception", async () => {
    const { page, question, id } = await ask("Was I here before the last version?")
    const { asked } = page.store
    assert.deepEqual(asked.get(id), { question, status: "review", problem: undefined }, "as it has always been saved")
    await newEpoch(server.sql)
    // This reply says that everything is new, and nothing about the question. The next one never comes.
    let requests = 0
    page.state.network = (path, init, go) => (requests++ === 0 ? go() : offline(path, init, go))
    await page.engine.flush()
    assert.deepEqual([asked.get(id)?.status, asked.get(id)?.waited], ["sending", true])
    page.close()
    await publish(id, question.body)
    page.state.network = online
    const next = await page.visit()
    await next.engine.flush()
    assert.deepEqual(
      next.accepted.map(({ now }) => now.id),
      [id],
    )
  })

  test("whoever sees it live at once has nothing to hear", async () => {
    const page = openBrowser(server.another({ reviewQuestions: false }))
    const question = newQuestion("Is there anything to tell about this one?")
    page.engine.ask(question)
    assert.equal(page.store.isWaiting(question.id), true, "until the server has said that nobody reads them first")
    await page.engine.flush()
    assert.deepEqual([page.store.review, page.accepted, page.store.asked.size], [false, [], 0])
    page.engine.ask(newQuestion("And what about the one after that?"))
    assert.equal(page.store.isWaiting([...page.store.asked.keys()][0]!), false)
  })
})

describe("when it is joined with another question", () => {
  test("they hear which one, and their answer has moved there", async () => {
    const into = await live()
    await person(server.app).push({ [into]: 1 })
    const { page, question, id } = await ask("Is mine not the same as that one?", -1)
    await settle(id, { action: "merge", into })
    await hear(page)
    await until(() => page.accepted.length > 0, "they have heard")
    const { store } = page
    assert.deepEqual(page.accepted, [{ mine: question, now: store.questions.get(into) }])
    assert.deepEqual([page.rejected, store.asked.size, store.pending], [[], 0, 0])
    assert.deepEqual([store.question(id), store.votes.has(id)], [undefined, false])
    assert.deepEqual(tally(store, into), { choice: -1, agree: 1, pass: 0, disagree: 1 })

    const later = await page.visit()
    assert.deepEqual([later.store.votes.has(id), later.store.asked.size], [false, 0], "and it is saved like that")
    await later.engine.flush()
    assert.deepEqual(tally(later.store, into), { choice: -1, agree: 1, pass: 0, disagree: 1 })
    assert.deepEqual([later.accepted, later.rejected], [[], []])
  })

  test("a change of mind that is still on its way arrives at the other one", async () => {
    const into = await live()
    const { page, id } = await ask("What if I change my mind while you join it?", 1)
    const { store, engine } = page
    engine.answer(id, -1)
    await settle(id, { action: "merge", into })
    await engine.flush()
    assert.deepEqual(tally(store, into), { choice: -1, agree: 0, pass: 0, disagree: 1 })
    assert.deepEqual([store.pending, store.votes.has(id), page.accepted.length], [0, false, 1])
    const other = openBrowser(server.app)
    await other.engine.flush()
    assert.deepEqual(tally(other.store, into), { choice: null, agree: 0, pass: 0, disagree: 1 })
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("so does taking it back", async () => {
    const into = await live()
    const { page, id } = await ask("What if I take it back while you join it?", 1)
    page.engine.takeBack(id)
    await settle(id, { action: "merge", into })
    const seen: number[] = []
    page.store.watch(into, () => seen.push(page.store.view(into).total))
    await page.engine.flush()
    assert.ok(seen.length > 0)
    for (const total of seen) assert.equal(total, 0, "the one that has moved there is not theirs any more")
    assert.deepEqual(tally(page.store, into), { choice: null, agree: 0, pass: 0, disagree: 0 })
    assert.deepEqual([page.store.pending, page.store.votes.has(id)], [0, false])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("and one that they have taken back over there does not stand in its way", async () => {
    const into = await live()
    const { page, id } = await ask("Does something that I took back count for more?", 1)
    const { store, engine } = page
    engine.answer(into, 1)
    await engine.flush()
    engine.takeBack(into)
    await until(() => Date.now() > store.votes.get(into)!.at, "it is later")
    engine.answer(id, -1)
    await settle(id, { action: "merge", into })
    await engine.flush()
    assert.deepEqual(tally(store, into), { choice: -1, agree: 0, pass: 0, disagree: 1 })
    assert.deepEqual([store.pending, store.votes.has(id)], [0, false])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("so does the first answer to it, when nobody had one to move", async () => {
    const into = await live()
    const { page, id } = await ask("What if I had not answered it myself yet?", null)
    page.engine.answer(id, 0)
    await settle(id, { action: "merge", into })
    await page.engine.flush()
    assert.deepEqual(tally(page.store, into), { choice: 0, agree: 0, pass: 1, disagree: 0 })
    assert.equal(page.store.pending, 0)
    const other = openBrowser(server.app)
    await other.engine.flush()
    assert.deepEqual(tally(other.store, into), { choice: null, agree: 0, pass: 1, disagree: 0 })
  })

  test("what they have said about the other one stays, whether or not it has been sent", async () => {
    for (const sent of [true, false]) {
      const into = await live()
      const { page, id } = await ask(
        `Which of my two answers counts, when ${sent ? "both are" : "one is not"} sent?`,
        1,
      )
      const { store, engine } = page
      if (!sent) page.state.network = offline
      engine.answer(into, -1)
      await engine.flush()
      page.state.network = online
      if (sent) engine.answer(id, 0)
      await settle(id, { action: "merge", into })
      await engine.flush()
      assert.deepEqual(tally(store, into), { choice: -1, agree: 0, pass: 0, disagree: 1 }, String(sent))
      const [row] = await server.sql`select agree, pass, disagree from question_stats where question_id = ${into}`
      assert.deepEqual({ ...row }, { agree: 0, pass: 0, disagree: 1 })
      assert.equal(store.pending, 0)
    }
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("they hear it after the database came back from a backup, too", async () => {
    const into = await live()
    const { page, id } = await ask("Does a restart make you forget to tell me?", 1)
    page.close()
    await settle(id, { action: "merge", into })
    await newEpoch(server.sql)
    const next = await page.visit()
    await next.engine.flush()
    assert.deepEqual(
      next.accepted.map(({ mine, now }) => [mine.id, now.id]),
      [[id, into]],
    )
    assert.deepEqual([next.store.asked.size, next.store.votes.has(id), next.store.pending], [0, false, 0])
    assert.deepEqual(tally(next.store, into), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("the words of a question that was joined lead whoever asks them next to the other one", async () => {
    const into = await live()
    const { id } = await ask("Do these words lead to the other one?")
    await settle(id, { action: "merge", into })
    const page = openBrowser(server.app)
    const copy = newQuestion("Do these WORDS lead to the other one?")
    page.engine.ask(copy)
    await page.engine.flush()
    assert.deepEqual(
      [page.rejected, page.accepted],
      [["duplicate"], []],
      "they have not waited, so they can still edit it",
    )
    assert.deepEqual(page.store.rejected, { question: copy, status: "rejected", problem: "duplicate", into })
  })

  test("in two tabs, both know it, and one answer is counted", async () => {
    const into = await live()
    const { page, id } = await ask("Do both of my tabs get to hear of it?", 1)
    const two = await page.visit()
    await two.engine.flush()
    page.engine.answer(id, -1)
    await until(() => two.store.view(id).choice === -1, "the other tab has heard")
    await settle(id, { action: "merge", into })
    await Promise.all([hear(page), hear(two)])
    for (const tab of [page, two]) {
      await until(() => tab.accepted.length > 0, "they have heard")
      await tab.engine.flush()
      assert.deepEqual(tally(tab.store, into), { choice: -1, agree: 0, pass: 0, disagree: 1 })
      assert.equal(tab.store.votes.has(id), false)
    }
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("the reply can get lost as often as it likes", async () => {
    const into = await live()
    const { page, id } = await ask("What if nobody hears the reply to this?", 1)
    await settle(id, { action: "merge", into })
    let lost = 0
    const lose: Network = async (path, init, go) => {
      await go()
      lost++
      return offline(path, init, go)
    }
    page.state.network = lose
    page.engine.answer(id, 0)
    await page.engine.flush()
    await until(() => lost > 2, "it has tried a few times")
    page.state.network = online
    await until(() => page.accepted.length > 0, "they have heard")
    await page.engine.flush()
    assert.deepEqual(tally(page.store, into), { choice: 0, agree: 0, pass: 1, disagree: 0 })
    assert.equal(page.store.pending, 0)
  })
})

describe("when it is declined", () => {
  test("they hear it once, and keep their words until they have dealt with it", async () => {
    const { page, question, id } = await ask("Is this one no good at all?")
    await settle(id, { action: "decline" })
    await hear(page)
    await until(() => page.rejected.length > 0, "they have heard")
    assert.deepEqual([page.rejected, page.accepted], [["declined"], []])
    const later = await page.visit()
    await later.engine.flush()
    for (const { store } of [page, later])
      assert.deepEqual(store.rejected, { question, status: "rejected", problem: "declined" })
    assert.deepEqual(later.rejected, [])
  })
})

test("the words for all of this", () => {
  const mine = (id: string, body = "Is it?"): Question => ({ id, topicId: "topic-a", body, createdAt: 1 })
  const same = { mine: mine("u_1"), now: mine("u_1") }
  const reworded = { mine: mine("u_1"), now: mine("u_1", "Is it really?") }
  const joined = { mine: mine("u_1"), now: mine("q-1", "Is it so?") }
  assert.equal(welcome([same], true), "Your question is live now.")
  assert.equal(welcome([reworded], true), "Your question is live now. We changed the words a little.")
  assert.equal(welcome([joined], false), "We had a question like yours already, so we joined the two.")
  assert.match(welcome([joined], true), /joined the two\. Your answer counts there\.$/)
  assert.equal(welcome([same, reworded], true), "2 of your questions are live now.")
  assert.match(
    welcome([same, joined, joined], true),
    /^3 of your .*, 2 of them joined with one that was already here\.$/,
  )
})
