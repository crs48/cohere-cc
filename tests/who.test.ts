import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { after, afterEach, before, describe, test } from "node:test"
import type { Hono } from "hono"
import {
  type Choice,
  OLD_KEY_HEADER,
  PROTOCOL,
  PROTOCOL_HEADER,
  type SyncResponse,
  type VoteRow,
  WHO_COOKIE,
  WHO_HEADER,
  whoIs,
} from "../shared/protocol.ts"
import { whoIn } from "../src/sync/who.ts"
import { browser, closeAll, offline, online, type Tab, tally } from "./browser.ts"
import {
  addQuestions,
  atAnotherTime,
  countMismatches,
  handleOf,
  newDid,
  newEpoch,
  newKey,
  newQuestion,
  person,
  said,
  signIn,
  startServer,
  type TestServer,
  until,
} from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer({ behindProxy: true })
})
afterEach(closeAll)
after(() => server.close())

interface Asking {
  /** Whom the page says it belongs to. */
  who?: string | null
  cookie?: string | null
  votes?: VoteRow[]
  headers?: Record<string, string>
  app?: Hono
}
/** A request the way a page sends it, except that everything about it can be wrong. */
function request(method: string, path: string, { who, cookie, votes, headers, app = server.app }: Asking = {}) {
  return app.request(path, {
    method,
    headers: {
      [PROTOCOL_HEADER]: String(PROTOCOL),
      "content-type": "application/json",
      ...(who && { [WHO_HEADER]: who }),
      ...(cookie && { cookie }),
      ...headers,
    },
    ...(method === "POST" && {
      body: JSON.stringify({ epoch: null, since: 0, votesSince: 0, votes: votes ?? [], questions: [] }),
    }),
  })
}
const isCleared = (response: Response) => {
  const cookies = response.headers.getSetCookie()
  return ["session", WHO_COOKIE].every((name) => cookies.some((each) => each.startsWith(`${name}=; Max-Age=0; Path=/`)))
}
const answersBy = async (did: string) =>
  (await server.sql<{ choice: Choice }[]>`select choice from votes join users on id = user_id where did = ${did}`).map(
    (row) => row.choice,
  )
const voteOn = ({ votes }: SyncResponse, id: string) => votes.find((row) => row[0] === id)?.[1]

describe("a page and whoever is signed in", () => {
  test("nothing is served or saved unless the two agree", async () => {
    const [id] = (await addQuestions(server.sql, 1, "table")) as [string]
    const [ann, bob, old] = [signIn(server.sql), signIn(server.sql), signIn(server.sql)]
    await Promise.all([ann.ready, bob.ready])
    // Somebody has deleted everything, and has signed in again.
    assert.equal((await person(server.app, old).forget()).status, 200)
    const again = signIn(server.sql, { did: old.did })
    await again.ready

    const made = "session=somethingMadeUp"
    for (const [what, who, cookie, status, error, clears] of [
      ["nobody, for nobody", null, null, 200],
      ["nobody, and a session that is long over", null, made, 200],
      ["a page for nobody, and Ann is signed in", null, ann.cookie, 403, "somebody else", false],
      ["a page of Bob's, and Ann is signed in", bob.who, ann.cookie, 403, "somebody else", false],
      ["a page for nobody in particular, and Ann is signed in", "ann", ann.cookie, 403, "somebody else", false],
      ["Ann's page, and Ann", ann.who, ann.cookie, 200],
      ["a page from before they deleted everything", old.who, again.cookie, 410, "forgotten", false],
      ["the same without a session", old.who, null, 410, "forgotten", true],
      ["the same with the old session", old.who, old.cookie, 410, "forgotten", true],
      ["Ann's page, and nobody", ann.who, null, 401, "signed out", true],
      ["Ann's page, and a session that is long over", ann.who, made, 401, "signed out", true],
      ["Ann's name in the cookie that pages can write", ann.who, `cohere_who=${ann.who}`, 401, "signed out", true],
      ["a page for nobody in particular", "ann", null, 401, "signed out", true],
    ] as const) {
      const votes = [said(id, 1)]
      const visitor = status === 200 && who === null
      for (const [method, path, expected] of [
        ["GET", "/api/sync", status],
        ["POST", "/api/push", visitor ? 401 : status],
        // Whoever may do this one must not do it yet.
        ...(who === ann.who && status === 200 ? [] : [["DELETE", "/api/me", visitor ? 401 : status] as const]),
      ] as const) {
        const response = await request(method, path, { who, cookie, votes })
        assert.equal(response.status, expected, `${method} ${path}: ${what}`)
        const body = await response.json()
        if (expected === 200) {
          assert.equal(body.me && whoIs(body.me), who, what)
          assert.equal(body.votes.length > 0, method === "POST", what)
        } else if (visitor) assert.deepEqual(body, { error: "signed out" }, what)
        else {
          assert.deepEqual(body, { error }, what)
          assert.equal(isCleared(response), clears, what)
        }
      }
    }
    const rows = await server.sql<{ did: string }[]>`
      select did from votes join users on users.id = user_id where question_id = ${id}`
    assert.deepEqual([...rows], [{ did: ann.did }], "all of that has left one answer")
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("a visitor who has nothing to say may say so", async () => {
    const reply = (await (await request("POST", "/api/push")).json()) as SyncResponse
    assert.deepEqual([reply.me, reply.votes, reply.reset], [null, [], true])
  })

  test("signing out is for this browser only", async () => {
    const [id] = (await addQuestions(server.sql, 1, "out")) as [string]
    const phone = person(server.app)
    const laptop = person(server.app, signIn(server.sql, phone.account!))
    await phone.push({ [id]: 1 })
    const { who, cookie } = phone.account!
    const response = await request("POST", "/api/signout", { who, cookie })
    assert.equal(response.status, 200)
    assert.ok(isCleared(response))
    assert.equal((await request("GET", "/api/sync", { who, cookie })).status, 401, "a copy of the cookie is worthless")
    assert.equal(voteOn(await laptop.sync(), id), 1)
    assert.equal((await request("POST", "/api/signout")).status, 200, "nobody can do it as well")
  })
})

describe("the cookies", () => {
  const SESSION = /^session=[\w-]{43}; Max-Age=34560000; Path=\/; HttpOnly; SameSite=Lax$/
  const WHO = /^cohere_who=did%3Aplc%3A[a-z2-7]{24}%23\d+; Max-Age=34560000; Path=\/; SameSite=Lax$/
  const age = (id: string) =>
    server.sql`update sessions set seen_at = now() - interval '25 hours' where user_id = ${id}::bigint`

  test("are set again once a day, so that nobody who comes back is ever signed out", async () => {
    const { id, who, cookie, ready } = signIn(server.sql)
    await ready
    const cookies = async () => (await request("GET", "/api/sync", { who, cookie })).headers.getSetCookie()
    assert.deepEqual(await cookies(), [])
    await age(id)
    const [session, readable, ...others] = await cookies()
    assert.match(session!, SESSION)
    assert.match(readable!, WHO)
    assert.equal(`${session!.split(";")[0]}; ${readable!.split(";")[0]}`, cookie, "they are the same ones")
    assert.deepEqual(others, [])
    assert.deepEqual(await cookies(), [], "that is enough for today")
  })

  test("belong to this site alone where there is https", async () => {
    const { id, who, cookie, ready } = signIn(server.sql)
    await ready
    await age(id)
    const headers = { "x-forwarded-proto": "https" }
    const host = cookie.replace("session=", "__Host-session=")
    const set = (await request("GET", "/api/sync", { who, cookie: host, headers })).headers.getSetCookie()
    assert.match(set[0]!, /^__Host-session=[\w-]{43}; Max-Age=34560000; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
    assert.match(set[1]!, /^cohere_who=[\w%]+; Max-Age=34560000; Path=\/; Secure; SameSite=Lax$/)
    const other = await request("GET", "/api/sync", { who, cookie, headers })
    assert.equal(other.status, 401, "one that another site can have set does not count")
    assert.deepEqual(other.headers.getSetCookie(), [
      "__Host-session=; Max-Age=0; Path=/; Secure",
      "cohere_who=; Max-Age=0; Path=/; Secure",
    ])
  })

  test("come back as a pair if a browser has lost the one that pages read", async () => {
    const { who, cookie, ready } = signIn(server.sql)
    await ready
    const response = await request("GET", "/api/sync", { cookie: cookie.split("; ")[0]! })
    assert.equal(response.status, 403, "the page knows of nobody, so it loads again")
    assert.ok(response.headers.getSetCookie().some((each) => each.startsWith(`cohere_who=${encodeURIComponent(who)};`)))
  })

  test("stay if the database fails before anybody knows whose they are", async () => {
    const page = { who: signIn(server.sql).who, cookie: "session=somethingMadeUp" }
    await server.sql`alter table forgotten rename to lost`
    try {
      const response = await request("GET", "/api/sync", page)
      assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }])
      assert.deepEqual(response.headers.getSetCookie(), [])
      assert.equal(response.headers.get("cache-control"), "no-store")
    } finally {
      await server.sql`alter table lost rename to forgotten`
    }
    assert.ok(isCleared(await request("GET", "/api/sync", page)))
  })

  test("are not in the database", async () => {
    const { id, cookie, ready } = signIn(server.sql)
    await ready
    const token = cookie.match(/^session=([^;]+)/)![1]!
    const rows = await server.sql`select * from sessions where user_id = ${id}::bigint`
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.token_hash, createHash("sha256").update(token).digest("hex"))
    assert.ok(!JSON.stringify(rows).includes(token))
  })
})

describe("one account", () => {
  test("has the same answers on every device", async () => {
    const [id, other] = (await addQuestions(server.sql, 2, "devices")) as [string, string]
    const phone = person(server.app)
    const laptop = person(server.app, signIn(server.sql, phone.account!))
    await laptop.sync()
    await phone.push({ [id]: 1 })
    assert.equal(voteOn(await laptop.push({ [other]: -1 }), id), 1)
    assert.equal(voteOn(await phone.sync(), other), -1)
    const changed = await laptop.push([said(id, -1, Date.now() + 5)])
    assert.deepEqual(changed.stats.find((row) => row[0] === id)?.slice(1, 4), [0, 0, 1], "they are still one person")
    assert.equal((await answersBy(phone.account!.did)).length, 2)
  })

  test("deletes everything on all of them at once", async () => {
    const ids = await addQuestions(server.sql, 3, "forget")
    const ann = person(server.app)
    const laptop = person(server.app, signIn(server.sql, ann.account!))
    const bob = person(server.app)
    const question = newQuestion("Will this outlive its author?")
    await ann.push(
      ids.map((id) => said(id, 1)),
      [question],
    )
    await laptop.sync()
    await bob.push({ [ids[0]!]: -1 })
    const response = await ann.forget()
    assert.equal(response.status, 200)
    assert.ok(isCleared(response))

    const seen = await person(server.app, null).sync()
    const totalOf = (id: string) => seen.stats.find((row) => row[0] === id)?.slice(1, 4)
    assert.deepEqual(totalOf(ids[0]!), [0, 0, 1])
    assert.deepEqual(totalOf(ids[1]!), [0, 0, 0])
    assert.ok(
      seen.questions.some((q) => q.id === question.id),
      "the question stays, without a name on it",
    )
    const [left] = await server.sql`select count(*)::int as sessions from sessions where user_id = ${ann.account!.id}`
    assert.equal(left!.sessions, 0)

    const { who, cookie } = laptop.account!
    const late = await request("POST", "/api/push", { who, cookie, votes: [said(ids[1]!, 1, Date.now() + 9)] })
    assert.equal(late.status, 410, "the laptop hears of it as soon as it says something")
    assert.ok(isCleared(late))
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("begins with nothing when it comes back, and hears no more of what it was", async () => {
    const [id] = (await addQuestions(server.sql, 1, "anew")) as [string]
    const old = person(server.app)
    await old.push({ [id]: 1 })
    await old.forget()
    const anew = person(server.app, signIn(server.sql, { did: old.account!.did }))
    assert.deepEqual((await anew.sync()).votes, [])
    await anew.push({ [id]: -1 })
    // A page that is still open from before, in the same browser.
    const { who } = old.account!
    const votes = [said(id, 1, Date.now() + 5)]
    assert.equal((await request("POST", "/api/push", { who, cookie: anew.account!.cookie, votes })).status, 410)
    assert.deepEqual(await answersBy(old.account!.did), [-1])
  })
})

describe("on two devices", () => {
  /** A second browser of theirs, once its page has caught up. */
  async function another(first: ReturnType<typeof browser>): Promise<ReturnType<typeof browser> & { page: Tab }> {
    const second = browser(server.app)
    second.use(signIn(server.sql, first.account))
    const page = await second.visit()
    await page.engine.flush()
    return Object.assign(second, { page })
  }

  test("one account has the same answers, and the newest word wins", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "both")) as [string, string]
    const phone = browser(server.app)
    const laptop = await another(phone)
    laptop.state.network = offline
    laptop.page.engine.answer(one, 1)
    laptop.page.engine.answer(two, 1)
    await until(() => Date.now() > laptop.page.store.votes.get(two)!.at, "it is later")
    phone.engine.answer(one, -1)
    await phone.engine.flush()
    laptop.state.network = online
    await laptop.page.engine.flush()
    await phone.engine.flush()
    for (const { store } of [phone, laptop.page]) {
      assert.deepEqual(tally(store, one), { choice: -1, agree: 0, pass: 0, disagree: 1 })
      assert.deepEqual(tally(store, two), { choice: 1, agree: 1, pass: 0, disagree: 0 })
      assert.equal(store.pending, 0)
    }
  })

  test("a clock that is far ahead does not have the last word for good", async () => {
    const [id] = (await addQuestions(server.sql, 1, "ahead")) as [string]
    const phone = browser(server.app)
    const tab = await phone.visit()
    await Promise.all([phone.engine.flush(), tab.engine.flush()])
    const laptop = await another(phone)
    atAnotherTime(48 * 3_600_000, () => phone.engine.answer(id, 1))
    await until(() => tab.store.isAnswered(id), "the other tab has heard")
    await phone.engine.flush()
    // The server has set the time back, and everybody here takes that for the same answer.
    await until(() => tab.store.pending === 0, "the other tab knows it has been sent")
    assert.deepEqual([phone.store.pending, (await phone.visit()).store.pending], [0, 0])

    await laptop.page.engine.flush()
    assert.equal(laptop.page.engine.answer(id, -1), true)
    await laptop.page.engine.flush()
    for (const restart of [false, true]) {
      if (restart) await newEpoch(server.sql)
      for (const { engine } of [phone, laptop.page, tab]) await engine.flush()
      for (const { store } of [phone, laptop.page, tab, await phone.visit()])
        assert.deepEqual(tally(store, id), { choice: -1, agree: 0, pass: 0, disagree: 1 }, `restart: ${restart}`)
    }
    assert.deepEqual(await answersBy(phone.account.did), [-1])
  })

  test("the newest word wins, also if a backup is restored that has the same one from earlier", async () => {
    const [id] = (await addQuestions(server.sql, 1, "earlier")) as [string]
    const laptop = browser(server.app)
    laptop.engine.answer(id, 1)
    await laptop.engine.flush()
    const [backup] = await server.sql`
      select user_id, question_id, choice, answered_at from votes where question_id = ${id}`
    // On her phone she takes it back, and in the end she agrees again.
    const phone = await another(laptop)
    phone.page.engine.takeBack(id)
    await phone.page.engine.flush()
    await laptop.engine.flush()
    laptop.engine.answer(id, 1)
    await laptop.engine.flush()

    await server.sql`delete from votes where question_id = ${id}`
    await server.sql`insert into votes ${server.sql(backup!)}`
    await newEpoch(server.sql)
    for (const { engine } of [laptop, phone.page, laptop, phone.page]) await engine.flush()
    for (const { store } of [laptop, phone.page])
      assert.deepEqual(tally(store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    assert.deepEqual(await answersBy(laptop.account.did), [1])
  })

  test("deleting everything on one clears the other one", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "wipe")) as [string, string]
    const phone = browser(server.app)
    phone.engine.answer(one, 1)
    await phone.engine.flush()
    const [open, asleep] = [await another(phone), await another(phone)]
    assert.equal(open.page.store.isAnswered(one), true)
    asleep.state.network = offline
    asleep.page.engine.answer(two, 1)
    asleep.page.close()
    await phone.engine.forget()

    await open.page.engine.flush()
    await until(() => open.page.forgotten, "it has cleared everything away")
    assert.equal(String(open.cookies), "")
    const left = await open.saved(phone.store.who)
    assert.deepEqual([left?.who, left?.votes, left?.questions], [null, [], []])

    // The other one has slept through it, and has something from before that it could never send.
    assert.equal((await asleep.saved(phone.store.who))?.votes.length, 2)
    asleep.state.network = online
    asleep.use(signIn(server.sql, { did: phone.account.did }))
    const later = await asleep.visit()
    assert.deepEqual([later.store.votes.size, later.store.questions.size], [0, 0])
    await later.engine.flush()
    assert.deepEqual([later.store.votes.size, await answersBy(phone.account.did)], [0, []])
    assert.deepEqual((await asleep.saved(later.store.who))?.votes, [])
    assert.equal(await countMismatches(server.sql), 0)
  })
})

describe("in one browser", () => {
  test("Alice's answers never become Bob's, whoever is signed in", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "shared")) as [string, string]
    const alice = browser(server.app)
    alice.engine.answer(one, 1)
    await alice.engine.flush()

    // Bob signs in on another tab, and Alice's page is still open, with something that it has yet to send.
    alice.engine.answer(two, 1)
    const bob = signIn(server.sql)
    alice.use(bob)
    await alice.engine.flush()
    assert.equal(alice.store.pending, 1, "it has not gone anywhere")
    assert.equal(alice.misplaced, 1, "and her page makes room for his")
    assert.deepEqual(alice.store.connection, { online: true, caughtUp: true, signedOut: false })
    const his = await alice.visit()
    assert.equal(his.store.who, bob.who)
    for (const restart of [false, true]) {
      if (restart) await newEpoch(server.sql)
      await his.engine.flush()
      await alice.engine.flush()
      assert.deepEqual([his.store.votes.size, await answersBy(bob.did)], [0, []])
    }
    his.engine.answer(two, -1)
    await his.engine.flush()
    alice.close()
    his.close()

    alice.use(signIn(server.sql, alice.account))
    const hers = await alice.visit()
    assert.deepEqual([hers.store.votes.size, hers.store.pending], [2, 1], "she finds everything as she left it")
    await hers.engine.flush()
    assert.deepEqual(tally(hers.store, one), { choice: 1, agree: 1, pass: 0, disagree: 0 })
    assert.deepEqual(tally(hers.store, two), { choice: 1, agree: 1, pass: 0, disagree: 1 })
    assert.deepEqual([await answersBy(alice.account.did), await answersBy(bob.did)], [[1, 1], [-1]])
  })

  test("whoever is signed out keeps what they have answered, and it goes out when they are back", async () => {
    const [id] = (await addQuestions(server.sql, 1, "session")) as [string]
    const ann = browser(server.app)
    await ann.engine.flush()
    await server.sql`delete from sessions where user_id = ${ann.account.id}::bigint`
    ann.engine.answer(id, 1)
    await ann.engine.flush()
    assert.deepEqual([ann.store.pending, ann.forgotten, ann.misplaced], [1, false, 0])
    assert.deepEqual(ann.store.connection, { online: true, caughtUp: true, signedOut: true })
    assert.equal(String(ann.cookies), "", "the next page is nobody's")
    ann.state.requests = 0
    // There is no telling who says this. If it was her, she has to sign in first.
    assert.equal(ann.engine.answer(id, -1), false)
    assert.equal(ann.engine.takeBack(id), false)
    assert.equal(ann.engine.ask(newQuestion("Can somebody who is signed out ask this?")), false)
    ann.engine.sync()
    ann.engine.farewell()
    await new Promise((done) => setTimeout(done, 30))
    assert.equal(ann.state.requests, 0, "it asks nothing more, but the answers are kept")
    assert.deepEqual([ann.store.view(id).choice, ann.store.pending], [1, 1])
    assert.equal(ann.misplaced, 0, "it is still the page to sign in again from")
    ann.close()

    const visitor = await ann.visit()
    assert.deepEqual([visitor.store.who, visitor.store.votes.size], [null, 0])
    ann.use(signIn(server.sql, ann.account))
    const later = await ann.visit()
    await later.engine.flush()
    assert.deepEqual(tally(later.store, id), { choice: 1, agree: 1, pass: 0, disagree: 0 })
  })

  test("a window that was left open takes nothing from whoever comes after her", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "window")) as [string, string]
    const ann = browser(server.app)
    ann.engine.answer(one, 1)
    await ann.engine.flush()
    const window = await ann.visit()
    const bob = signIn(server.sql)
    for (const [who, next] of [
      ["nobody", () => ann.cookies.clear()],
      ["Bob", () => ann.use(bob)],
    ] as const) {
      next()
      const before = window.misplaced
      assert.equal(window.engine.answer(two, -1), false, who)
      assert.equal(window.engine.answer(one, -1), false, who)
      assert.equal(window.engine.takeBack(one), false, who)
      assert.equal(window.engine.ask(newQuestion(`Who asks this in the end, if not ${who}?`)), false, who)
      await assert.rejects(window.engine.takeOver([said(two, 1, 1)]), /not theirs/, who)
      assert.equal(window.misplaced, before + 5, "each time, it makes room for a page of theirs")
      assert.deepEqual([window.store.pending, window.store.votes.size], [0, 1], who)
    }
    ann.close()
    window.close()

    ann.use(signIn(server.sql, ann.account))
    const hers = await ann.visit()
    await hers.engine.flush()
    assert.deepEqual([hers.store.votes.size, await answersBy(ann.account.did)], [1, [1]])
    assert.deepEqual(await answersBy(bob.did), [])
  })

  test("a page of nobody's makes room as well, once somebody has signed in on another tab", async () => {
    const [id] = (await addQuestions(server.sql, 1, "visitor")) as [string]
    const ann = browser(server.app)
    ann.cookies.clear()
    const visitor = await ann.visit()
    assert.deepEqual([visitor.engine.answer(id, 1), visitor.misplaced], [false, 0])
    ann.use(ann.account)
    assert.deepEqual([visitor.engine.answer(id, 1), visitor.misplaced], [false, 1])
  })

  test("a page that is signed out lets go of everything if another one deletes it", async () => {
    const [id] = (await addQuestions(server.sql, 1, "late")) as [string]
    const ann = browser(server.app)
    ann.engine.answer(id, 1)
    await ann.engine.flush()
    await server.sql`delete from sessions where user_id = ${ann.account.id}::bigint`
    await ann.engine.flush()
    assert.equal(ann.store.connection.signedOut, true)
    ann.use(signIn(server.sql, ann.account))
    const other = await ann.visit()
    await other.engine.forget()
    await until(() => ann.forgotten, "it has heard")
    assert.deepEqual((await ann.saved(ann.store.who))?.votes, [])
  })

  test("a page knows whose it is, also without a connection", async () => {
    const ann = browser(server.app)
    const { did, id } = ann.account
    const named = (handle: string, name: string | null = null) => ({ did, id, handle, name, avatar: null })
    assert.deepEqual(ann.store.me, named(did), "as long as nobody has told it more")
    await ann.engine.flush()
    const { me } = ann.store
    assert.deepEqual(me, named(handleOf(did)))

    let news = 0
    ann.store.watch("me", () => news++)
    await ann.engine.flush()
    assert.equal(ann.store.me, me, "what is the same is not drawn again")
    await server.sql`update users set name = 'Ann' where did = ${did}`
    await ann.engine.flush()
    assert.deepEqual([news, ann.store.me], [1, named(handleOf(did), "Ann")])
    ann.state.network = offline
    assert.deepEqual((await ann.visit()).store.me, named(handleOf(did), "Ann"))

    ann.cookies.clear()
    ann.state.network = online
    const visitor = await ann.visit()
    await visitor.engine.flush()
    assert.equal(visitor.store.me, null)
  })

  test("questions that came with a page for somebody else stay out of this one", async () => {
    const ann = browser(server.app)
    const bob = person(server.app)
    const [id] = (await addQuestions(server.sql, 1, "mixed")) as [string]
    await bob.push({ [id]: 1 })
    bob.state.epoch = null
    for (const snapshot of [await bob.sync(), await person(server.app, null).sync()]) {
      const page = await ann.visit()
      await page.engine.load(snapshot)
      assert.deepEqual([page.store.meta.epoch, page.store.questions.size, page.store.votes.size], [null, 0, 0])
    }
    await ann.engine.load(await person(server.app, ann.account).sync())
    assert.ok(ann.store.questions.has(id))
  })

  test("the cookie that pages can read is not taken at its word", () => {
    const did = newDid()
    for (const [cookies, who] of [
      [`cohere_who=${encodeURIComponent(`${did}#12`)}`, `${did}#12`],
      ["a=b; cohere_who=did%3Aweb%3Aann.example%253A8080%231; c=d", "did:web:ann.example%3A8080#1"],
      ["", null],
      ["not_cohere_who=did%3Aplc%3Aabc%231", null],
      ["cohere_who=", null],
      ["cohere_who=%", null],
      ["cohere_who=ann", null],
      [`cohere_who=${encodeURIComponent(did)}`, null],
      [`cohere_who=${encodeURIComponent(`${did}#1\nx-real-ip: 1`)}`, null],
    ] as const)
      assert.equal(whoIn(cookies), who, cookies)
  })

  test("nobody can answer or ask without signing in", async () => {
    const [id] = (await addQuestions(server.sql, 1, "nobody")) as [string]
    const phone = browser(server.app)
    phone.cookies.clear()
    const { store, engine } = await phone.visit()
    await engine.flush()
    assert.equal(engine.answer(id, 1), false)
    assert.equal(engine.ask(newQuestion("Can somebody who is nobody ask this?")), false)
    assert.deepEqual([store.votes.size, store.asked.size, store.pending], [0, 0, 0])
    assert.ok(store.questions.has(id), "but everybody can read them")
  })
})

describe("answers from before", () => {
  /** A browser that nobody had to sign in with, and what it has answered. */
  async function fromBefore(answers: Record<string, Choice | null>): Promise<string> {
    const key = newKey()
    const hash = createHash("sha256").update(key).digest("hex")
    await server.sql`
      with somebody as (insert into users (key_hash) values (${hash}) returning id)
      insert into votes (user_id, question_id, choice, answered_at)
      select somebody.id, a.key, a.value::smallint, now() from somebody, jsonb_each_text(${server.sql.json(answers)}) a`
    return key
  }
  const count = async (asking: Asking) => (await (await request("GET", "/api/before", asking)).json()) as unknown

  test("stay without a name, until whoever has the key says otherwise", async () => {
    const [one, two, three] = (await addQuestions(server.sql, 3, "before")) as [string, string, string]
    const key = await fromBefore({ [one]: 1, [two]: 0, [three]: null })
    const cookie = `cohere_key=${key}`
    const ann = person(server.app)
    const withBoth = { who: ann.account!.who, cookie: `${ann.account!.cookie}; ${cookie}` }
    await ann.account!.ready
    for (const restart of [false, true]) {
      if (restart) await newEpoch(server.sql)
      const { me, votes } = (await (await request("GET", "/api/sync", withBoth)).json()) as SyncResponse
      assert.deepEqual([me?.did, votes], [ann.account!.did, []], "none of them are hers")
    }
    await ann.push({ [one]: -1 })

    assert.deepEqual(await count({ headers: { [OLD_KEY_HEADER]: key } }), { answers: 2 })
    assert.deepEqual(await count({ cookie }), { answers: 2 })
    assert.deepEqual(await count(withBoth), { answers: 2 })
    assert.deepEqual(await count({}), { answers: 0 })
    assert.deepEqual(await count({ headers: { [OLD_KEY_HEADER]: newKey() } }), { answers: 0 })

    const response = await request("DELETE", "/api/before", withBoth)
    assert.equal(response.status, 200)
    assert.deepEqual(response.headers.getSetCookie(), ["cohere_key=; Max-Age=0; Path=/"])
    const { stats } = await ann.sync()
    const totalOf = (id: string) => stats.find((row) => row[0] === id)?.slice(1, 4)
    assert.deepEqual(totalOf(one), [0, 0, 1])
    assert.deepEqual(totalOf(two), [0, 0, 0])
    assert.deepEqual(await answersBy(ann.account!.did), [-1], "what she has said since is hers")
    assert.deepEqual(await count({ cookie }), { answers: 0 })
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("can be deleted twice, and the key never works again", async () => {
    const [id] = (await addQuestions(server.sql, 1, "key")) as [string]
    const [key, unknown] = [await fromBefore({ [id]: 1 }), newKey()]
    for (const each of [key, key, unknown]) {
      const asking = { headers: { [OLD_KEY_HEADER]: each } }
      assert.equal((await request("DELETE", "/api/before", asking)).status, 200)
      // The server from before looks here, and during a deployment it is still at work.
      const hash = createHash("sha256").update(each).digest("hex")
      const [left] = await server.sql`
        select exists (select from forgotten where key_hash = ${hash}) as noted,
               exists (select from users where key_hash = ${hash}) as there`
      assert.deepEqual({ ...left }, { noted: true, there: false })
    }
    for (const junk of ["", "short", "x".repeat(65), "did:plc:abc#1", "ä".repeat(30)]) {
      const response = await request("DELETE", "/api/before", { cookie: `cohere_key=${encodeURIComponent(junk)}` })
      assert.equal(response.status, 200)
    }
  })

  test("are no way to answer anything now", async () => {
    const [id] = (await addQuestions(server.sql, 1, "noway")) as [string]
    const key = await fromBefore({ [id]: 1 })
    const response = await request("POST", "/api/push", {
      cookie: `cohere_key=${key}`,
      headers: { [OLD_KEY_HEADER]: key },
      votes: [said(id, -1, Date.now() + 5)],
    })
    assert.equal(response.status, 401)
    assert.deepEqual(await count({ cookie: `cohere_key=${key}` }), { answers: 1 })
  })
})
