import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import type { Choice } from "../shared/protocol.ts"
import {
  addQuestions,
  countMismatches,
  heldUp,
  person,
  said,
  signIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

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

/** Any answer, or anything between a little and a lot. */
const oneOf = (next: () => number) => (Math.floor(next() * 3) - 1) as Choice

test("a crowd answering the same questions at once is counted exactly", async () => {
  const ids = await addQuestions(server.sql, 40, "crowd")
  const next = random(1)
  const people = Array.from({ length: 60 }, () => person(server.app))
  const lastAnswer = new Map<string, Choice | null>()

  await Promise.all(
    people.map(async (someone, n) => {
      for (let round = 0; round < 4; round++) {
        const batch = [...ids]
          .sort(() => next() - 0.5)
          .slice(0, 5 + Math.floor(next() * 30))
          .map((id) => said(id, oneOf(next), Date.now() + round * 10, oneOf(next), next() < 0.2))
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
        await someone.push([...ids].sort(() => next() - 0.5).map((id) => said(id, 1, Date.now() + round)))
        if (n % 2 === 0) {
          assert.equal((await someone.forget()).status, 200)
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
  // They have all the questions already, or the server would be busy with nothing but sending them.
  const { epoch, cursor } = await person(server.app).sync()
  const errors: unknown[] = []
  const log = console.error
  console.error = (...args: unknown[]) => errors.push(args)
  try {
    await Promise.all(
      Array.from({ length: 30 }, async (_, n) => {
        const someone = person(server.app)
        const send = (id: string) =>
          someone.raw({ epoch, since: cursor, votesSince: cursor, votes: [[id, 1, Date.now()]], questions: [] })
        // Half of them have never answered anything before.
        if (n % 2 === 0) assert.equal((await send(ids[0]!)).status, 200)
        const replies = await Promise.all([...ids.slice(0, 6).map(send), someone.forget(), ...ids.slice(6).map(send)])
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

test("somebody can delete everything while another device of theirs is changing old answers", async () => {
  const [one, two] = (await addQuestions(server.sql, 2, "both")) as [string, string]
  const ann = person(server.app)
  await ann.push({ [one]: 1, [two]: 1 })
  const phone = person(server.app, signIn(server.sql, ann.account!))
  await phone.sync()
  const { sent, deleted } = await server.sql.begin(async (tx) => {
    // This is as far as the phone gets for now: it has changed the first, and not yet the second.
    await tx`select from votes where question_id = ${two} for update`
    const sent = phone.push({ [one]: -1, [two]: -1 })
    await until(async () => (await heldUp(server.sql)) === 1, "the phone is half way")
    const deleted = ann.forget()
    await until(async () => (await heldUp(server.sql)) === 2, "everything is about to be deleted")
    return { sent, deleted }
  })
  const [first, last] = await Promise.allSettled([sent, deleted])
  assert.equal(first.status, "fulfilled", String((first as PromiseRejectedResult).reason))
  assert.equal(last.status === "fulfilled" && last.value.status, 200)
  assert.equal((await server.sql`select from votes where question_id in (${one}, ${two})`).length, 0)
  assert.equal(await countMismatches(server.sql), 0)
})

test("the tallies and your own answers in a reply are from the same instant", async () => {
  const [id] = (await addQuestions(server.sql, 1, "instant")) as [string]
  const ann = person(server.app)
  const { epoch, cursor } = await ann.sync()
  await ann.push({ [id]: 1 })
  let changing = true
  const change = (async () => {
    let at = Date.now()
    for (let i = 0; i < 150; i++) await ann.push([said(id, i % 2 === 0 ? -1 : 1, ++at)])
    changing = false
  })()
  let checked = 0
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (changing) {
        const tab = person(server.app, ann.account)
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
