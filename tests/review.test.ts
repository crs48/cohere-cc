import assert from "node:assert/strict"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, describe, test } from "node:test"
import { migrate, seed } from "../server/migrate.ts"
import type { Choice, SyncResponse } from "../shared/protocol.ts"
import {
  addQuestions,
  countMismatches,
  newQuestion,
  owner as openReview,
  person,
  root,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

const KEY = "correct horse battery staple"

let server: TestServer
before(async () => {
  server = await startServer({ reviewQuestions: true, reviewKey: KEY, behindProxy: true }, 12)
})
after(() => server.close())

const owner = (app = server.app, key = KEY) => openReview(app, key)

/** Somebody asks something, says what they think of it, and now it waits. */
async function ask(body: string, choice: Choice | null = 1, author = person(server.app)) {
  const question = newQuestion(body)
  const answer: [string, Choice, number][] = choice === null ? [] : [[question.id, choice, Date.now()]]
  assert.deepEqual(newsOf(await author.push(answer, [question]), question.id), { id: question.id, status: "review" })
  return { author, id: question.id, question }
}

const rowOf = async (id: string) =>
  (
    await server.sql`
      select status, body, topic_id as topic, merged_into as "into", created_at > now() - interval '5 seconds' as fresh
      from questions where id = ${id}`
  )[0]
const answersTo = async (id: string) =>
  (await server.sql<{ choice: Choice }[]>`select choice from votes where question_id = ${id}`).map((row) => row.choice)
const tallyOf = async (id: string) =>
  Object.values((await server.sql`select agree, pass, disagree from question_stats where question_id = ${id}`)[0]!)
/** How many are held up by somebody else at this moment. */
async function heldUp(): Promise<number> {
  const [row] = await server.sql<{ count: number }[]>`
    select count(*)::int as count from pg_stat_activity
    where datname = current_database() and wait_event_type = 'Lock'`
  return row!.count
}
const newsOf = ({ asked }: SyncResponse, id: string) => asked.find((each) => each.id === id)

/** A deployment that brings these starter questions. */
async function deploy(questions: { id: string; body: string }[]): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "cohere-review-"))
  const topic = { id: "topic-a", name: "Topic A", description: "", questions }
  await mkdir(join(directory, "seed"))
  await writeFile(
    join(directory, "seed", "questions.json"),
    JSON.stringify([{ id: "area", name: "Area", description: "", topics: [topic] }]),
  )
  await seed(server.sql, directory)
}

describe("the key", () => {
  test("without one on the server, there is nothing here", async () => {
    const app = server.another({ reviewKey: null })
    for (const key of ["", KEY]) {
      assert.equal((await owner(app, key).request()).status, 404)
      assert.equal((await owner(app, key).request("some-question", { action: "decline" })).status, 404)
    }
  })

  test("nobody gets in with a wrong one, or with none", async () => {
    const { id } = await ask("Can somebody without the key approve this?")
    for (const key of ["", "x", `${KEY} `, KEY.slice(0, -1), KEY.toUpperCase(), "%E0%A4%A"]) {
      const stranger = owner(server.app, key)
      const [look, act] = [await stranger.request(), await stranger.request(id, { action: "decline" })]
      assert.deepEqual([look.status, act.status], [403, 403], key)
      assert.ok(!(await look.text()).includes("approve this"))
    }
    assert.equal((await rowOf(id))!.status, "review")
    const other = await server.app.request("/api/review", { headers: { "x-cohere-review": KEY } })
    assert.equal(other.status, 409, "nor from a page on another site, which cannot send all of the headers")
  })

  test("whoever keeps guessing has to wait, even with the right one, and nobody else does", async () => {
    const app = server.another()
    const right = owner(app)
    const guesser = openReview(app, "wrong")
    for (let i = 0; i < 10; i++) assert.equal((await guesser.request()).status, 403)
    const late = await guesser.request()
    assert.equal(late.status, 429)
    assert.equal(late.headers.get("retry-after"), "360")
    // Having the right one costs nothing, however often it is used.
    for (let i = 0; i < 30; i++) assert.equal((await right.request()).status, 200)

    const shared = server.another({ behindProxy: false })
    for (let i = 0; i < 10; i++) await owner(shared, "wrong").request()
    assert.equal((await owner(shared).request()).status, 429, "or a lucky guess would show")
  })

  test("it can have any characters", async () => {
    const key = "Größe, 東京 & 100% 😀 geheim"
    assert.equal((await owner(server.another({ reviewKey: key }), key).request()).status, 200)
  })

  test("it is never written down, and neither are the replies", async () => {
    const written: unknown[] = []
    const real = { log: console.log, warn: console.warn, error: console.error }
    const write = (...args: unknown[]) => written.push(...args.map((arg) => (arg instanceof Error ? arg.stack : arg)))
    Object.assign(console, { log: write, warn: write, error: write })
    try {
      const broken = { begin: () => Promise.reject(new Error("The database is away")) }
      const app = server.another({ sql: Object.assign(() => broken.begin(), broken) as unknown as TestServer["sql"] })
      const failed = [await owner(app).request(), await owner(app).request("some-question", { action: "decline" })]
      for (const response of failed) assert.equal(response.status, 503)
      await owner(server.app, "wrong").request()
      const response = await owner().request()
      assert.equal(response.headers.get("cache-control"), "no-store")
      assert.ok(!JSON.stringify([...response.headers]).includes(KEY))
    } finally {
      Object.assign(console, real)
    }
    assert.ok(written.length >= 2, "the failures were")
    for (const line of written) {
      assert.ok(!String(line).includes(KEY) && !String(line).includes(encodeURIComponent(KEY)), String(line))
    }
  })
})

describe("what waits", () => {
  test("comes with its words and its topic, the oldest first, and with nothing about its author", async () => {
    const first = await ask("Which of these was here first?")
    await server.sql`update questions set created_at = now() - interval '1 hour' where id = ${first.id}`
    const second = await ask("And which of these came later on?", -1)
    await server.sql`insert into questions (id, topic_id, body) values ('not-waiting', 'topic-a', 'This one is live already.')`
    const { waiting, total } = await owner().queue()
    assert.equal(total, waiting.length)
    assert.ok(!waiting.some(({ id }) => id === "not-waiting"))
    const [a, b] = [first, second].map(({ id }) => waiting.findIndex((each) => each.id === id)) as [number, number]
    assert.ok(a >= 0 && a < b)
    assert.deepEqual(Object.keys(waiting[a]!).sort(), ["body", "createdAt", "id", "topicId"])
    assert.deepEqual([waiting[a]!.body, waiting[a]!.topicId], ["Which of these was here first?", "topic-a"])
    assert.ok(Math.abs(waiting[a]!.createdAt - (Date.now() - 3_600_000)) < 10_000)

    const [author] = await server.sql`select author_id from questions where id = ${first.id}`
    assert.ok(author!.author_id, "the database knows")
    const text = JSON.stringify(await (await owner().request()).json())
    assert.ok(!text.includes(first.author.state.key!) && !/author|user|vote|agree/i.test(text))
  })

  test("nothing that makes no sense changes anything", async () => {
    const { id } = await ask("Does this survive all of that?")
    const { request } = owner()
    for (const verdict of [
      null,
      {},
      { action: "delete" },
      { action: "publish" },
      { action: "publish", body: "Without any topic at all" },
      { action: "publish", body: "x".repeat(1001), topicId: "topic-a" },
      { action: "merge" },
      { action: "merge", into: "'; drop table votes" },
    ]) {
      assert.equal((await request(id, verdict)).status, 400, JSON.stringify(verdict))
    }
    assert.equal((await request("no", { action: "decline" })).status, 400)
    assert.equal((await request(id, { action: "publish", body: "x".repeat(5_000), topicId: "topic-a" })).status, 413)
    assert.deepEqual(await owner().settle("nobody-asked-this", { action: "decline" }), { done: "gone", already: true })
    assert.equal((await rowOf(id))!.status, "review")
  })
})

describe("publishing", () => {
  test("everybody sees the edited question, on top of the new ones, with its author's answer", async () => {
    const { author, id } = await ask("is this one ok like taht??", -1)
    await server.sql`update questions set created_at = now() - interval '3 days' where id = ${id}`
    const bob = person(server.app)
    await bob.sync()
    const settled = await owner().settle(id, {
      action: "publish",
      body: "  This one is\nfine like that. ",
      topicId: "topic-b",
    })
    assert.deepEqual(settled, { done: "live", already: false })
    const { questions, stats } = await bob.sync()
    const seen = questions.find((question) => question.id === id)!
    assert.deepEqual([seen.body, seen.topicId], ["This one is fine like that.", "topic-b"])
    assert.ok(Math.abs(seen.createdAt - Date.now()) < 10_000)
    assert.deepEqual(stats.find((row) => row[0] === id)?.slice(1, 4), [0, 0, 1])

    const news = await author.sync()
    assert.ok(news.questions.some((question) => question.id === id && question.body === seen.body))
    assert.equal(newsOf(news, id), undefined, "being live says it all")
    assert.ok(!(await owner().queue()).waiting.some((question) => question.id === id))
  })

  test("the rules for a good question hold here, too", async () => {
    const { id, question } = await ask("Is there anything wrong with this?")
    const publish = (body: string, topicId = "topic-a") => owner().settle(id, { action: "publish", body, topicId })
    assert.deepEqual(await publish("Hm?"), { problem: "short" })
    assert.deepEqual(await publish("x".repeat(141)), { problem: "long" })
    assert.deepEqual(await publish("Is example.com any good?"), { problem: "link" })
    assert.deepEqual(await publish("What if the topic is gone?", "nowhere"), { problem: "topic" })
    await server.sql`insert into topics (id, parent_id, name, hidden) values ('topic-h', 'area', 'Hidden', true)`
    assert.deepEqual(await publish("What if the topic is hidden?", "topic-h"), { problem: "topic" })
    assert.deepEqual({ ...(await rowOf(id)), fresh: null }, { ...waitingRow(question.body), fresh: null })
  })
  const waitingRow = (body: string) => ({ status: "review", body, topic: "topic-a", into: null })

  test("the words of a live question lead to that one", async () => {
    const [live] = (await addQuestions(server.sql, 1, "taken")) as [string]
    const { id } = await ask("Is this nearly the same as another?")
    const publish = () =>
      owner().settle(id, { action: "publish", body: "is this TAKEN-001 a question", topicId: "topic-a" })
    assert.deepEqual(await publish(), { problem: "duplicate", into: live })
    assert.equal((await rowOf(id))!.status, "review")
    // One that has been taken down is not in the way of anybody who knows what they are doing.
    await server.sql`update questions set status = 'hidden' where id = ${live}`
    assert.deepEqual(await publish(), { done: "live", already: false })
  })

  test("so do the words of a starter question that has come in the meantime", async () => {
    const { id } = await ask("Would a starter question say this?")
    const publish = { action: "publish", body: "Would a starter question say this?", topicId: "topic-a" } as const
    await deploy([{ id: "starter-001", body: "Would a starter question say this?" }])
    assert.equal((await rowOf("starter-001"))?.status, "live", "one that is waiting does not keep it away")
    assert.deepEqual(await owner().settle(id, publish), { problem: "duplicate", into: "starter-001" })
    assert.deepEqual(await owner().settle(id, { action: "merge", into: "starter-001" }), {
      done: "merged",
      already: false,
    })
    assert.deepEqual(await tallyOf("starter-001"), [1, 0, 0])
  })

  test("a deployment in the middle of it waits, and then leaves the question to whoever asked it", async () => {
    const body = "Do these two come in at the same time?"
    const { id } = await ask(body)
    const both = await server.sql.begin(async (tx) => {
      await tx`select from questions where id = ${id} for update`
      const published = owner().settle(id, { action: "publish", body, topicId: "topic-a" })
      await until(async () => (await heldUp()) === 1, "it is about to be published")
      const deployed = deploy([{ id: "starter-002", body }])
      await until(async () => (await heldUp()) === 2, "the deployment waits")
      return { published, deployed }
    })
    assert.deepEqual(await both.published, { done: "live", already: false })
    await both.deployed
    assert.equal(await rowOf("starter-002"), undefined)
    assert.equal((await rowOf(id))!.status, "live")
  })
})

describe("joining it with another question", () => {
  test("takes its author's answer along, exactly as it was", async () => {
    const [live] = (await addQuestions(server.sql, 1, "join")) as [string]
    const { author, id } = await ask("Is this the join-001 question as well?", -1)
    await person(server.app).push({ [live]: 1 })
    // They answered it three days ago.
    await server.sql`update votes set day = day - 3, answered_at = answered_at - interval '3 days' where question_id = ${id}`
    await server.sql`update question_stats set heat = heat - 3 where question_id = ${id}`
    const [before] = await server.sql`select answered_at, day from votes where question_id = ${id}`

    assert.deepEqual(await owner().settle(id, { action: "merge", into: live }), { done: "merged", already: false })
    const moved = await server.sql`select answered_at, day from votes where question_id = ${live} and choice = -1`
    assert.deepEqual([...moved], [before])
    assert.deepEqual(await tallyOf(live), [1, 0, 1])
    assert.deepEqual(await tallyOf(id), [0, 0, 0])
    assert.equal(await countMismatches(server.sql), 0)
    const [{ score }] = (await server.sql`
      select heat - today() as score from question_stats where question_id = ${live}`) as unknown as [{ score: number }]
    assert.ok(Math.abs(score - Math.log2(1 + 1 / 8)) < 0.01, `an old answer weighs as little as before: ${score}`)

    const news = await author.sync()
    assert.deepEqual(newsOf(news, id), { id, status: "rejected", problem: "duplicate", into: live })
    assert.equal(news.votes.find((row) => row[0] === live)?.[1], -1)
    const again = await author.push([], [{ ...newQuestion("Is this the join-001 question as well?"), id }])
    assert.deepEqual(
      newsOf(again, id),
      { id, status: "rejected", problem: "duplicate", into: live },
      "in case that got lost",
    )
  })

  test("an answer they gave to the other one already is the one that counts", async () => {
    const [live] = (await addQuestions(server.sql, 1, "both")) as [string]
    const author = person(server.app)
    await author.push({ [live]: 0 })
    const { id } = await ask("Is this the both-001 question as well?", 1, author)
    await owner().settle(id, { action: "merge", into: live })
    assert.deepEqual(await answersTo(live), [0])
    assert.deepEqual(await answersTo(id), [])
    assert.deepEqual(await tallyOf(live), [0, 1, 0])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("its words lead everybody there from now on, for as long as there is one", async () => {
    const [live] = (await addQuestions(server.sql, 1, "words")) as [string]
    const { author, id } = await ask("Do these words lead somewhere else?")
    await owner().settle(id, { action: "merge", into: live })
    const askAgain = async () => {
      const copy = newQuestion("do THESE words lead: somewhere else!")
      return newsOf(await person(server.app).push([], [copy]), copy.id)
    }
    assert.deepEqual(
      { ...(await askAgain()), id: "" },
      { id: "", status: "rejected", problem: "duplicate", into: live },
    )

    await server.sql`update questions set status = 'hidden' where id = ${live}`
    assert.deepEqual({ ...(await askAgain()), id: "" }, { id: "", status: "rejected" })
    const question = { ...newQuestion("Do these words lead somewhere else?"), id }
    const declined = { id, status: "rejected", problem: "declined" }
    assert.deepEqual(newsOf(await author.push([], [question]), id), declined)
    await server.sql`delete from questions where id = ${live}`
    assert.equal((await rowOf(id))!.into, null)
    assert.deepEqual(newsOf(await author.push([], [question]), id), declined)
  })

  test("those that were joined with it before go along", async () => {
    const [last] = (await addQuestions(server.sql, 1, "chain")) as [string]
    const { author, id: first } = await ask("Will this one be passed on and on?")
    const { id: middle } = await ask("Is this one in the middle of it?")
    await owner().settle(middle, { action: "publish", body: "Is this one in the middle of it?", topicId: "topic-a" })
    await owner().settle(first, { action: "merge", into: middle })
    // By hand, an owner can take a live one back.
    await server.sql`update questions set status = 'review' where id = ${middle}`
    await owner().settle(middle, { action: "merge", into: last })
    assert.deepEqual([(await rowOf(first))!.into, (await rowOf(middle))!.into], [last, last])
    const question = { ...newQuestion("Will this one be passed on and on?"), id: first }
    assert.equal(newsOf(await author.push([], [question]), first)!.into, last)
    assert.deepEqual([(await answersTo(last)).length, await countMismatches(server.sql)], [2, 0])
  })

  test("only with one that everybody can see", async () => {
    const { id } = await ask("What is there to join this with?")
    const { id: other } = await ask("This one is still waiting itself.")
    for (const into of ["not-there-at-all", other, id]) {
      assert.deepEqual(await owner().settle(id, { action: "merge", into }), { problem: "into" })
    }
    assert.equal((await rowOf(id))!.status, "review")
  })

  test("a change of mind that is just coming in goes along", async () => {
    const [live] = (await addQuestions(server.sql, 1, "mind")) as [string]
    const { id } = await ask("What if I change my mind right now?", 1)
    const merging = await server.sql.begin(async (tx) => {
      await tx`update votes set choice = -1, answered_at = now() where question_id = ${id}`
      const merging = owner().settle(id, { action: "merge", into: live })
      await until(async () => (await heldUp()) === 1, "the owner waits for it")
      return { merging }
    })
    assert.deepEqual(await merging.merging, { done: "merged", already: false })
    assert.deepEqual([await answersTo(live), await answersTo(id)], [[-1], []])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("one that comes in just after it does no harm, and its author hears why", async () => {
    const [live] = (await addQuestions(server.sql, 1, "slow")) as [string]
    const { author, id } = await ask("What if I change my mind a moment later?", 1)
    const { merging, late } = await server.sql.begin(async (tx) => {
      await tx`lock table questions in share row exclusive mode`
      const merging = owner().settle(id, { action: "merge", into: live })
      await until(async () => (await heldUp()) === 1, "the owner is about to do it")
      const late = author.push([[id, -1, Date.now() + 1]])
      await until(async () => (await heldUp()) === 2, "the answer has to wait")
      return { merging, late }
    })
    assert.deepEqual(await merging, { done: "merged", already: false })
    const news = await late
    assert.deepEqual(newsOf(news, id), { id, status: "rejected", problem: "duplicate", into: live })
    assert.equal(news.votes.find((row) => row[0] === live)?.[1], 1, "their browser puts that right")
    assert.deepEqual([await answersTo(live), await answersTo(id)], [[1], []])
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("while its author deletes everything, none of it comes back", async () => {
    const ids = await addQuestions(server.sql, 20, "bye")
    for (const live of ids) {
      const { author, id } = await ask(`Does ${live} remain if I go away?`)
      const forget = () => server.app.request("/api/me", { method: "DELETE", headers: author.headers() })
      const [response] = await Promise.all([forget(), owner().settle(id, { action: "merge", into: live })])
      assert.equal(response.status, 200)
      assert.deepEqual([...(await answersTo(id)), ...(await answersTo(live))], [])
      assert.deepEqual([(await rowOf(id))!.status, (await rowOf(id))!.into], ["hidden", live])
    }
    assert.equal(await countMismatches(server.sql), 0)
  })
})

describe("deciding", () => {
  test("whoever asked it hears that it was declined, and nobody can ask it again", async () => {
    const { author, id } = await ask("Is this one simply no good?")
    assert.deepEqual(await owner().settle(id, { action: "decline" }), { done: "declined", already: false })
    assert.deepEqual(newsOf(await author.sync(), id), { id, status: "rejected", problem: "declined" })
    const copy = newQuestion("Is this one simply NO good?")
    const again = newsOf(await person(server.app).push([], [copy]), copy.id)
    assert.deepEqual(again, { id: copy.id, status: "rejected" })
  })

  test("a question can wait after its author has gone, and be published without them", async () => {
    const { author, id } = await ask("What if I am not here any more?")
    await server.app.request("/api/me", { method: "DELETE", headers: author.headers() })
    assert.ok((await owner().queue()).waiting.some((question) => question.id === id))
    const body = "What if its author is not here any more?"
    assert.deepEqual(await owner().settle(id, { action: "publish", body, topicId: "topic-a" }), {
      done: "live",
      already: false,
    })
    assert.deepEqual(await tallyOf(id), [0, 0, 0])
  })

  test("sending it twice does it once, and the reply says so", async () => {
    const [live] = (await addQuestions(server.sql, 1, "twice")) as [string]
    const publish = { action: "publish", body: "Is this sent twice, the first of them?", topicId: "topic-a" } as const
    for (const [verdict, done] of [
      [publish, "live"],
      [{ action: "merge", into: live }, "merged"],
      [{ action: "decline" }, "declined"],
    ] as const) {
      const { id } = await ask(`Is this sent twice, and is it ${done}?`)
      const once = await owner().settle(id, verdict)
      assert.deepEqual(once, { done, already: false })
      const row = await rowOf(id)
      const [{ xid }] = (await server.sql`
        select changed_xid::text as xid from questions where id = ${id}`) as unknown as [{ xid: string }]
      assert.deepEqual(await owner().settle(id, verdict), { done, already: true })
      assert.deepEqual(await rowOf(id), row)
      const [after] = await server.sql`select changed_xid::text as xid from questions where id = ${id}`
      assert.equal(after!.xid, xid, "and no browser hears of it again")
    }
    assert.deepEqual(await tallyOf(live), [1, 0, 0])
  })

  test("two who decide at once: the first one has the say, and the other one hears about it", async () => {
    const ids = await addQuestions(server.sql, 24, "race")
    const [ann, bob] = [owner(), owner()]
    for (const [i, live] of ids.entries()) {
      const { id } = await ask(`Who decides about ${live} in the end?`)
      const verdicts = [
        { action: "publish", body: `This is what becomes of ${live}.`, topicId: "topic-b" },
        { action: "merge", into: live },
        { action: "decline" },
      ] as const
      const [one, two] = [verdicts[i % 3]!, verdicts[(i + 1 + (i % 2)) % 3]!]
      const settled = await Promise.all([ann.settle(id, one), bob.settle(id, two)])
      const results = settled.map((each) => ("done" in each ? each : assert.fail(JSON.stringify(each))))
      assert.deepEqual(results.map(({ already }) => already).sort(), [false, true])
      const { status, into } = (await rowOf(id))!
      const became = status === "live" ? "live" : into ? "merged" : "declined"
      for (const { done } of results) assert.equal(done, became, "both know how it ended")
      const winner = results[0]!.already ? two : one
      assert.equal({ publish: "live", merge: "merged", decline: "declined" }[winner.action], became)
    }
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("in a crowd of askers, voters and leavers, two owners never get stuck", async () => {
    const live = await addQuestions(server.sql, 20, "crowd")
    const errors: unknown[] = []
    const log = console.error
    console.error = (...args: unknown[]) => errors.push(args.map(String).join(" "))
    let asking = true
    try {
      const settleAll = async (n: number) => {
        const { queue, settle } = owner()
        for (let i = n; asking || (await queue()).total > 0; i++) {
          for (const { id, body, topicId } of (await queue()).waiting) {
            const into = live[i++ % live.length]!
            const settled = await settle(
              id,
              i % 3 === 0
                ? { action: "decline" }
                : i % 3 === 1
                  ? { action: "merge", into }
                  : { action: "publish", body, topicId },
            )
            if ("problem" in settled) await settle(id, { action: "decline" })
          }
        }
      }
      const visit = async (n: number) => {
        const someone = person(server.app)
        for (let i = 0; i < 6; i++) {
          const question = newQuestion(`Is this question ${i} of person ${n} in the crowd?`)
          await someone.push([[question.id, 1, Date.now()]], [question])
          await someone.push([[question.id, -1, Date.now()], ...live.map((id): [string, Choice, number] => [id, 1, i])])
        }
        if (n % 4 === 0) {
          const response = await server.app.request("/api/me", { method: "DELETE", headers: someone.headers() })
          assert.equal(response.status, 200)
        }
      }
      const owners = Promise.all([settleAll(0), settleAll(1)])
      await Promise.all(Array.from({ length: 24 }, (_, n) => visit(n)))
      asking = false
      await owners
    } finally {
      asking = false
      console.error = log
    }
    assert.deepEqual(errors, [])
    assert.equal(await countMismatches(server.sql), 0)
    const [left] = await server.sql`
      select count(*)::int as votes from votes join questions q on q.id = question_id where q.status = 'hidden' and merged_into is not null`
    assert.equal(left!.votes, 0, "every answer went along")
  })
})

describe("asking, while others wait", () => {
  test("the words of a live question lead to it", async () => {
    const [live] = (await addQuestions(server.sql, 1, "known")) as [string]
    const copy = newQuestion("is this KNOWN-001 a question?")
    const { asked } = await person(server.app).push([], [copy])
    assert.deepEqual(asked, [{ id: copy.id, status: "rejected", problem: "duplicate", into: live }])
  })

  test("nobody learns that somebody else is waiting with the same words", async () => {
    const first = await ask("Has anybody thought of this before me?")
    const second = await ask("has anybody THOUGHT of this before me")
    assert.equal((await rowOf(second.id))!.status, "review")
    const stranger = await person(server.app).push({ [first.id]: 1 })
    assert.equal(newsOf(stranger, first.id), undefined)

    // Their owner sees both of them, and joins the second with the first.
    const { settle } = owner()
    const [body, topicId] = ["Has anybody thought of this before me?", "topic-a"]
    assert.deepEqual(await settle(first.id, { action: "publish", body, topicId }), { done: "live", already: false })
    const duplicate = { problem: "duplicate", into: first.id }
    assert.deepEqual(await settle(second.id, { action: "publish", body, topicId }), duplicate)
    await settle(second.id, { action: "merge", into: first.id })
    assert.deepEqual(await tallyOf(first.id), [2, 0, 0])
  })

  test("whoever asks their own question again hears that they have", async () => {
    const { author, id } = await ask("Did I not ask this a minute ago?")
    const copy = newQuestion("Did I not ask this a minute ago?")
    const news = newsOf(await author.push([], [copy]), copy.id)
    assert.deepEqual(news, { id: copy.id, status: "rejected", problem: "duplicate", into: id })
  })

  test("two tabs can send the same question, however close together", async () => {
    const { author, id: other } = await ask("Did this person ask something before?")
    const question = newQuestion("Do both of my tabs send this one?")
    const { sql } = server
    const second = await sql.begin(async (tx) => {
      // The second tab has just looked for this question, and has not found it. That moment gets longer here.
      await tx`lock table topics in access exclusive mode`
      const second = author.push([], [question])
      await until(async () => (await heldUp()) > 0, "the second tab is held up")
      await tx`
        insert into questions (id, topic_id, body, author_id, status)
        select ${question.id}, topic_id, ${question.body}, author_id, 'review' from questions where id = ${other}`
      return { second }
    })
    assert.deepEqual(newsOf(await second.second, question.id), { id: question.id, status: "review" })
  })

  test("twenty a day, and those that were approved are free", async () => {
    const author = person(server.app)
    const { settle } = owner()
    const pushAll = async (from: number, to: number) => {
      const questions = Array.from({ length: to - from }, (_, i) =>
        newQuestion(`Is this my question ${from + i} today?`),
      )
      return (await author.push([], questions)).asked
    }
    const asked = [...(await pushAll(0, 10)), ...(await pushAll(10, 20))]
    assert.ok(asked.every(({ status }) => status === "review"))
    assert.equal((await pushAll(20, 21))[0]?.problem, "limit")
    // Published the day after, it is a new question, but not one they have asked that day.
    const body = "Is this one of mine good enough?"
    await settle(asked[0]!.id, { action: "publish", body, topicId: "topic-a" })
    await settle(asked[1]!.id, { action: "decline" })
    const again = await pushAll(21, 23)
    assert.deepEqual([again[0]!.status, again[1]!.problem], ["review", "limit"])
  })

  test("the reply says whether somebody reads them first", async () => {
    const live = server.another({ reviewQuestions: false })
    assert.equal((await person(server.app).sync()).review, true)
    assert.equal((await person(server.app).push({})).review, true)
    assert.equal((await person(live).sync()).review, false)
  })
})

describe("the database", () => {
  test("an old server can work with it for the seconds until the new one takes over", async () => {
    const { sql } = server
    const { id } = await ask("Is the old server still there?")
    const [me] = await sql<{ id: string }[]>`select author_id::text as id from questions where id = ${id}`
    // These are its own words. It knows nothing of questions that were joined with others.
    const add = (id: string, body: string, status: string) => sql`
      insert into questions (id, topic_id, body, author_id, status)
      values (${id}, 'topic-a', ${body}, ${me!.id}::bigint, ${status}) on conflict do nothing returning id`
    assert.equal((await add("u_old1", "Did the old server take this?", "live")).length, 1)
    assert.equal((await add("u_old2", "did the OLD server take this", "live")).length, 0, "still only once")
    const [live] = (await addQuestions(sql, 1, "old")) as [string]
    await owner().settle(id, { action: "merge", into: live })
    const rows = await sql`
      select id, status from questions where author_id = ${me!.id}::bigint and status <> 'live' and changed_xid >= '3'::xid8`
    assert.deepEqual([...rows], [{ id, status: "hidden" }])
    const [check] = await sql`
      select exists (select from questions where status = 'hidden' and fingerprint = fingerprint('Is the old server still there?')) as removed`
    assert.equal(check!.removed, true)
  })

  test("a backup from before can be brought up to date, and so can a mixture of old and new", async () => {
    const own = await startServer()
    const { sql } = own
    try {
      const [live] = (await addQuestions(sql, 1, "back")) as [string]
      await sql`insert into questions (id, topic_id, body, status) values ('waiting-1', 'topic-a', 'Is this ok?', 'review')`
      const again = async () => {
        await sql`delete from schema_migrations where name = '0006_review.sql'`
        assert.deepEqual((await migrate(sql, root)).applied, ["0006_review.sql"])
        // Two may wait with the same words, but only one can be there for everybody.
        await sql`insert into questions (id, topic_id, body, status) values ('waiting-2', 'topic-a', 'Is this ok?', 'review')`
        await sql`update questions set status = 'live' where id = 'waiting-1'`
        await assert.rejects(sql`update questions set status = 'live' where id = 'waiting-2'`, /questions_fingerprint/)
        await sql`update questions set status = 'hidden', merged_into = ${live} where id = 'waiting-2'`
        await sql`delete from questions where id = 'waiting-2'`
        await sql`update questions set status = 'review' where id = 'waiting-1'`
      }
      // The tables are the new ones already, and only the list of what has been done is old.
      await again()
      // The table is the old one.
      await sql`alter table questions drop column merged_into`
      await sql`drop index questions_fingerprint, questions_words, questions_waiting`
      await sql`create unique index questions_fingerprint on questions (fingerprint) where status <> 'hidden'`
      await again()
      // Every part of it is there, whichever way it came about.
      const parts = await sql`
        select indexname as name from pg_indexes where tablename = 'questions' order by 1`
      const [fresh, old] = [
        await server.sql`select indexname as name from pg_indexes where tablename = 'questions' order by 1`,
        parts,
      ]
      assert.deepEqual([...old], [...fresh])
    } finally {
      await own.close()
    }
  })
})
