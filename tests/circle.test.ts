import assert from "node:assert/strict"
import { after, afterEach, before, beforeEach, describe, mock, test } from "node:test"
import { createBluesky } from "../server/bluesky.ts"
import { pullShared } from "../server/sync.ts"
import { ENOUGH } from "../shared/people.ts"
import type { Choice } from "../shared/protocol.ts"
import { Circle } from "../src/sync/circle.ts"
import { People } from "../src/sync/people.ts"
import { startBluesky } from "./bluesky.ts"
import { closeAll, offline, online, browser as openBrowser, type Tab } from "./browser.ts"
import {
  addQuestions,
  handleOf,
  newEpoch,
  person,
  type SignedIn,
  signIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

let fake: Awaited<ReturnType<typeof startBluesky>>
let server: TestServer
let one: string
let two: string
before(async () => {
  fake = await startBluesky()
  server = await startServer({ behindProxy: true, bluesky: createBluesky(fake.url, { retryMs: 1 }) })
  ;[one, two] = (await addQuestions(server.sql, 2, "circle")) as [string, string]
})
after(async () => {
  await server.close()
  await fake.close()
})
beforeEach(() => {
  fake.trouble = null
})
afterEach(closeAll)

/** Everybody here is on Bluesky, and what they follow there is known, unless a test says otherwise. */
async function register({ did, id, ready }: SignedIn): Promise<void> {
  await ready
  fake.people.push({ did, handle: handleOf(did), follows: [] })
  await server.sql`update users set follows_at = now() where id = ${id}::bigint`
}
async function somebody(answers: Record<string, Choice | null> = {}) {
  const them = person(server.app)
  await register(them.account!)
  await them.push(answers)
  return { ...them.account!, say: (more: Record<string, Choice | null>) => them.push(more) }
}
async function follow(from: SignedIn, to: SignedIn): Promise<void> {
  fake.people.find(({ did }) => did === from.did)!.follows!.push(to.did)
  await server.sql`insert into follows values (${from.id}::bigint, ${to.did})`
}
/** Somebody's browser, which notes how often it asks for the circle, and for how much of it. */
async function browser() {
  const phone = openBrowser(server.app)
  await register(phone.account)
  const asked: ("all" | "news")[] = []
  let network = online
  phone.state.network = (path, init, go) => {
    if (path.startsWith("/api/circle"))
      asked.push(path.includes("since=0") || !path.includes("epoch=") ? "all" : "news")
    return network(path, init, go)
  }
  const connect = (to: typeof online) => {
    network = to
  }
  /** The server replies to what comes next, but that is only here once it is let go. */
  const hold = async (ask: () => Promise<unknown>) => {
    let [isReplied, isReleased] = [false, false]
    network = async (_path, _init, go) => {
      const response = await go()
      isReplied = true
      await until(() => isReleased, "the reply may arrive")
      return response
    }
    const done = ask()
    network = online
    await until(() => isReplied, "the server has replied")
    return (): Promise<unknown> => {
      isReleased = true
      return done
    }
  }
  return Object.assign(phone, { asked, connect, hold })
}
const all = (agree: number, disagree: number) => ({ agree, disagree, total: agree + disagree })
/** The stream brings what others have answered. */
const hear = async ({ store, engine }: Tab) => engine.receive(await pullShared(server.sql, store.meta.cursor))
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

describe("what the people around you say", () => {
  test("is asked for when the page opens, and is there at once the next time, also offline", async () => {
    const ann = await browser()
    const [friend, fan] = [await somebody({ [one]: 1, [two]: 0 }), await somebody({ [one]: -1 })]
    await follow(ann.account, friend)
    await follow(friend, ann.account)
    await follow(fan, ann.account)
    await ann.engine.flush()
    assert.deepEqual(ann.asked, [], "nobody has asked for it yet")
    assert.deepEqual(ann.store.circle.size, { ready: false, following: 0, followers: 0 })

    await ann.circle.open()
    const { circle } = ann.store
    const size = { ready: true, following: 1, followers: 2 }
    const around = { following: all(1, 0), followers: all(1, 1) }
    assert.deepEqual([circle.size, circle.around(one)], [size, around])
    assert.deepEqual(circle.around(two), { following: null, followers: null }, "that somebody passed is theirs alone")
    assert.deepEqual(circle.around("another"), { following: null, followers: null })
    assert.deepEqual(ann.asked, ["all"])

    ann.connect(offline)
    const later = await ann.visit()
    assert.deepEqual([later.store.circle.size, later.store.circle.around(one)], [size, around])
  })

  test("is asked for again once somebody has answered something, but not all the time", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1 })
    await follow(ann.account, friend)
    await ann.engine.flush()
    await ann.circle.open()
    const opened = Date.now()
    await pause(80)
    assert.deepEqual(ann.asked, ["all"], "nobody has said anything")

    for (const choice of [0, -1, 1, -1] as const) {
      await friend.say({ [one]: choice })
      await hear(ann)
    }
    await until(() => ann.store.circle.around(one).following?.disagree === 1, "the news is here")
    const requests = ann.asked.length
    assert.ok(requests - 1 <= (Date.now() - opened) / 59, "four answers in a row are not four requests")
    assert.ok(!ann.asked.slice(1).includes("all"), String(ann.asked))

    // Nobody looks at the page.
    ann.state.visible = false
    ann.circle.plan()
    await friend.say({ [one]: 1 })
    await hear(ann)
    await pause(80)
    assert.equal(ann.asked.length, requests)
    ann.state.visible = true
    ann.circle.plan()
    await until(() => ann.store.circle.around(one).following?.agree === 1, "it has caught up")
  })

  test("comes in one piece once in a while, because nothing tells when an answer has gone", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1, [two]: 1 })
    await follow(ann.account, friend)
    await ann.engine.flush()
    await ann.circle.open()
    const says = () => [one, two].map((id) => ann.store.circle.around(id).following?.agree ?? null)
    assert.deepEqual(says(), [1, 1])

    await friend.say({ [one]: null, [two]: 0 })
    await hear(ann)
    await until(() => ann.asked.length === 2, "it has asked for the news")
    await pause(20)
    assert.deepEqual(
      [ann.asked, says()],
      [
        ["all", "news"],
        [1, 1],
      ],
      "it is not told",
    )

    ann.state.completeMs = 0
    await friend.say({ [one]: 0 })
    await hear(ann)
    await until(() => ann.store.circle.around(one).following === null, "everything has come again")
    assert.deepEqual(
      [ann.asked, says()],
      [
        ["all", "news", "all"],
        [null, null],
      ],
    )
    const later = await ann.visit()
    assert.deepEqual(later.store.circle.around(one), { following: null, followers: null })
  })

  test("comes in one piece after somebody has come or gone", async () => {
    const ann = await browser()
    const [friend, fan] = [await somebody({ [one]: 1 }), await somebody({ [one]: 1, [two]: 1 })]
    await follow(ann.account, friend)
    await ann.engine.flush()
    await ann.circle.open()
    assert.deepEqual(ann.store.circle.around(two), { following: null, followers: null })

    await follow(fan, ann.account)
    await friend.say({ [one]: -1 })
    await hear(ann)
    await until(() => ann.store.circle.around(two).followers !== null, "what the new one said long ago is here")
    assert.deepEqual(ann.store.circle.around(one), { following: all(0, 1), followers: all(1, 0) })

    // As many as before, but not the same. The fan has deleted everything, and is back with something else to say.
    await server.sql`delete from users where id = ${fan.id}::bigint`
    const again = signIn(server.sql, { did: fan.did })
    await again.ready
    await follow(again, ann.account)
    await person(server.app, again).push({ [one]: -1 })
    await hear(ann)
    await until(() => ann.store.circle.around(two).followers === null, "nothing is left of what they said")
    assert.deepEqual(ann.store.circle.around(one), { following: all(0, 1), followers: all(0, 1) })
    const later = await ann.visit()
    assert.deepEqual(later.store.circle.around(two), { following: null, followers: null })
  })

  test("comes a little later if the server has yet to find out whom you follow", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1 })
    fake.people.find(({ did }) => did === ann.account.did)!.follows = [friend.did]
    await server.sql`update users set follows_at = null where id = ${ann.account.id}::bigint`
    let isBroken = true
    fake.trouble = (what) => (isBroken && what.startsWith("getFollows") ? 500 : undefined)
    const error = console.error
    console.error = () => {}
    try {
      const times: number[] = []
      ann.connect((_path, _init, go) => {
        times.push(Date.now())
        return go()
      })
      await ann.circle.open()
      assert.equal(ann.store.circle.size.ready, false)
      await until(() => times.length === 5, "it has asked a few times")
      const pauses = times.slice(1).map((time, i) => time - times[i]!)
      for (const [i, ms] of pauses.entries()) assert.ok(ms >= 10 * 2 ** i - 1, `${pauses}`)
      isBroken = false
      await until(() => ann.store.circle.size.ready, "the list is there")
      await until(() => ann.store.circle.around(one).following?.agree === 1, "so is what they say")
    } finally {
      console.error = error
    }
    const { length } = ann.asked
    await pause(100)
    assert.equal(ann.asked.length, length, "that was all")
  })

  test("is asked for again after a failure, and never by somebody who is signed out", async () => {
    const ann = await browser()
    await follow(ann.account, await somebody({ [one]: 1 }))
    ann.connect(offline)
    await ann.circle.open()
    await until(() => ann.asked.length > 2, "it keeps trying")
    ann.connect(online)
    await until(() => ann.store.circle.size.ready, "it works again")

    await server.sql`delete from sessions where user_id = ${ann.account.id}::bigint`
    await ann.engine.flush()
    assert.equal(ann.store.connection.signedOut, true)
    ann.asked.length = 0
    ann.circle.plan()
    await pause(80)
    assert.deepEqual(ann.asked, [])
    assert.equal(ann.store.circle.around(one).following?.agree, 1, "what is there stays")
  })

  test("finding out that somebody is signed out works from here, too", async () => {
    const ann = await browser()
    await ann.engine.flush()
    await server.sql`delete from sessions where user_id = ${ann.account.id}::bigint`
    await ann.circle.open()
    await until(() => ann.store.connection.signedOut, "the page knows")
    const { length } = ann.asked
    await pause(80)
    assert.equal(ann.asked.length, length)
  })

  test("comes afresh after a restart of the database", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1 })
    await follow(ann.account, friend)
    await ann.engine.flush()
    await ann.circle.open()
    await newEpoch(server.sql)
    await server.sql`delete from votes where user_id = ${friend.id}::bigint`
    await friend.say({ [two]: 1 })
    await ann.engine.flush()
    await until(() => ann.store.circle.around(two).following !== null, "the news is here")
    assert.equal(ann.store.circle.around(one).following, null, "and nothing of what was before")
  })

  test("is nobody else's, and goes with everything else", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1 })
    await follow(ann.account, friend)
    await ann.engine.flush()
    await ann.circle.open()
    await until(async () => (await ann.saved(ann.store.who))?.circle?.rows.length === 1, "it is saved")
    const bob = signIn(server.sql)
    await register(bob)
    ann.use(bob)
    const his = await ann.visit()
    assert.deepEqual(his.store.circle.size, { ready: false, following: 0, followers: 0 })
    ann.use(signIn(server.sql, ann.account))
    const hers = await ann.visit()
    assert.equal(hers.store.circle.size.following, 1)

    // She deletes everything while a reply is on its way to the other tab.
    const release = await ann.hold(() => hers.circle.open())
    await ann.engine.forget()
    await release()
    assert.equal((await ann.saved(hers.store.who))?.circle, null)
  })
})

describe("the people around you", () => {
  test("are asked for by a screen, and stay on it until there is something newer", async () => {
    const ann = await browser()
    const friend = await somebody({ [one]: 1 })
    await follow(ann.account, friend)
    const setReady = (at: Date | null) =>
      server.sql`update users set follows_at = ${at} where id = ${ann.account.id}::bigint`
    const people = new People(ann.engine)
    assert.deepEqual(people.around.get(), { state: "loading", people: [] })

    // The server does not know yet whom she follows, and it takes a while to find out.
    fake.trouble = () => 503
    const log = mock.method(console, "error", () => {})
    await setReady(null)
    await people.refresh()
    const [state, names] = [() => people.around.get().state, () => people.around.get().people.map(({ did }) => did)]
    assert.deepEqual([state(), names()], ["loading", [friend.did]], "there may be more")
    await until(() => log.mock.callCount() > 0, "it has given up for now")
    log.mock.restore()
    await setReady(new Date())
    await people.refresh()
    assert.deepEqual([state(), names()], ["ready", [friend.did]])

    ann.connect(offline)
    await people.refresh()
    assert.deepEqual([state(), names()], ["offline", [friend.did]])

    // The first of two requests gets its reply last.
    const release = await ann.hold(() => people.refresh())
    const fan = await somebody()
    await follow(fan, ann.account)
    await people.refresh()
    await release()
    assert.deepEqual([state(), names().sort()], ["ready", [fan.did, friend.did].sort()])
  })

  test("are compared with you, and what you have only just said counts as well", async () => {
    const ann = await browser()
    const ids = await addQuestions(server.sql, ENOUGH, "compared")
    const friend = await somebody(Object.fromEntries(ids.map((id) => [id, 1])))
    await follow(ann.account, friend)
    await ann.engine.flush()
    const people = new People(ann.engine)
    const inCommon = () => people.around.get().people.map(({ both, same }) => [both, same])
    await people.refresh()
    assert.deepEqual(inCommon(), [[0, 0]])
    for (const id of ids) ann.engine.answer(id, 1)
    await people.refresh()
    assert.deepEqual(inCommon(), [[ENOUGH, ENOUGH]])

    // If the server has asked for patience, it hears of the next one when it said so, and not before.
    ann.connect(async () => Response.json({ error: "slow down" }, { status: 429, headers: { "Retry-After": "300" } }))
    ann.engine.answer(ids[0]!, -1)
    await ann.engine.flush()
    ann.connect(online)
    await people.refresh()
    assert.deepEqual([inCommon(), ann.store.pending], [[[ENOUGH, ENOUGH]], 1])
  })

  test("can each be looked at, without asking about the same one again and again", async () => {
    const ann = await browser()
    const bob = await somebody({ [one]: 1, [two]: 0 })
    let [now, requests] = [0, 0]
    const count = (network: typeof online): typeof online => {
      return (path, init, go) => {
        // Not the one that finds out whether there is a connection.
        if (path.startsWith("/api/people/")) requests++
        return network(path, init, go)
      }
    }
    ann.connect(count(online))
    const people = new People(ann.engine, () => now)
    const portrait = people.portrait(bob.did)
    assert.deepEqual(portrait.get(), { state: "loading" })
    await Promise.all([people.look(bob.did), people.look(bob.did)])
    assert.equal(portrait.get().state, "ready")
    assert.deepEqual(portrait.get().profile?.answers, [[one, 1]])
    assert.equal(people.portrait(bob.did), portrait)
    await people.look(bob.did)
    assert.equal(requests, 1)

    await bob.say({ [one]: -1 })
    now += 11 * 60_000
    ann.connect(count(offline))
    await people.look(bob.did)
    assert.deepEqual(
      [portrait.get().state, portrait.get().profile?.answers],
      ["ready", [[one, 1]]],
      "better than nothing",
    )
    ann.connect(count(online))
    await people.look(bob.did)
    assert.deepEqual([requests, portrait.get().profile?.answers], [3, [[one, -1]]])

    await server.sql`delete from users where id = ${bob.id}::bigint`
    now += 11 * 60_000
    await people.look(bob.did)
    assert.deepEqual(portrait.get(), { state: "missing" }, "nothing is left of what they said")
    await people.look(bob.did)
    assert.equal(requests, 4)
  })

  test("may be too many, or out of reach", async () => {
    const ann = await browser()
    const bob = await somebody()
    let [now, requests] = [0, 0]
    ann.connect(async () => {
      requests++
      return Response.json({ error: "slow down" }, { status: 429, headers: { "Retry-After": "300" } })
    })
    const people = new People(ann.engine, () => now)
    const state = () => people.portrait(bob.did).get().state
    await people.look(bob.did)
    assert.equal(state(), "limit")
    ann.connect(online)
    now += 299_000
    await people.look(bob.did)
    assert.deepEqual([state(), requests], ["limit", 1], "asking sooner would be of no use")
    now += 2_000
    await people.look(bob.did)
    assert.equal(state(), "ready")

    const eve = await somebody()
    ann.connect(offline)
    await people.look(eve.did)
    assert.equal(people.portrait(eve.did).get().state, "offline")
    ann.connect(online)
    await people.look(eve.did)
    assert.equal(people.portrait(eve.did).get().state, "ready")
  })

  test("tell the page that there is no connection, so that it knows when to ask again", async () => {
    const ann = await browser()
    const bob = await somebody()
    const people = new People(ann.engine)
    const isOnline = () => ann.store.connection.online
    for (const ask of [() => people.look(bob.did), () => people.refresh()]) {
      await ann.engine.flush()
      ann.connect(offline)
      await ask()
      await until(() => !isOnline(), "it has noticed")
      ann.connect(online)
      await until(isOnline, "it is back by itself")
    }

    // One that is not here says nothing about the connection.
    await ann.engine.flush()
    const { requests } = ann.state
    await people.look("did:plc:nobody")
    await pause(30)
    assert.deepEqual([isOnline(), ann.state.requests], [true, requests + 1])
  })

  test("are nothing for a page that is signed out", async () => {
    const ann = await browser()
    const bob = await somebody()
    ann.cookies.clear()
    const nobody = await ann.visit()
    const people = new People(nobody.engine)
    const { requests } = ann.state
    await people.look(bob.did)
    await people.refresh()
    await nobody.circle.open()
    assert.equal(ann.state.requests, requests, "there is no need to ask")
    assert.equal(people.portrait(bob.did).get().state, "offline")
  })
})

test("what stays the same is not drawn again", () => {
  const circle = new Circle()
  const size = { ready: true, following: 1, followers: 1 }
  circle.take({ reset: true, ...size, rows: [["a", 1, 0, 0, 0]] })
  const [around, before] = [circle.around("a"), circle.size]
  let calls = 0
  const stop = circle.watch(() => calls++)
  circle.take({ reset: true, ...size, rows: [["a", 1, 0, 0, 0]] })
  assert.equal(circle.around("a"), around)
  assert.equal(circle.size, before)
  circle.take({ reset: false, ...size, followers: 2, rows: [["a", 1, 0, 1, 0]] })
  assert.notEqual(circle.around("a"), around)
  assert.notEqual(circle.size, before)
  assert.equal(calls, 2)
  stop()
  circle.take({ reset: true, ...size, rows: [] })
  assert.equal(calls, 2)
  assert.deepEqual(circle.around("a"), { following: null, followers: null })
  assert.equal(circle.around("a"), circle.around("b"))
})
