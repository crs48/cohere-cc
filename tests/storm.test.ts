import assert from "node:assert/strict"
import { after, test } from "node:test"
import { pullShared } from "../server/sync.ts"
import type { Choice } from "../shared/protocol.ts"
import { Local } from "../src/sync/local.ts"
import { browser, closeAll, type Network, online, tally } from "./browser.ts"
import { addQuestions, countMismatches, newEpoch, startServer } from "./helpers.ts"

after(closeAll)

/**
 * Twelve people with one or two tabs each answer at random, while requests and replies go
 * missing, tabs are killed and opened, live messages come late or twice, and some of what
 * they bring cannot be saved. Halfway through, the database is restored from a backup that
 * lacks many of the answers. Then everything recovers, and everybody must see exactly what
 * the database says, with their own last answers in it.
 *
 * Timing makes every run different. STORM_SEED=n tries a different storm.
 */
test("many browsers on a terrible network all end up with the same, right numbers", async () => {
  const server = await startServer({ behindProxy: true })
  const { save } = Local.prototype
  try {
    let seed = Number(process.env.STORM_SEED ?? 7)
    const random = () => {
      seed = (seed * 48271) % 2147483647
      return seed / 2147483647
    }
    const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
    const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
    const terrible: Network = async (_path, _init, go) => {
      await sleep(random() * 4)
      if (random() < 0.25) throw new TypeError("never arrived")
      const response = await go()
      await sleep(random() * 4)
      if (random() < 0.25) throw new TypeError("the reply was lost")
      return response
    }

    Local.prototype.save = async function (patch) {
      return random() > 0.1 && (await save.call(this, patch))
    }

    const ids = await addQuestions(server.sql, 12, "storm")
    const crowd = Array.from({ length: 12 }, () => {
      const person = browser(server.app, terrible)
      return { ...person, tabs: [{ store: person.store, engine: person.engine, close: person.close }] }
    })
    const wanted = crowd.map(() => new Map<string, Choice>())

    for (let round = 0; round < 25; round++) {
      await Promise.all(
        crowd.map(async ({ tabs, visit }, n) => {
          const { store, engine } = pick(tabs)
          const id = pick(ids)
          const choice = pick<Choice>([-1, 0, 1])
          engine.answer(id, choice)
          wanted[n]!.set(id, choice)
          assert.equal(store.view(id).choice, choice)
          if (random() < 0.5) await engine.flush()
          if (random() < 0.3) {
            // The stream repeats itself now and then, and sometimes skips ahead.
            const since = store.meta.cursor + Math.floor(random() * 8) - 5
            engine.receive(await pullShared(server.sql, Math.max(1, since)))
          }
          if (random() < 0.15) tabs.push(await visit())
          if (random() < 0.1 || tabs.length > 2) {
            const [closed] = tabs.splice(Math.floor(random() * tabs.length), 1)
            closed!.close()
            if (tabs.length === 0) tabs.push(await visit())
          }
        }),
      )
      if (round === 15) {
        await server.sql.begin(async (tx) => {
          await tx`lock table votes, question_stats in share row exclusive mode`
          await tx`delete from votes where random() < 0.4`
          await newEpoch(tx)
        })
      }
      // Nobody answers in two tabs within the same millisecond.
      await sleep(2)
    }

    // The tabs that are still open keep going for a moment. Then everything is reopened, so
    // that this checks what each browser saved, too.
    for (const { state } of crowd) state.network = online
    Local.prototype.save = save
    await Promise.all(crowd.flatMap(({ tabs }) => tabs.map((tab) => tab.engine.flush())))
    for (const { tabs } of crowd) for (const tab of tabs) tab.close()
    const final = await Promise.all(crowd.map((person) => person.visit()))
    for (const { engine } of final) await engine.flush()
    for (const { engine } of final) await engine.flush()

    assert.equal(await countMismatches(server.sql), 0)
    const truth = await server.sql<{ id: string; agree: number; pass: number; disagree: number }[]>`
      select question_id as id, agree, pass, disagree from question_stats`
    for (const [n, { store }] of final.entries()) {
      assert.equal(store.pending, 0)
      for (const { id, ...counts } of truth) {
        assert.deepEqual(tally(store, id), { choice: wanted[n]!.get(id) ?? null, ...counts }, `browser ${n}, ${id}`)
      }
    }
  } finally {
    Local.prototype.save = save
    await server.close()
  }
})
