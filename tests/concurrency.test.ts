import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import type { Choice } from "../shared/protocol.ts"
import { addQuestions, countMismatches, person, startServer, type TestServer } from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer({ behindProxy: true }, 20)
  // With only a few questions Postgres reads the whole table, always in the same order, which
  // hides mistakes in the order locks are taken. With thousands it looks each one up.
  await addQuestions(server.sql, 5000, "filler")
  await server.sql`analyze`
})
after(() => server.close())

/** Small, fast and repeatable. */
function random(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test("a crowd answering the same questions at once is counted exactly", async () => {
  const ids = await addQuestions(server.sql, 40, "crowd")
  const next = random(1)
  const people = Array.from({ length: 60 }, () => person(server.app))
  const lastAnswer = new Map<string, Choice>()

  await Promise.all(
    people.map(async (someone, n) => {
      for (let round = 0; round < 4; round++) {
        const batch = [...ids]
          .sort(() => next() - 0.5)
          .slice(0, 5 + Math.floor(next() * 30))
          .map((id): [string, Choice, number] => [id, (Math.floor(next() * 3) - 1) as Choice, Date.now() + round * 10])
        for (const [id, choice] of batch) lastAnswer.set(`${n}/${id}`, choice)
        await someone.push(batch)
      }
    }),
  )

  assert.equal(await countMismatches(server.sql), 0)
  const [totals] = await server.sql`
    select sum(agree)::int as agree, sum(pass)::int as pass, sum(disagree)::int as disagree from question_stats`
  const expected = { agree: 0, pass: 0, disagree: 0 }
  for (const choice of lastAnswer.values()) expected[choice === 1 ? "agree" : choice === 0 ? "pass" : "disagree"]++
  assert.deepEqual({ ...totals }, expected)
})

test("people deleting their answers while others answer never deadlock", async () => {
  const ids = await addQuestions(server.sql, 30, "leave")
  const next = random(2)
  await Promise.all(
    Array.from({ length: 40 }, async (_, n) => {
      let someone = person(server.app)
      for (let round = 0; round < 3; round++) {
        await someone.push(
          [...ids].sort(() => next() - 0.5).map((id): [string, Choice, number] => [id, 1, Date.now() + round]),
        )
        if (n % 2 === 0) {
          const response = await server.app.request("/api/me", {
            method: "DELETE",
            headers: { "x-cohere-protocol": "1", "x-cohere-key": someone.state.key!, "x-real-ip": `192.0.2.${n}` },
          })
          assert.equal(response.status, 200)
          someone = person(server.app)
        }
      }
    }),
  )
  assert.equal(await countMismatches(server.sql), 0)
  const [row] = await server.sql`select agree from question_stats where question_id = ${ids[0]!}`
  assert.equal(row!.agree, 20)
})

test("when somebody deletes everything, nothing that was still on its way is left", async () => {
  const ids = await addQuestions(server.sql, 12, "late")
  const errors: unknown[] = []
  const log = console.error
  console.error = (...args: unknown[]) => errors.push(args)
  try {
    await Promise.all(
      Array.from({ length: 60 }, async (_, n) => {
        const someone = person(server.app)
        const send = (id: string) =>
          someone.raw({ epoch: null, since: 0, votesSince: 0, votes: [[id, 1, Date.now()]], questions: [] })
        // Half of them have never answered anything before.
        if (n % 2 === 0) assert.equal((await send(ids[0]!)).status, 200)
        const forget = () =>
          server.app.request("/api/me", {
            method: "DELETE",
            headers: { ...someone.headers(), "x-real-ip": `192.0.3.${n}` },
          })
        const replies = await Promise.all([...ids.slice(0, 6).map(send), forget(), ...ids.slice(6).map(send)])
        assert.equal(replies[6]!.status, 200)
        assert.equal((await send(ids[0]!)).status, 410)
      }),
    )
  } finally {
    console.error = log
  }
  const [left] = await server.sql`select count(*)::int as votes from votes where question_id = any(${ids}::text[])`
  assert.equal(left!.votes, 0)
  assert.equal(await countMismatches(server.sql), 0)
  assert.ok(!errors.some((each) => String(each).includes("deadlock")), String(errors[0]))
})

test("the tallies and your own answers in a reply are from the same instant", async () => {
  const [id] = (await addQuestions(server.sql, 1, "instant")) as [string]
  const ann = person(server.app)
  const { epoch, cursor } = await ann.sync()
  await ann.push({ [id]: 1 })
  let changing = true
  const change = (async () => {
    let at = Date.now()
    for (let i = 0; i < 150; i++) await ann.push([[id, i % 2 === 0 ? -1 : 1, ++at]])
    changing = false
  })()
  let checked = 0
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (changing) {
        const tab = person(server.app, ann.state.key)
        Object.assign(tab.state, { epoch, since: cursor, votesSince: cursor })
        const { stats, votes } = await tab.sync()
        const [, agree, , disagree] = stats.find((row) => row[0] === id)!
        const choice = votes.find((row) => row[0] === id)![1]
        assert.deepEqual([agree, disagree], choice === 1 ? [1, 0] : [0, 1])
        checked++
      }
    }),
  )
  await change
  assert.ok(checked > 50, `${checked} replies checked`)
})

test("somebody syncing all through the rush ends up with the right tallies", async () => {
  const ids = await addQuestions(server.sql, 20, "rush")
  const watcher = person(server.app, null)
  const seen = new Map<string, number[]>()
  const take = async () => {
    for (const [id, agree, pass, disagree, , rev] of (await watcher.sync()).stats) {
      if ((seen.get(id)?.[3] ?? -1) <= rev) seen.set(id, [agree, pass, disagree, rev])
    }
  }
  let rushing = true
  const watching = (async () => {
    while (rushing) await take()
  })()
  await Promise.all(
    Array.from({ length: 50 }, async () => {
      const someone = person(server.app)
      for (const id of ids) await someone.push({ [id]: 1 })
    }),
  )
  rushing = false
  await watching
  await take()
  for (const id of ids) assert.deepEqual(seen.get(id)?.slice(0, 3), [50, 0, 0], id)
})
