import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { after, before, describe, test } from "node:test"
import { migrate } from "../server/migrate.ts"
import { network, rateLimit } from "../server/ratelimit.ts"
import { tidyBody } from "../shared/ask.ts"
import type { Choice, SyncResponse } from "../shared/protocol.ts"
import {
  addQuestions,
  countMismatches,
  newEpoch,
  newKey,
  newQuestion,
  person,
  root,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer()
})
after(() => server.close())

const statsFor = (response: SyncResponse, id: string) => response.stats.find((row) => row[0] === id)
const voteFor = (response: SyncResponse, id: string) => response.votes.find((row) => row[0] === id)

describe("database", () => {
  test("migrating twice changes nothing", async () => {
    assert.deepEqual(await migrate(server.sql, root), { applied: [] })
  })

  test("several servers can start at once", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => migrate(server.sql, root)))
    assert.deepEqual(
      results.flatMap((r) => r.applied),
      [],
    )
  })

  test("rows copied from another Postgres are sent once, not with every sync", async () => {
    const [id, deleted] = (await addQuestions(server.sql, 2, "moved")) as [string, string]
    const ann = person(server.app)
    await ann.push({ [id]: 1 })
    await server.sql`delete from questions where id = ${deleted}`
    // pg_dump takes the numbers of the old database's transactions along.
    for (const table of ["topics", "questions", "question_stats", "votes", "removed"]) {
      await server.sql.unsafe(`
        alter table ${table} disable trigger user;
        update ${table} set changed_xid = '999999999999';
        alter table ${table} enable trigger user`)
    }
    const news = async () => {
      await ann.sync()
      const { topics, questions, stats, votes, removedQuestions } = await ann.sync()
      return topics.length + questions.length + stats.length + votes.length + removedQuestions.length
    }
    assert.ok((await news()) > 0, "this is what the server has to prevent")
    await migrate(server.sql, root)
    await until(async () => (await news()) === 0, "there is nothing left to send")
    assert.deepEqual(statsFor(await person(server.app).sync(), id)?.slice(1, 4), [1, 0, 0])
  })

  test("the same question with other punctuation is a duplicate", async () => {
    await server.sql`insert into questions (id, topic_id, body) values ('dup-1', 'topic-a', 'Cats are better than dogs.')`
    await assert.rejects(
      server.sql`insert into questions (id, topic_id, body) values ('dup-2', 'topic-a', '  cats ARE better, than dogs!!')`,
      /questions_fingerprint/,
    )
    await server.sql`update questions set status = 'hidden' where id = 'dup-1'`
    await server.sql`insert into questions (id, topic_id, body) values ('dup-2', 'topic-a', 'Cats are better than dogs')`
  })

  test("a newer answer weighs more in the trending score, and it stays finite", async () => {
    const [row] = await server.sql<Record<string, number>[]>`
      select warmer(null, 100) as first, warmer(100, 100) as second, warmer(-1e6, 100) as after_ages, warmer(1e6, 100) as before_all,
             cooler(101, 100) as undone, cooler(100, -1e6) as without_ancient, cooler(100, 100) as nothing_left`
    const { nothing_left, ...others } = row!
    // Two answers at once are worth one doubling, and ancient ones count for nothing.
    assert.deepEqual(others, {
      ...{ first: 100, second: 101, after_ages: 100, before_all: 1e6 },
      ...{ undone: 100, without_ancient: 100 },
    })
    assert.ok(Number.isFinite(nothing_left) && nothing_left! < 60)
  })

  test("whoever deletes an answer takes away exactly what it added to the trending score", async () => {
    // Three questions: with answers from today, from twelve days ago, and from three years ago.
    const ids = (await addQuestions(server.sql, 3, "loop")) as [string, string, string]
    const everything = Object.fromEntries(ids.map((id) => [id, 1 as const]))
    const answer = async () => {
      const somebody = person(server.app)
      await somebody.push(everything)
      return () => server.app.request("/api/me", { method: "DELETE", headers: somebody.headers() })
    }
    const removeFirst = [await answer(), await answer(), await answer()]
    for (const [i, days] of [0, 12, 1_100].entries()) {
      await server.sql`update votes set day = day - ${days} where question_id = ${ids[i]!}`
      await server.sql`update question_stats set heat = heat - ${days} where question_id = ${ids[i]!}`
    }
    /** Zero is what a single answer is worth today. */
    const scores = async () => {
      const rows = await server.sql<{ score: number }[]>`
        select heat - today() as score from question_stats where question_id = any(${ids}::text[]) order by question_id`
      return rows.map(({ score }) => score) as [number, number, number]
    }
    const about = (score: number, wanted: number) =>
      assert.ok(Math.abs(score - wanted) < 0.01, `${score}, not ${wanted}`)

    const before = await scores()
    about(before[0], Math.log2(3))
    // Over and over, so that nobody can lead a question to the top with nothing to show for it.
    for (let i = 0; i < 20; i++) await (await answer())()
    const after = await scores()
    about(after[0], before[0])
    about(after[1], before[1])
    assert.ok(after[2] < -40, `${after[2]} is far from trending`)

    await answer()
    for (const remove of removeFirst) assert.equal((await remove()).status, 200)
    for (const score of await scores()) about(score, 0)
  })
})

describe("sync", () => {
  test("however answers are deleted, the tallies follow", async () => {
    const own = await startServer({ behindProxy: true })
    try {
      const ids = await addQuestions(own.sql, 2, "gone")
      const totals = async () => {
        const [row] = await own.sql`
          select sum(agree + pass + disagree)::int as answers, count(heat)::int as trending from question_stats`
        return { ...row }
      }
      for (const statement of ["delete from votes", "truncate votes", "delete from users"]) {
        await Promise.all([1, 2, 3].map(() => person(own.app).push({ [ids[0]!]: 1, [ids[1]!]: 0 })))
        assert.deepEqual(await totals(), { answers: 6, trending: 2 })
        await own.sql.unsafe(statement)
        assert.deepEqual(await totals(), { answers: 0, trending: 0 }, statement)
        assert.equal(await countMismatches(own.sql), 0)
      }
    } finally {
      await own.close()
    }
  })

  test("a first visit gets everything, and has no identity yet", async () => {
    const [id] = await addQuestions(server.sql, 1, "first")
    const visitor = person(server.app, null)
    const response = await visitor.sync()
    assert.equal(response.reset, true)
    assert.equal(response.key, null)
    assert.deepEqual(response.votes, [])
    assert.ok(response.questions.some((q) => q.id === id))
    assert.deepEqual(statsFor(response, id!)?.slice(1, 4), [0, 0, 0])
    assert.ok(response.topics.some((t) => t.id === "topic-a" && t.parentId === "area"))
    const [people] = await server.sql`select count(*)::int as n from users`
    const again = await visitor.sync()
    assert.equal(again.reset, false)
    assert.deepEqual(
      await server.sql`select count(*)::int as n from users`.then((r) => r[0]),
      people,
      "looking creates nobody",
    )
  })

  test("answers are counted, returned and changed", async () => {
    const [q1, q2, q3] = (await addQuestions(server.sql, 3, "count")) as [string, string, string]
    const ann = person(server.app)
    const bob = person(server.app)
    await ann.sync()
    const first = await ann.push({ [q1]: 1, [q2]: 0, [q3]: -1 })
    assert.equal(first.key, ann.state.key)
    assert.deepEqual(statsFor(first, q1)?.slice(1, 4), [1, 0, 0])
    assert.deepEqual(statsFor(first, q2)?.slice(1, 4), [0, 1, 0])
    assert.deepEqual(statsFor(first, q3)?.slice(1, 4), [0, 0, 1])
    assert.equal(voteFor(first, q3)?.[1], -1)

    await bob.push({ [q1]: 1 })
    const changed = await ann.push([[q1, -1, Date.now() + 5]])
    assert.deepEqual(statsFor(changed, q1)?.slice(1, 4), [1, 0, 1])
    assert.equal(voteFor(changed, q1)?.[1], -1)
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("sending the same batch again counts nobody twice", async () => {
    const ids = await addQuestions(server.sql, 5, "retry")
    const ann = person(server.app)
    const batch = ids.map((id): [string, Choice, number] => [id, 1, Date.now()])
    await Promise.all(Array.from({ length: 6 }, () => ann.push(batch)))
    const response = await ann.push(batch)
    for (const id of ids) assert.deepEqual(statsFor(response, id)?.slice(1, 4), [1, 0, 0])
    const [people] = await server.sql`select count(*)::int as n from votes where question_id = ${ids[0]!}`
    assert.equal(people!.n, 1, "six first requests at once are still one person")
  })

  test("an older answer that arrives late loses", async () => {
    const [id] = (await addQuestions(server.sql, 1, "late")) as [string]
    const ann = person(server.app)
    const now = Date.now()
    await ann.push([[id, 1, now]])
    const late = await ann.push([[id, -1, now - 1000]])
    assert.equal(voteFor(late, id)?.[1], 1, "the reply says what the server has")
    const twice = await ann.push([
      [id, 0, now + 1],
      [id, -1, now + 3],
      [id, 1, now + 2],
    ])
    assert.equal(voteFor(twice, id)?.[1], -1, "the newest in a batch wins, whatever the order")
  })

  test("that goes for a clock that runs fast as well", async () => {
    const [id] = (await addQuestions(server.sql, 1, "fast")) as [string]
    const ann = person(server.app)
    const inAMinute = Date.now() + 60_000
    await ann.push([[id, 1, inAMinute]])
    await ann.push([[id, -1, inAMinute + 5]])
    const late = await ann.push([[id, 1, inAMinute]])
    assert.equal(voteFor(late, id)?.[1], -1)
  })

  test("a clock that is years ahead does not lock anybody out of changing their mind", async () => {
    const [id] = (await addQuestions(server.sql, 1, "clock")) as [string]
    const ann = person(server.app)
    const first = await ann.push([[id, 1, Date.now() + 3 * 365 * 86_400_000]])
    const at = voteFor(first, id)![2]
    assert.ok(at <= Date.now() + 86_400_000, "no more than a day ahead")
    const second = await ann.push([[id, -1, Math.max(Date.now(), at + 1)]])
    assert.equal(voteFor(second, id)?.[1], -1)
  })

  test("nothing is missed when transactions finish out of order", async () => {
    const [slow, fast] = (await addQuestions(server.sql, 2, "order")) as [string, string]
    const watcher = person(server.app)
    await watcher.sync()

    // A slow transaction takes its number first, but a later one commits before it.
    const held = await server.sql.reserve()
    await held`begin`
    await held`update questions set body = 'Slow change to a question' where id = ${slow}`
    await server.sql`update questions set body = 'Fast change to a question' where id = ${fast}`

    // Transaction numbers are shared by every database on the server, so with other tests
    // running a row may come twice. That does no harm. Not at all would.
    const has = (response: SyncResponse, body: string) => response.questions.some((q) => q.body === body)
    const early = await watcher.sync()
    assert.ok(has(early, "Fast change to a question"))
    assert.ok(!has(early, "Slow change to a question"))
    await held`commit`
    held.release()

    assert.ok(has(await watcher.sync(), "Slow change to a question"), "the slow change still arrives")
    await until(async () => (await watcher.sync()).questions.length === 0, "it is quiet again")
  })

  test("hiding a question removes it, and showing it again brings back its tallies", async () => {
    const [id] = (await addQuestions(server.sql, 1, "hide")) as [string]
    const ann = person(server.app)
    await ann.push({ [id]: 1 })
    await server.sql`update questions set status = 'hidden' where id = ${id}`
    // For as long as an older transaction is still going on somewhere, others may come once more as well.
    assert.ok((await ann.sync()).removedQuestions.includes(id))

    const stranger = person(server.app, null)
    const fresh = await stranger.sync()
    assert.ok(!fresh.questions.some((q) => q.id === id) && !statsFor(fresh, id), "newcomers never hear of it")
    assert.deepEqual(fresh.removedQuestions, [])

    const refused = await person(server.app).push({ [id]: 1 })
    assert.equal(voteFor(refused, id), undefined, "nobody can answer a hidden question")

    await server.sql`update questions set status = 'live' where id = ${id}`
    const back = await stranger.sync()
    assert.ok(back.questions.some((q) => q.id === id))
    assert.deepEqual(statsFor(back, id)?.slice(1, 4), [1, 0, 0])
  })

  test("deleting its row takes a question away from everybody too", async () => {
    const [id] = (await addQuestions(server.sql, 1, "wipe")) as [string]
    const ann = person(server.app)
    await ann.push({ [id]: 1 })
    await server.sql`delete from questions where id = ${id}`
    assert.ok((await ann.sync()).removedQuestions.includes(id))
    // It may come more than once, for as long as an older transaction is still going on somewhere.
    await until(async () => (await ann.sync()).removedQuestions.length === 0, "she has heard enough of it")
    assert.deepEqual((await person(server.app, null).sync()).removedQuestions, [], "newcomers never hear of it")
    assert.equal(await countMismatches(server.sql), 0)

    await addQuestions(server.sql, 1, "wipe")
    const back = await ann.sync()
    assert.ok(back.questions.some((q) => q.id === id) && !back.removedQuestions.includes(id), "unless it is put back")
  })

  test("the same goes for a topic", async () => {
    await server.sql`insert into topics (id, parent_id, name) values ('topic-x', 'area', 'Topic X')`
    const ann = person(server.app)
    await ann.sync()
    await server.sql`delete from topics where id = 'topic-x'`
    assert.deepEqual((await ann.sync()).removedTopics, ["topic-x"])
  })

  test("a restart of the database makes browsers start over", async () => {
    const ann = person(server.app)
    await ann.sync()
    await newEpoch(server.sql)
    const response = await ann.sync()
    assert.equal(response.reset, true)
    assert.ok(response.questions.length > 0)
    assert.equal((await ann.sync()).reset, false)
    ann.state.since = Number.MAX_SAFE_INTEGER
    assert.equal((await ann.sync()).reset, true, "a cursor from the future is not trusted")
  })
})

describe("asking questions", () => {
  test("a new question reaches everybody, with its author's answer", async () => {
    const ann = person(server.app)
    const bob = person(server.app)
    await bob.sync()
    const question = newQuestion("  Is  this a\nbrand new question? ")
    const response = await ann.push([[question.id, 1, Date.now()]], [question])
    assert.deepEqual(response.asked, [{ id: question.id, status: "live" }])
    assert.equal(voteFor(response, question.id)?.[1], 1)
    const seen = (await bob.sync()).questions.find((q) => q.id === question.id)
    assert.equal(seen?.body, "Is this a brand new question?")

    const again = await ann.push([], [question])
    assert.deepEqual(again.asked, [{ id: question.id, status: "live" }], "a retry is not a duplicate")
  })

  test("bad questions are refused, with the reason", async () => {
    const ann = person(server.app)
    const problem = async (body: string, topic?: string) =>
      (await ann.push([], [newQuestion(body, topic)])).asked[0]?.problem
    assert.equal(await problem("Hm?"), "short")
    assert.equal(await problem("x".repeat(141)), "long")
    assert.equal(await problem("Is https://example.com/ any good?"), "link")
    for (const address of ["example.com", "Example.AI", "example.de/x", "ex\u00adample.co.uk", "example.museum"]) {
      assert.equal(await problem(`Is ${address} any good to visit?`), "link", address)
    }
    for (const invisible of ["\u3164", "\u2800", "\uffa0", "\u{e0041}", "\u200d", "\u00ad"]) {
      assert.equal(await problem(`Hm?${invisible.repeat(20)}`), "short", "characters that show nothing do not count")
    }
    assert.equal(await problem("😀".repeat(20)), "short", "there are no words in it")
    assert.equal(await problem("Does this have a real topic?", "nowhere"), "topic")
    assert.equal(await problem("Is this one asked twice?"), undefined)
    assert.equal(await problem("is this ONE asked, twice"), "duplicate")
    assert.equal(await problem("Is this\u200d one as\u200bked\ufe0f twice?"), "duplicate", "whatever is hidden in it")
    assert.equal(await problem(`Smile ${"😀".repeat(134)}`), undefined, "an emoji is one character, as Postgres counts")
    for (const fine of [
      "Should schools teach Node.js at 8.30 a.m. or later, e.g. at 9?",
      "Är t.ex. katter smartare än hundar?",
    ]) {
      assert.equal(await problem(fine), undefined, fine)
    }
  })

  test("towers of accents are cut short, and what alphabets need stays", async () => {
    const ann = person(server.app)
    const tower = newQuestion(`Is z${"\u0335".repeat(60)} a letter?`)
    const persian = newQuestion("آیا کتاب\u200cها مهم هستند؟ 👩\u200d👩\u200d👧")
    const { questions } = await ann.push([], [tower, persian])
    const bodyOf = (id: string) => questions.find((q) => q.id === id)?.body
    assert.equal(bodyOf(tower.id), `Is z${"\u0335".repeat(4)} a letter?`)
    assert.equal(bodyOf(persian.id), persian.body)
    assert.equal(tidyBody("Half an emoji \ud83d is none, but 😀 is one."), "Half an emoji is none, but 😀 is one.")
  })

  test("what has been taken down stays down", async () => {
    const first = newQuestion("Should this be taken down?")
    await person(server.app).push([], [first])
    await server.sql`update questions set status = 'hidden' where id = ${first.id}`
    const again = await person(server.app).push([], [newQuestion("SHOULD this be taken down")])
    assert.deepEqual({ ...again.asked[0], id: "" }, { id: "", status: "rejected" })
  })

  test("asking is safe to repeat, even while the first time is still going on", async () => {
    const ann = person(server.app)
    const question = newQuestion("Did this one come in twice at once?")
    const { asked } = await server.sql.begin(async (tx) => {
      await tx`lock table questions in share row exclusive mode`
      const both = Promise.all([ann.push([], [question]), ann.push([], [question])])
      await until(async () => {
        const [row] = await server.sql<{ waiting: number }[]>`
          select count(*)::int as waiting from pg_locks
          where not granted and relation = 'questions'::regclass
            and database = (select oid from pg_database where datname = current_database())`
        return row!.waiting === 2
      }, "both are about to save it")
      return { asked: both }
    })
    for (const response of await asked) assert.deepEqual(response.asked, [{ id: question.id, status: "live" }])
  })

  test("nobody can take over somebody else's question", async () => {
    const question = newQuestion("Who does this question belong to?")
    await person(server.app).push([], [question])
    const thief = await person(server.app).push([], [{ ...question, body: "Mine now, thank you very much" }])
    assert.equal(thief.asked[0]?.status, "rejected")
    const [row] = await server.sql`select body from questions where id = ${question.id}`
    assert.equal(row!.body, "Who does this question belong to?")
  })

  test("twenty a day is enough for one person", async () => {
    const app = server.another()
    const ann = person(app)
    const questions = Array.from({ length: 22 }, (_, i) => newQuestion(`Is number ${i} one too many?`))
    // From several addresses, so that only the limit for each person is in play.
    const asked = [
      ...(await ann.push([], questions.slice(0, 10))).asked,
      ...(await person(server.another(), ann.state.key).push([], questions.slice(10, 20))).asked,
      ...(await person(server.another(), ann.state.key).push([], questions.slice(20))).asked,
    ]
    assert.deepEqual(
      asked.map((a) => a.status),
      [...Array(20).fill("live"), "rejected", "rejected"],
    )
    assert.equal(asked.at(-1)?.problem, "limit")
  })

  test("with review on, only the author sees it until it is approved", async () => {
    const app = server.another({ reviewQuestions: true })
    const ann = person(app)
    const bob = person(app)
    const question = newQuestion("Does somebody check this first?")
    const response = await ann.push([[question.id, 1, Date.now()]], [question])
    assert.deepEqual(response.asked, [{ id: question.id, status: "review" }])
    assert.deepEqual(statsFor(response, question.id)?.slice(1, 4), [1, 0, 0])
    const guess = await bob.push({ [question.id]: -1 })
    assert.ok(!guess.questions.some((q) => q.id === question.id))
    assert.equal(statsFor(guess, question.id), undefined, "somebody who knows its id learns nothing")
    assert.equal(voteFor(guess, question.id), undefined, "and cannot answer it")
    await server.sql`update questions set status = 'live' where id = ${question.id}`
    const approved = await bob.sync()
    assert.ok(approved.questions.some((q) => q.id === question.id))
    assert.deepEqual(statsFor(approved, question.id)?.slice(1, 4), [1, 0, 0])
  })

  test("whoever asked it hears when it is not approved", async () => {
    const app = server.another({ reviewQuestions: true })
    for (const [how, decline] of [
      ["hidden", (id: string) => server.sql`update questions set status = 'hidden' where id = ${id}`],
      ["deleted", (id: string) => server.sql`delete from questions where id = ${id}`],
    ] as const) {
      const ann = person(app)
      const bob = person(app)
      const question = newQuestion(`Will this one simply be ${how} instead?`)
      await ann.push([], [question])
      await bob.sync()
      await decline(question.id)
      const declined = [{ id: question.id, status: "rejected", problem: "declined" }]
      assert.deepEqual((await ann.sync()).asked, declined, how)
      assert.deepEqual((await bob.sync()).asked, [], "and nobody else")
      assert.deepEqual((await ann.push([], [question])).asked, declined, "asking again does not help")
    }
  })
})

describe("identity", () => {
  const cookieOf = (response: Response) => response.headers.get("set-cookie") ?? ""

  test("the cookie alone is enough to be recognised", async () => {
    const [id] = (await addQuestions(server.sql, 1, "cookie")) as [string]
    const ann = person(server.app)
    const pushed = await ann.raw({ epoch: null, since: 0, votesSince: 0, votes: [[id, 1, Date.now()]], questions: [] })
    const cookie = cookieOf(pushed)
    assert.match(cookie, /^cohere_key=[\w-]+; Max-Age=34560000; Path=\/; HttpOnly; SameSite=Lax$/i)

    const forgetful = await server.app.request("/api/sync", {
      headers: { "x-cohere-protocol": "1", cookie: cookie.split(";")[0]! },
    })
    const response = (await forgetful.json()) as SyncResponse
    assert.equal(response.key, ann.state.key, "and the browser gets its key back")
    assert.equal(voteFor(response, id)?.[1], 1)
    assert.equal(cookieOf(forgetful), "", "no need to set it again")
  })

  test("the key alone is enough too, and restores the cookie", async () => {
    const [id] = (await addQuestions(server.sql, 1, "key")) as [string]
    const ann = person(server.app)
    await ann.push({ [id]: -1 })
    const response = await server.app.request("/api/sync", {
      headers: { "x-cohere-protocol": "1", "x-cohere-key": ann.state.key! },
    })
    assert.match(cookieOf(response), new RegExp(`cohere_key=${ann.state.key}`))
  })

  test("a known identity beats a new key made up since", async () => {
    const [id] = (await addQuestions(server.sql, 1, "both")) as [string]
    const ann = person(server.app)
    await ann.push({ [id]: 1 })
    const response = await server.app.request("/api/sync", {
      headers: { "x-cohere-protocol": "1", "x-cohere-key": newKey(), cookie: `cohere_key=${ann.state.key}` },
    })
    assert.equal(((await response.json()) as SyncResponse).key, ann.state.key)
  })

  test("a browser with no key at all is given one when it answers", async () => {
    const [id] = (await addQuestions(server.sql, 1, "nokey")) as [string]
    const response = await person(server.app, null).push({ [id]: 1 })
    assert.match(response.key ?? "", /^[\w-]{32}$/)
  })

  test("the server never stores the key itself", async () => {
    const [id] = (await addQuestions(server.sql, 1, "hash")) as [string]
    const ann = person(server.app)
    await ann.push({ [id]: 1 })
    const hashed = createHash("sha256").update(ann.state.key!).digest("hex")
    const rows = await server.sql`select * from users where key_hash = ${hashed}`
    assert.equal(rows.length, 1)
    assert.ok(!JSON.stringify(rows).includes(ann.state.key!))
  })

  test("the cookie is secure behind https", async () => {
    const [id] = (await addQuestions(server.sql, 1, "https")) as [string]
    const ann = person(server.another({ behindProxy: true }))
    const response = await ann.raw(
      { epoch: null, since: 0, votesSince: 0, votes: [[id, 1, Date.now()]], questions: [] },
      { "x-forwarded-proto": "https", "x-real-ip": "203.0.113.9" },
    )
    assert.match(cookieOf(response), /; Secure/i)
  })

  test("deleting my answers takes them out of every tally", async () => {
    const ids = await addQuestions(server.sql, 3, "forget")
    const ann = person(server.app)
    const bob = person(server.app)
    const question = newQuestion("Will this outlive its author?")
    await ann.push(
      ids.map((id): [string, Choice, number] => [id, 1, Date.now()]),
      [question],
    )
    await bob.push({ [ids[0]!]: -1 })
    const response = await server.app.request("/api/me", {
      method: "DELETE",
      headers: { "x-cohere-protocol": "1", "x-cohere-key": ann.state.key! },
    })
    assert.equal(response.status, 200)
    assert.match(cookieOf(response), /cohere_key=; Max-Age=0/i)
    const seen = await person(server.app, null).sync()
    assert.deepEqual(statsFor(seen, ids[0]!)?.slice(1, 4), [0, 0, 1])
    assert.deepEqual(statsFor(seen, ids[1]!)?.slice(1, 4), [0, 0, 0])
    assert.ok(
      seen.questions.some((q) => q.id === question.id),
      "the question stays, without a name on it",
    )
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("whoever has done that is gone for good, and can begin again as somebody new", async () => {
    const [id] = (await addQuestions(server.sql, 1, "anew")) as [string]
    const send = (key: string | null, cookie: string | null, votes: [string, Choice, number][] = []) =>
      server.app.request(votes.length > 0 ? "/api/push" : "/api/sync", {
        method: votes.length > 0 ? "POST" : "GET",
        headers: {
          "x-cohere-protocol": "1",
          "content-type": "application/json",
          ...(key ? { "x-cohere-key": key } : {}),
          ...(cookie ? { cookie: `cohere_key=${cookie}` } : {}),
        },
        ...(votes.length > 0
          ? { body: JSON.stringify({ epoch: null, since: 0, votesSince: 0, votes, questions: [] }) }
          : {}),
      })
    const [old, fresh] = [newKey(), newKey()]
    assert.equal((await send(old, null, [[id, 1, Date.now()]])).status, 200)
    const headers = { "x-cohere-protocol": "1", "x-cohere-key": old }
    await server.app.request("/api/me", { method: "DELETE", headers })
    assert.equal((await send(old, null)).status, 410)
    assert.equal((await send(old, null, [[id, 1, Date.now()]])).status, 410)

    // The old cookie may still be there, if a late reply has set it again.
    const anew = (await (await send(fresh, old, [[id, -1, Date.now()]])).json()) as SyncResponse
    assert.equal(anew.key, fresh)
    assert.deepEqual(statsFor(anew, id)?.slice(1, 4), [0, 0, 1])
    const unknown = (await (await send(null, old)).json()) as SyncResponse
    assert.equal(unknown.key, null)
    // And an old page may send its answers along with the new cookie.
    assert.equal((await send(old, fresh, [[id, 1, Date.now() + 5]])).status, 410)
    assert.deepEqual(statsFor(await person(server.app, null).sync(), id)?.slice(1, 4), [0, 0, 1])
  })
})

describe("requests that should not work", () => {
  test("without the protocol header, which another site cannot send", async () => {
    for (const [path, init] of [
      ["/api/sync", {}],
      ["/api/push?protocol=1", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }],
      ["/api/me?protocol=1", { method: "DELETE" }],
      ["/api/live", {}],
    ] as const) {
      const response = await server.app.request(path, init)
      assert.equal(response.status, 409, path)
      assert.equal(response.headers.get("access-control-allow-origin"), null)
    }
  })

  test("nonsense is refused politely", async () => {
    const ann = person(server.app)
    assert.equal((await ann.raw("not json")).status, 400)
    assert.equal((await ann.raw({})).status, 400)
    assert.equal((await ann.raw("{}", { "content-type": "text/plain" })).status, 415)
    assert.equal((await ann.raw({ junk: "x".repeat(70_000) })).status, 413)
    const tooMany = Array.from({ length: 201 }, (_, i) => [`seed-${i}`, 1, 0])
    assert.equal((await ann.raw({ epoch: null, since: 0, votesSince: 0, votes: tooMany, questions: [] })).status, 400)
  })

  test("one bad item does not hold up the rest", async () => {
    const [id] = (await addQuestions(server.sql, 1, "mixed")) as [string]
    const ann = person(server.app)
    const votes = [
      [id, 1, Date.now()],
      [id, 7, Date.now()],
      ["../../etc", 1, 1],
      "junk",
      null,
      ["missing-question", 1, 1],
    ]
    const response = await ann.raw({ epoch: null, since: 0, votesSince: 0, votes, questions: [{ id: "bad" }, null] })
    assert.equal(response.status, 200)
    const body = (await response.json()) as SyncResponse
    assert.deepEqual(
      body.votes.map((v) => v[0]),
      [id],
    )
    assert.deepEqual(body.asked, [])
  })

  test("a flood from one address is slowed down, and others are not", async () => {
    const app = server.another({ behindProxy: true })
    const hit = (ip: string) =>
      app.request("/api/sync?since=1", { headers: { "x-cohere-protocol": "2", "x-real-ip": ip } })
    assert.equal((await hit("198.51.100.1")).status, 409, "old pages are told to update before anything else")
    const push = async (ip: string) =>
      app.request("/api/push", {
        method: "POST",
        headers: { "x-cohere-protocol": "1", "content-type": "application/json", "x-real-ip": ip },
        body: "{}",
      })
    const statuses = await Promise.all(Array.from({ length: 3_000 }, () => push("198.51.100.2").then((r) => r.status)))
    const refused = statuses.filter((status) => status === 429).length
    assert.ok(refused >= 500 && refused <= 1_000, `${refused} refused`)
    assert.equal((await push("198.51.100.3")).status, 400)
  })

  test("asking for everything again and again uses up the allowance sooner", async () => {
    let now = 0
    const limit = rateLimit({ burst: 10, perSecond: 1 }, () => now)
    assert.ok(limit.take("ann"))
    limit.charge("ann", 14)
    assert.ok(!limit.take("ann"), "five over")
    now += 5_500
    assert.ok(!limit.take("ann"), "still paying it back")
    now += 1_000
    assert.ok(limit.take("ann"))
    assert.ok(limit.take("bob"), "nobody else has to")
  })

  test("one network is one caller, however many addresses it has", () => {
    assert.equal(network("203.0.113.7"), "203.0.113.7")
    assert.equal(network("::ffff:203.0.113.7"), "203.0.113.7")
    assert.equal(network("2001:db8:0:1::1"), network("2001:DB8:0:1:9:8:7:6"))
    assert.notEqual(network("2001:db8:0:1::1"), network("2001:db8:0:2::1"))
  })
})
