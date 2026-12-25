import assert from "node:assert/strict"
import { after, afterEach, before, describe, test } from "node:test"
import { readProfile } from "../server/profiles.ts"
import type { Care, Choice, SyncResponse } from "../shared/protocol.ts"
import type { Vote } from "../src/sync/store.ts"
import { browser, closeAll, type Network, offline, online, type Tab, tally } from "./browser.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newQuestion,
  owner,
  person,
  said,
  signIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

/** What goes along with an answer: how much somebody cares, and that they want to come back to the question. */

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

const addQuestion = async (name: string) => (await addQuestions(server.sql, 1, name))[0]!
const marksOn = ({ votes }: SyncResponse, id: string) => votes.find((row) => row[0] === id)?.slice(3)
/** What everybody gets to know: the tallies, and how many percent of those who agree care a lot, and of those who disagree. */
const known = ({ stats }: Pick<SyncResponse, "stats">, id: string) => {
  const row = stats.find((row) => row[0] === id)
  return row && [...row.slice(1, 4), ...row.slice(6)]
}
const everybodySees = async (id: string) => known(await person(server.app, null).sync(), id)
/** So many people who all say the same. */
const crowd = (count: number, id: string, choice: Choice, care: Care = 0) =>
  Promise.all(Array.from({ length: count }, () => person(server.app).push([said(id, choice, Date.now(), care)])))

describe("on the server", () => {
  test("both go along with an answer, to every device of whoever gave it, and to nobody else", async () => {
    const id = await addQuestion("along")
    const phone = person(server.app)
    const laptop = person(server.app, signIn(server.sql, phone.account!))
    const bob = person(server.app)
    assert.deepEqual(marksOn(await phone.push([said(id, 1, 1_000, 1, true)]), id), [1, true])
    assert.deepEqual(marksOn(await laptop.sync(), id), [1, true])

    await phone.push([said(id, 1, 2_000, -1, false)])
    assert.deepEqual(marksOn(await laptop.sync(), id), [-1, false], "changed on one device, and there on the other")
    await newEpoch(server.sql)
    assert.deepEqual(marksOn(await laptop.sync(), id), [-1, false], "also after a restart of the database")

    const { me, votes } = await bob.sync()
    assert.deepEqual(votes, [])
    const profile = await readProfile(server.sql, me!, phone.account!.did)
    assert.deepEqual(profile?.answers, [[id, 1]], "whoever looks at their page sees what they said, and no more")
  })

  test("whichever word is newer wins for all of it, whatever comes first", async () => {
    const id = await addQuestion("newest")
    const ann = person(server.app)
    assert.deepEqual(marksOn(await ann.push([said(id, 1, 5_000, 1, true)]), id), [1, true])
    assert.deepEqual(marksOn(await ann.push([said(id, -1, 4_000)]), id), [1, true], "an older one that comes late")
    const all = [said(id, 0, 7_000, 0, true), said(id, 1, 9_000, -1), said(id, 1, 8_000, 1)]
    assert.deepEqual(marksOn(await ann.push(all), id), [-1, false], "all of them at once")
    for (let i = 0; i < 3; i++) await ann.push([said(id, 1, 10_000, 1)])
    const [row] = await server.sql`select agree, agree_care from question_stats where question_id = ${id}`
    assert.deepEqual({ ...row }, { agree: 1, agree_care: 1 }, "however often it is sent")
  })

  test("whoever takes an answer back, or deletes everything, takes both along", async () => {
    const id = await addQuestion("both")
    const ann = person(server.app)
    await ann.push([said(id, 1, 1_000, 1, true)])
    // No browser says it like this, but whatever one says, there is nothing left that they could go along with.
    assert.deepEqual(marksOn(await ann.push([said(id, null, 2_000, 1, true)]), id), [0, false])
    await ann.push([said(id, -1, 3_000, 1, true)])
    await ann.forget()
    const [row] = await server.sql`select agree_care, disagree_care from question_stats where question_id = ${id}`
    assert.deepEqual({ ...row }, { agree_care: 0, disagree_care: 0 })
    assert.equal((await server.sql`select from votes where question_id = ${id}`).length, 0)
  })

  test("in other words it is another question, and whoever asked it has said nothing about that yet", async () => {
    const ann = person(server.app)
    const question = newQuestion("would you care about this in other words")
    const review = owner(server.another({ reviewQuestions: true }), KEY)
    const waiting = person(server.another({ reviewQuestions: true }), ann.account)
    await waiting.push([said(question.id, 1, Date.now(), 1, true)], [question])
    await review.settle(question.id, { action: "publish", body: "Would anybody care?", topicId: "topic-a" })
    const row = (await waiting.sync()).votes.find(([id]) => id === question.id)
    assert.deepEqual([row?.[1], ...row!.slice(3)], [null, 0, false])
  })

  test("everybody gets to know how many care a lot once there are ten of them, and only roughly", async () => {
    const id = await addQuestion("share")
    await crowd(4, id, 1, 1)
    await crowd(3, id, 1)
    await crowd(2, id, 1, -1)
    assert.deepEqual(await everybodySees(id), [9, 0, 0, null, null], "that would say too much about some of them")
    await crowd(1, id, 1)
    assert.deepEqual(await everybodySees(id), [10, 0, 0, 40, null])
    await crowd(1, id, 1, 1)
    assert.deepEqual(await everybodySees(id), [11, 0, 0, 50, null], "that is 45%")
    // Whoever passes may have said before that they care, but not about what.
    await crowd(12, id, 0, 1)
    assert.deepEqual(await everybodySees(id), [11, 12, 0, 50, null])
    await crowd(10, id, -1)
    assert.deepEqual(await everybodySees(id), [11, 12, 10, 50, 0], "each side for itself")
  })

  test("nobody else ever hears that somebody wants to come back, or cares more than a moment ago", async () => {
    const id = await addQuestion("quiet")
    const ann = person(server.app)
    await crowd(20, id, 1)
    await ann.push([said(id, 1, 1_000)])
    // Whatever is stamped again goes out to everybody.
    const stamps = async () => ({
      ...(await server.sql`select rev, changed_xid::text from question_stats where question_id = ${id}`)[0],
    })
    const before = await stamps()
    await ann.push([said(id, 1, 2_000, 0, true)])
    await ann.push([said(id, 1, 3_000, -1, true)])
    // One of twenty-one is less than five percent, so it is still none of them as far as anybody can tell.
    await ann.push([said(id, 1, 4_000, 1, true)])
    assert.deepEqual(await stamps(), before)
    await crowd(1, id, 1, 1)
    assert.deepEqual(await everybodySees(id), [22, 0, 0, 10, null], "but it has been counted all along")
  })

  test("what makes no sense is left out, and nothing else with it", async () => {
    const [good, bad] = (await addQuestions(server.sql, 2, "sense")) as [string, string]
    for (const [care, revisit] of [[2, false], [0.5, false], ["1", false], [null, false], [1, 1], [1, null], []]) {
      const ann = person(server.app)
      const votes = [
        [bad, 1, 1_000, care, revisit],
        [good, 1, 1_000, 1, true],
      ]
      const response = await ann.raw({ epoch: null, since: 0, votesSince: 0, votes, questions: [] })
      const reply = (await response.json()) as SyncResponse
      assert.deepEqual([marksOn(reply, bad), marksOn(reply, good)], [undefined, [1, true]])
    }
  })
})

describe("in the browser", () => {
  const marks = ({ store }: Tab, id: string) => {
    const { care, revisit } = store.view(id)
    return [care, revisit]
  }
  /** What the server has of whoever came last. */
  const rowOf = async (id: string) => {
    const [row] = await server.sql`
      select choice, care, revisit from votes where question_id = ${id} order by user_id desc limit 1`
    return row && Object.values(row)
  }

  test("they show at once, change none of the numbers, and are the same once the server has them", async () => {
    const id = await addQuestion("at-once")
    await crowd(1, id, -1)
    const phone = browser(server.app)
    await phone.engine.flush()
    phone.engine.answer(id, 1)
    const mine = tally(phone.store, id)
    const seen: unknown[] = []
    phone.store.watch(id, () => seen.push([...marks(phone, id), tally(phone.store, id)]))
    assert.equal(phone.engine.mark(id, { care: 1 }), true)
    assert.equal(phone.engine.mark(id, { revisit: true }), true)
    assert.deepEqual(seen, [
      [1, false, mine],
      [1, true, mine],
    ])
    await phone.engine.flush()
    assert.deepEqual([phone.store.pending, await rowOf(id)], [0, [1, 1, true]])
    phone.engine.mark(id, { care: 1, revisit: true })
    assert.equal(phone.store.pending, 0, "it says that already")
    for (const step of seen.slice(2)) assert.deepEqual(step, [1, true, mine])
  })

  test("they stay when somebody changes their mind, and go with an answer that is taken back", async () => {
    const id = await addQuestion("mind")
    const phone = browser(server.app)
    phone.engine.mark(id, { care: 1, revisit: true })
    assert.deepEqual(
      [marks(phone, id), phone.store.pending],
      [[0, false], 0],
      "there is nothing yet that it could go with",
    )
    phone.engine.answer(id, 1)
    phone.engine.mark(id, { care: 1, revisit: true })
    phone.engine.answer(id, 0)
    phone.engine.answer(id, -1)
    assert.deepEqual(marks(phone, id), [1, true])
    await phone.engine.flush()
    assert.deepEqual(await rowOf(id), [-1, 1, true])
    phone.engine.takeBack(id)
    phone.engine.answer(id, 1)
    assert.deepEqual(marks(phone, id), [0, false], "it is as if they had never answered it")
    await phone.engine.flush()
    assert.deepEqual(await rowOf(id), [1, 0, false])
  })

  test("without a connection they are kept, survive a restart, and go out later", async () => {
    const id = await addQuestion("tunnel")
    const phone = browser(server.app)
    await phone.engine.flush()
    phone.state.network = offline
    phone.engine.answer(id, 1)
    phone.engine.mark(id, { care: -1 })
    phone.engine.mark(id, { revisit: true })
    await phone.engine.flush()
    phone.close()
    const later = await phone.visit()
    assert.deepEqual([marks(later, id), later.store.pending], [[-1, true], 1])
    phone.state.network = online
    await later.engine.flush()
    assert.deepEqual([later.store.pending, await rowOf(id)], [0, [1, -1, true]])
  })

  test("other tabs see them at once, and other devices with whatever they ask for next", async () => {
    const id = await addQuestion("tabs")
    const phone = browser(server.app)
    phone.engine.answer(id, 1)
    await phone.engine.flush()
    const [tab, laptop] = [await phone.visit(), browser(server.app)]
    laptop.close()
    laptop.use(signIn(server.sql, phone.account))
    const other = await laptop.visit()
    phone.engine.mark(id, { care: 1, revisit: true })
    await until(() => tab.store.view(id).revisit, "the other tab has heard of it")
    assert.deepEqual(marks(tab, id), [1, true])
    await phone.engine.flush()
    await other.engine.flush()
    assert.deepEqual(marks(other, id), [1, true])
    // The last word wins, on whichever device that was.
    other.engine.mark(id, { revisit: false })
    await other.engine.flush()
    await phone.engine.flush()
    assert.deepEqual(
      [marks(phone, id), await rowOf(id)],
      [
        [1, false],
        [1, 1, false],
      ],
    )
  })

  test("one that is changed while the last one is on its way is not lost", async () => {
    const id = await addQuestion("way")
    const phone = browser(server.app)
    await phone.engine.flush()
    let once = true
    const network: Network = async (path, _init, go) => {
      const response = await go()
      if (path === "/api/push" && once) {
        once = false
        phone.engine.mark(id, { care: 1 })
      }
      return response
    }
    phone.state.network = network
    phone.engine.answer(id, 1)
    await phone.engine.flush()
    await until(() => phone.store.pending === 0, "both are in")
    assert.deepEqual(
      [marks(phone, id), await rowOf(id)],
      [
        [1, false],
        [1, 1, false],
      ],
    )
  })

  test("after the database has gone back to an earlier copy, they are sent once more", async () => {
    const id = await addQuestion("restored")
    const phone = browser(server.app)
    phone.engine.answer(id, 1)
    await phone.engine.flush()
    phone.engine.mark(id, { care: 1, revisit: true })
    await phone.engine.flush()
    await server.sql`
      update votes set care = 0, revisit = false, answered_at = answered_at - interval '1 minute' where question_id = ${id}`
    await newEpoch(server.sql)
    await phone.engine.flush()
    assert.deepEqual([phone.store.pending, marks(phone, id), await rowOf(id)], [0, [1, true], [1, 1, true]])
  })

  test("deleting everything deletes them here as well", async () => {
    const id = await addQuestion("gone")
    const phone = browser(server.app)
    phone.engine.answer(id, 1)
    phone.engine.mark(id, { care: 1, revisit: true })
    await phone.engine.flush()
    await phone.engine.forget()
    assert.deepEqual((await phone.saved(phone.store.who))?.votes, [])
    assert.deepEqual(marks(await phone.comeBack(), id), [0, false])
  })

  test("an answer that was saved, or comes from a tab, from before there was such a thing has neither", async () => {
    const [saved, heard] = (await addQuestions(server.sql, 2, "older")) as [string, string]
    const phone = browser(server.app)
    phone.engine.answer(saved, 1)
    await phone.engine.flush()
    const [vote] = (await phone.saved(phone.store.who))!.votes
    assert.deepEqual(
      Object.keys(vote!).sort(),
      ["at", "choice", "counted", "dirty", "questionId"],
      "just as it was then",
    )
    const theirs: Vote = { questionId: heard, choice: 0, at: Date.now(), counted: null, dirty: true }
    phone.engine.hear({ who: phone.store.who, epoch: phone.store.meta.epoch, votes: [theirs], stats: [] })
    assert.deepEqual(
      [marks(phone, saved), marks(phone, heard)],
      [
        [0, false],
        [0, false],
      ],
    )
    await phone.engine.flush()
    assert.deepEqual(await rowOf(heard), [0, 0, false])
  })

  test("nobody can mark anything in somebody else's name", async () => {
    const id = await addQuestion("name")
    const phone = browser(server.app)
    phone.engine.answer(id, 1)
    await phone.engine.flush()
    phone.use(signIn(server.sql))
    assert.equal(phone.engine.mark(id, { care: 1 }), false)
    assert.deepEqual([marks(phone, id), phone.store.pending], [[0, false], 0])
  })
})
