import assert from "node:assert/strict"
import { after, before, beforeEach, describe, test } from "node:test"
import { createBluesky } from "../server/bluesky.ts"
import { createPeople } from "../server/circle.ts"
import { createBlocks } from "../server/profiles.ts"
import { type CircleResponse, type CircleRow, ENOUGH, type PeopleResponse, type Profile } from "../shared/people.ts"
import type { Choice } from "../shared/protocol.ts"
import { type Somebody, startBluesky } from "./bluesky.ts"
import {
  addQuestions,
  handleOf,
  newDid,
  newEpoch,
  newKey,
  newQuestion,
  owner,
  person,
  signIn,
  startServer,
  type TestServer,
  until,
  untilSettled,
} from "./helpers.ts"

/** What people get to see of each other, and what they never do. */

const REVIEW_KEY = "correct horse battery staple"

let fake: Awaited<ReturnType<typeof startBluesky>>
let server: TestServer
let ids: string[]
before(async () => {
  fake = await startBluesky()
  server = await startServer({
    bluesky: createBluesky(fake.url, { retryMs: 1 }),
    reviewQuestions: true,
    reviewKey: REVIEW_KEY,
  })
  ids = await addQuestions(server.sql, 40, "around")
})
after(async () => {
  await server.close()
  await fake.close()
})
beforeEach(async () => {
  await server.sql`delete from users`
  fake.people.length = fake.log.length = 0
  fake.trouble = null
})

/** Somebody who is here and on Bluesky, and whose list of whom they follow has just come. */
async function somebody(...follows: string[]) {
  const account = signIn(server.sql)
  await account.ready
  const there: Somebody = { did: account.did, handle: handleOf(account.did), follows }
  fake.people.push(there)
  await server.sql`update users set follows_at = now() where id = ${account.id}`
  const follow = (...dids: string[]) => {
    there.follows!.push(...dids)
    return server.sql`insert into follows select ${account.id}::bigint, unnest(${dids}::text[])`
  }
  await follow(...there.follows!.splice(0))
  const browser = person(server.app, account)
  const get = (path: string) => server.app.request(`/api/${path}`, { headers: browser.headers() })
  const read = async <T>(path: string): Promise<T> => {
    const response = await get(path)
    assert.equal(response.status, 200, path)
    return (await response.json()) as T
  }
  return {
    ...account,
    there,
    follow,
    get,
    say: (answers: Record<string, Choice | null>) => browser.push(answers),
    ask: browser.push.bind(browser, {}),
    forget: browser.forget,
    circle: (since = 0, epoch: string | null = null) =>
      read<CircleResponse>(`circle?since=${since}${epoch ? `&epoch=${encodeURIComponent(epoch)}` : ""}`),
    people: () => read<PeopleResponse>("people"),
    profile: (did: string) => read<Profile>(`people/${encodeURIComponent(did)}`),
  }
}

type Here = Awaited<ReturnType<typeof somebody>>

const rowFor = (circle: CircleResponse, id: string) => circle.rows.find((row) => row[0] === id)?.slice(1)
/** The same choice for each of them. */
const sayAll = (ids: string[], choice: Choice | null) => Object.fromEntries(ids.map((id) => [id, choice]))
const setGone = (did: string, gone = true) =>
  server.sql`update users set gone_at = ${gone ? new Date() : null} where did = ${did}`

describe("the people around you", () => {
  test("whom you follow and who follows you are counted apart, and nobody else is", async () => {
    const [one, two, three] = ids as [string, string, string]
    const [ann, friend, fan, stranger] = [await somebody(), await somebody(), await somebody(), await somebody()]
    const both = await somebody(ann.did)
    await ann.follow(friend.did, both.did, newDid(), ann.did)
    await fan.follow(ann.did)
    await stranger.follow(friend.did)
    // Somebody from when nobody had a name.
    await server.sql`
      with old as (insert into users (key_hash) values (encode(sha256(${newKey()}::bytea), 'hex')) returning id)
      insert into votes (user_id, question_id, choice, answered_at) select id, ${one}, 1, now() from old`

    await ann.say({ [one]: 1, [two]: 1, [three]: 1 })
    await friend.say({ [one]: 1, [two]: 0 })
    await both.say({ [one]: -1, [two]: 0 })
    await fan.say({ [one]: -1 })
    await stranger.say({ [one]: 1, [three]: 1 })

    const circle = await ann.circle()
    assert.deepEqual([circle.ready, circle.reset, circle.following, circle.followers], [true, true, 2, 2])
    assert.deepEqual(rowFor(circle, one), [1, 1, 0, 2])
    assert.equal(rowFor(circle, two), undefined, "that somebody passed is theirs alone")
    assert.equal(rowFor(circle, three), undefined, "nobody around her has said anything there")
    assert.doesNotMatch(JSON.stringify(circle), /did:|\.test/, "sums name nobody")
    assert.deepEqual((await stranger.circle()).rows, [[one, 1, 0, 0, 0]])
  })

  test("later only what is new, or everything if that is not possible", async () => {
    const [one, two, three] = ids as [string, string, string]
    const friend = await somebody()
    const ann = await somebody(friend.did)
    await friend.say({ [one]: 1, [two]: 1 })
    const first = await ann.circle()
    assert.equal(first.rows.length, 2)

    const { epoch } = first
    let { cursor } = first
    const news = async () => {
      const circle = await ann.circle(cursor, epoch)
      assert.equal(circle.reset, false)
      cursor = circle.cursor
      return circle.rows
    }
    await untilSettled(async () => (await news()).length === 0, "nothing is new")
    await friend.say({ [two]: -1, [three]: 1 })
    const rows: CircleRow[] = [
      [two, 0, 1, 0, 0],
      [three, 1, 0, 0, 0],
    ]
    assert.deepEqual((await news()).sort(), rows.sort())
    await untilSettled(async () => (await news()).length === 0, "nothing is new")

    // Whoever follows only one person would hear of everything that person passes on or takes back, and when.
    await friend.say({ [one]: null, [two]: 0 })
    assert.deepEqual(await news(), [])
    await friend.say({ [one]: 0 })
    assert.deepEqual(await news(), [])
    assert.deepEqual((await ann.circle()).rows, [[three, 1, 0, 0, 0]])

    assert.equal((await ann.circle(cursor + 1_000_000, epoch)).reset, true)
    await newEpoch(server.sql)
    const again = await ann.circle(cursor, epoch)
    assert.deepEqual([again.reset, again.rows.length], [true, 1])
  })

  test("everything comes again once the circle is not the same any more", async () => {
    const [one, two] = ids as [string, string]
    const [bob, fan] = [await somebody(), await somebody()]
    const ann = await somebody(bob.did)
    await bob.say({ [one]: 1 })
    let last = await ann.circle()
    const next = async () => {
      last = await ann.circle(last.cursor, last.epoch)
      return last.reset
    }
    assert.equal(await next(), false)
    await fan.follow(ann.did)
    assert.deepEqual([await next(), last.following, last.followers], [true, 1, 1])
    assert.equal(await next(), false)
    await bob.follow(ann.did)
    assert.equal(await next(), true)
    await ann.follow(fan.did)
    assert.equal(await next(), true)

    // As many as before, and even the same names. But what he said is not from this one.
    await bob.forget()
    const again = signIn(server.sql, { did: bob.did })
    await again.ready
    await server.sql`insert into follows values (${again.id}::bigint, ${ann.did})`
    await person(server.app, again).push({ [two]: 1 })
    assert.equal(await next(), true)
    assert.deepEqual([last.following, last.followers, last.rows], [2, 2, [[two, 1, 0, 1, 0]]])
    assert.equal(await next(), false)
  })

  test("questions that wait or are hidden never show up", async () => {
    const friend = await somebody()
    const ann = await somebody(friend.did)
    const question = newQuestion("Should everybody see what is waiting here?")
    await friend.ask([question])
    const some = ids.slice(0, ENOUGH)
    await friend.say({ [question.id]: 1, ...sayAll(some, 1) })
    await ann.say(sayAll(some, 1))
    const look = async () => ({
      circle: (await ann.circle()).rows.map((row) => row[0]).sort(),
      both: (await ann.people()).people[0]!.both,
      profile: (await ann.profile(friend.did)).answers.map((row) => row[0]).sort(),
      own: (await friend.profile(friend.did)).answers.length,
    })
    const only = { circle: some, both: ENOUGH, profile: some, own: ENOUGH }
    assert.deepEqual(await look(), only)

    const { cursor, epoch } = await ann.circle()
    const settle = owner(server.app, REVIEW_KEY).settle
    await settle(question.id, { action: "publish", body: question.body, topicId: "topic-a" })
    await ann.say({ [question.id]: -1 })
    const all = [...some, question.id].sort()
    assert.deepEqual(await look(), { circle: all, both: ENOUGH + 1, profile: all, own: ENOUGH + 1 })
    const news = await ann.circle(cursor, epoch)
    assert.deepEqual(rowFor(news, question.id), [1, 0, 0, 0], "the answer is older, but nobody could see it")

    await server.sql`update questions set status = 'hidden' where id = ${question.id}`
    assert.deepEqual(await look(), only)
  })

  test("whoever is gone from Bluesky does not count, until they are back", async () => {
    const [one] = ids as [string]
    const friend = await somebody()
    const ann = await somebody(friend.did)
    await friend.follow(ann.did)
    await friend.say({ [one]: 1 })
    await ann.say({ [one]: 1 })
    const look = async () => {
      const { following, followers, rows } = await ann.circle()
      const { status } = await ann.get(`people/${friend.did}`)
      return [following, followers, rows.length, (await ann.people()).people.length, status]
    }
    assert.deepEqual(await look(), [1, 1, 1, 1, 200])
    await setGone(friend.did)
    assert.deepEqual(await look(), [0, 0, 0, 0, 404])
    assert.equal((await friend.profile(friend.did)).answers.length, 1, "but here they still have what is theirs")
    await setGone(friend.did, false)
    assert.deepEqual(await look(), [1, 1, 1, 1, 200])
    await friend.forget()
    assert.deepEqual(await look(), [0, 0, 0, 0, 404])
  })

  test("opening the app gets a new list, and then everything is asked for again", async () => {
    const [one] = ids as [string]
    const [old, recent] = [await somebody(), await somebody()]
    const ann = await somebody(old.did)
    for (const each of [old, recent]) await each.say({ [one]: 1 })
    assert.ok((await ann.circle()).cursor > 0)
    assert.equal(fake.log.length, 0, "the list is not old")

    const wait = () => server.sql`update users set follows_at = now() - interval '11 minutes' where id = ${ann.id}`
    ann.there.follows = [recent.did, old.did]
    await wait()
    const opened = await ann.circle()
    assert.deepEqual([opened.ready, opened.cursor, opened.following], [true, 0, 1], "what is there comes at once")
    let next = opened
    await until(async () => {
      next = await ann.circle(next.cursor, next.epoch)
      return next.cursor > 0
    }, "the new list is there")
    assert.deepEqual([next.reset, next.following, rowFor(next, one)], [true, 2, [2, 0, 0, 0]])
    assert.equal(fake.log.filter((line) => line.startsWith("getFollows")).length, 1)

    // A page that stays open gets one as well, but does not have to ask twice.
    ann.there.follows = [recent.did]
    await wait()
    const open = await ann.circle(next.cursor, next.epoch)
    assert.deepEqual([open.reset, open.cursor > 0, open.following], [false, true, 2])
    await until(async () => {
      next = await ann.circle(open.cursor, open.epoch)
      return next.reset
    }, "that one is there")
    assert.deepEqual([next.cursor > 0, next.following, rowFor(next, one)], [true, 1, [1, 0, 0, 0]])
  })

  test("whoever blocks somebody is soon out of their sight, whichever way they look", async () => {
    const [one] = ids as [string]
    // A program of her own would never ask for what the app asks for when it opens.
    for (const look of [
      async (eve: Here) => (await eve.people()).people.length,
      async (eve: Here) => (await eve.circle(1, "any")).rows.length,
    ]) {
      const ann = await somebody()
      const eve = await somebody(ann.did)
      await ann.follow(eve.did)
      for (const each of [ann, eve]) await each.say({ [one]: 1 })
      assert.equal(await look(eve), 1)
      ann.there.blocks = [eve.did]
      await server.sql`update users set follows_at = now() - interval '11 minutes' where id = ${eve.id}`
      await until(async () => (await look(eve)) === 0, "she is gone from the list, and from the numbers")
      const { following, followers } = await eve.circle(1, "any")
      assert.deepEqual([following, followers], [0, 0], "also as somebody who follows her")
      assert.equal((await ann.people()).people.length, 0, "and the other way round")
    }
  })

  test("before the list has ever come, it says so, and keeps trying", async () => {
    const [one] = ids as [string]
    const friend = await somebody()
    await friend.say({ [one]: 1 })
    const ann = await somebody()
    ann.there.follows = [friend.did]
    await friend.follow(ann.did)
    await server.sql`update users set follows_at = null where id = ${ann.id}`
    fake.trouble = (what) => (what.startsWith("getFollows") ? 500 : undefined)
    for (let i = 0; i < 3; i++) {
      const { ready, cursor, following, followers } = await ann.circle()
      assert.deepEqual([ready, cursor, following, followers], [false, 0, 0, 1])
      assert.equal((await ann.people()).ready, false)
    }
    fake.trouble = null
    await until(async () => (await ann.circle()).ready, "the list has come")
    assert.equal((await ann.circle()).following, 1)
    assert.equal((await ann.people()).ready, true)
  })
})

test("sums and common answers are what a count by hand says", async () => {
  // Always the same made-up numbers, so that a failure can be repeated.
  let seed = 11
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647
    return seed % below
  }
  const people: Here[] = []
  let justEnough = false
  for (let i = 0; i < 14; i++) people.push(await somebody())
  const said = new Map<string, Record<string, Choice | null>>()
  for (const each of people) {
    await each.follow(...people.filter((other) => other !== each && random(3) === 0).map(({ did }) => did))
    const answers: Record<string, Choice | null> = {}
    for (const id of ids) if (random(4) > 0) answers[id] = (random(3) - 1) as Choice
    await each.say(answers)
    for (const id of Object.keys(answers)) if (random(6) === 0) answers[id] = null
    await each.say(answers)
    said.set(each.did, answers)
  }
  for (const me of people) {
    const following = people.filter(({ did }) => me.there.follows!.includes(did))
    const followers = people.filter(({ there }) => there.follows!.includes(me.did))
    const count = (group: typeof people, id: string, choice: Choice) =>
      group.filter(({ did }) => said.get(did)![id] === choice).length
    const rows = ids
      .map((id) => [
        id,
        ...[following, followers].flatMap((group) => ([1, -1] as const).map((choice) => count(group, id, choice))),
      ])
      .filter((row) => row.slice(1).some(Boolean))
    const circle = await me.circle()
    assert.deepEqual([circle.following, circle.followers], [following.length, followers.length])
    assert.deepEqual(circle.rows.sort(), rows.sort())

    const mine = said.get(me.did)!
    const around = [...new Set([...following, ...followers])].map(({ did }) => {
      const theirs = said.get(did)!
      const common = ids.filter((id) => mine[id] && theirs[id])
      const same = common.filter((id) => mine[id] === theirs[id])
      if (common.length === ENOUGH) justEnough = true
      return [
        did,
        following.some((each) => each.did === did),
        followers.some((each) => each.did === did),
        ...(common.length < ENOUGH ? [0, 0] : [common.length, same.length]),
      ]
    })
    const { people: neighbors } = await me.people()
    const found = neighbors.map(({ did, following, follower, both, same }) => [did, following, follower, both, same])
    assert.deepEqual(found.sort(), around.sort())
    const commons = neighbors.map(({ both }) => both)
    assert.deepEqual(
      commons,
      [...commons].sort((a, b) => b - a),
      "the most in common come first",
    )
  }
  assert.ok(justEnough, "a chance to be wrong by one")
})

test("nobody finds out who agrees with a sentence by answering it, and looking at the list again", async () => {
  const [asked, ...others] = ids.slice(0, ENOUGH + 1) as [string, ...string[]]
  const people = [await somebody(), await somebody()] as const
  for (const [i, each] of people.entries()) await each.say({ [asked]: i === 0 ? 1 : -1, ...sayAll(others, 1) })
  const spy = await somebody(...people.map(({ did }) => did))
  const numbers = async () =>
    (await spy.people()).people.map(
      ({ did, both, same }) => `${people.findIndex((each) => each.did === did)} ${both} ${same}`,
    )
  // At first there is nothing but that one answer.
  await spy.say({ [asked]: 1 })
  assert.deepEqual((await numbers()).sort(), ["0 0 0", "1 0 0"])
  // With enough of them, one more shows in the numbers, but not again and again.
  await spy.say(sayAll(others, 1))
  assert.deepEqual((await numbers()).sort(), ["0 11 11", "1 11 10"])
  for (let i = 0; i < 20; i++) await spy.people()
  await spy.say({ [asked]: null })
  assert.deepEqual((await numbers()).sort(), ["0 11 11", "1 11 10"], "they are from before")

  let now = 0
  const readPeople = createPeople(server.sql, () => now)
  const both = async () => (await readPeople(spy)).people.map((each) => each.both)
  for (let i = 0; i < 20; i++) assert.deepEqual(await both(), [10, 10])
  await spy.say({ [asked]: 1 })
  assert.deepEqual(await both(), [10, 10])
  now += 16 * 60_000
  assert.deepEqual(await both(), [11, 11], "a little later there are new ones")
})

describe("a profile", () => {
  test("shows what somebody said, but not that they passed, and not when", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    const { sql } = server
    await sql`update users set name = 'Bob', avatar = 'https://cdn.bsky.app/x' where id = ${bob.id}`
    // Not in the order in which he said it.
    await bob.say({ [ids[4]!]: 1 })
    await bob.say({ [ids[2]!]: -1, [ids[3]!]: 0 })
    await bob.say({ [ids[1]!]: 1, [ids[0]!]: 1 })
    await bob.say({ [ids[0]!]: null })
    const answers = [
      [ids[1], 1],
      [ids[2], -1],
      [ids[4], 1],
    ]
    const seen = { did: bob.did, handle: handleOf(bob.did), name: "Bob", avatar: "https://cdn.bsky.app/x" }
    assert.deepEqual(await ann.profile(bob.did), { person: seen, following: false, follower: false, answers })
    await ann.follow(bob.did)
    assert.deepEqual(await ann.profile(bob.did), { person: seen, following: true, follower: false, answers })
    await bob.follow(ann.did)
    assert.deepEqual(await ann.profile(bob.did), { person: seen, following: true, follower: true, answers })
    fake.log.length = 0
    assert.deepEqual(await bob.profile(bob.did), { person: seen, following: false, follower: false, answers })
    assert.equal(fake.log.length, 0, "nobody blocks themselves")
  })

  test("is not there for people who are not here, or if one blocks the other", async () => {
    const [ann, bob, eve, dan] = [await somebody(), await somebody(), await somebody(), await somebody()]
    ann.there.blocks = [bob.did]
    eve.there.blocks = [ann.did]
    const bodies = new Set<string>()
    for (const did of [
      bob.did,
      eve.did,
      newDid(),
      "nobody",
      "did:plc:",
      "did:plc:x\0y",
      `did:plc:${"x".repeat(5_000)}`,
    ]) {
      const response = await ann.get(`people/${encodeURIComponent(did)}`)
      assert.equal(response.status, 404, did)
      bodies.add(await response.text())
    }
    assert.deepEqual([...bodies], ['{"error":"not found"}'], "and it does not say which of these it is")
    const asked = () => fake.log.filter((line) => line.startsWith("getRelationships")).length
    assert.equal(
      asked(),
      3,
      "how long it takes would say it as well, so Bluesky is asked about all who could be somebody",
    )
    for (const each of [bob, eve]) assert.equal((await each.get(`people/${ann.did}`)).status, 404)
    assert.equal((await ann.get(`people/${dan.did}`)).status, 200)
    assert.equal((await bob.get(`people/${eve.did}`)).status, 200)
  })

  test("of somebody who blocks somebody leaves no trace of the two with each other", async () => {
    const [ann, eve] = [await somebody(), await somebody()]
    await ann.follow(eve.did)
    await eve.follow(ann.did)
    const lists = async () => [(await ann.people()).people.length, (await eve.people()).people.length]
    ann.there.blocks = [eve.did]
    assert.deepEqual(await lists(), [1, 1], "nobody has asked Bluesky since")
    assert.equal((await eve.get(`people/${ann.did}`)).status, 404)
    await until(async () => String(await lists()) === "0,0", "both are gone from the list of the other")
  })

  test("does not come if Bluesky cannot say whether somebody is blocked", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    fake.trouble = () => 500
    const look = async (did: string) => (await ann.get(`people/${did}`)).status
    for (let i = 0; i < 110; i++) assert.equal(await look(i % 2 ? bob.did : newDid()), 503)
    assert.equal(await look(ann.did), 200)
    fake.trouble = null
    assert.equal(await look(bob.did), 200, "it does not remember that, and hardly counts it")
    // But it does count a little. Otherwise somebody could have us ask Bluesky as fast as they like.
    for (let i = 0; i < 87; i++) assert.equal(await look(bob.did), 200)
    fake.trouble = () => 500
    assert.deepEqual([await look(newDid()), await look(newDid())], [503, 429])
  })

  test("asks Bluesky about two people once in ten minutes", async () => {
    let [now, asked, blocked] = [0, 0, false]
    const isBlocked = createBlocks(
      {
        blocks: async (_, others) => {
          asked++
          return blocked ? others : []
        },
      },
      () => now,
    )
    assert.equal(await isBlocked("a", "b"), false)
    blocked = true
    now = 10 * 60_000 - 1
    assert.equal(await isBlocked("b", "a"), false)
    assert.equal(asked, 1)
    now += 1
    assert.equal(await isBlocked("a", "b"), true)
    assert.equal(await isBlocked("a", "c"), true)
    assert.equal(asked, 3)
  })

  test("nobody can go through everybody", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    const look = async (did: string) => (await ann.get(`people/${did}`)).status
    const all = []
    for (let i = 0; i < 100; i++) all.push(await look(i % 2 ? bob.did : newDid()))
    assert.deepEqual([...new Set(all)].sort(), [200, 404])
    const response = await ann.get(`people/${bob.did}`)
    assert.deepEqual([response.status, response.headers.get("retry-after")], [429, "300"])
    assert.equal(await look(ann.did), 200, "her own does not count")
    assert.equal((await bob.get(`people/${ann.did}`)).status, 200, "nor does what somebody else looks at")
  })
})

test("a list of a thousand people is long enough", async () => {
  const ann = await somebody()
  await server.sql`
    with fans as (
      insert into users (did, handle, follows_at) select 'did:plc:fan' || n, 'fan' || n || '.test', now()
      from generate_series(1, 1005) n returning id)
    insert into follows select id, ${ann.did} from fans`
  assert.equal((await ann.circle()).followers, 1005)
  assert.equal((await ann.people()).people.length, 1000)
})

test("whoever asks for the people around them many times at once does not keep everybody else waiting", async () => {
  const [ann, bob] = [await somebody(), await somebody()]
  const all = Array.from({ length: 30 }, (_, i) => ann.get(i % 2 ? "people" : "circle?since=0"))
  const [hers, his] = await Promise.all([Promise.all(all), bob.get("circle?since=0")])
  const refused = hers.filter(({ status }) => status === 429)
  // Ten of hers may wait at a time. On a slow machine the first few are done before the last ones arrive.
  assert.ok(refused.length >= 10 && refused.length <= 20, `${refused.length} were refused`)
  assert.equal(his.status, 200)
  assert.equal(refused[0]!.headers.get("retry-after"), "2")
  assert.equal((await ann.get("people")).status, 200)
})

test("all of this is only for people who are signed in, and nothing keeps a copy", async () => {
  const [ann, bob] = [await somebody(), await somebody()]
  const nobody = person(server.app, null)
  for (const path of ["circle?since=0", "people", `people/${bob.did}`]) {
    const refused = await server.app.request(`/api/${path}`, { headers: nobody.headers() })
    assert.deepEqual([refused.status, await refused.json()], [401, { error: "signed out" }], path)
    const mixed = { ...person(server.app, ann).headers(), "x-cohere-who": bob.who }
    assert.equal((await server.app.request(`/api/${path}`, { headers: mixed })).status, 403, path)
    const { status, headers } = await ann.get(path)
    assert.deepEqual([status, headers.get("cache-control")], [200, "no-store"], path)
  }
})

describe("whoever asked a question", () => {
  const publish = async (asker: Here, body: string) => {
    const question = newQuestion(body)
    await asker.ask([question])
    await owner(server.app, REVIEW_KEY).settle(question.id, { action: "publish", body, topicId: "topic-a" })
    return question.id
  }
  /** What a visitor gets who has been here before, and has everything but the news. */
  const watch = async (id: string) => {
    const visitor = person(server.app, null)
    const find = async () => (await visitor.sync()).questions.find((question) => question.id === id)
    return { first: await find(), find }
  }

  test("is named, unless they do not want that or are gone", async () => {
    const ann = await somebody()
    const id = await publish(ann, "Does this question have a name on it?")
    const { first, find } = await watch(id)
    const by = { did: ann.did, handle: handleOf(ann.did), name: null, avatar: null }
    assert.deepEqual(first!.by, by)
    const change = async (columns: Record<string, unknown>) => {
      await server.sql`update users set ${server.sql(columns)} where id = ${ann.id}`
      const question = await find()
      assert.ok(question, "everybody hears of it")
      return question
    }
    assert.deepEqual((await change({ name: "Ann", handle: "ann.example" })).by, {
      ...by,
      name: "Ann",
      handle: "ann.example",
    })
    assert.ok(!("by" in (await change({ private: true }))))
    assert.ok("by" in (await change({ private: false })))
    assert.ok(!("by" in (await change({ gone_at: new Date() }))))
    assert.equal((await change({ gone_at: null })).by?.name, "Ann")
    await ann.forget()
    const left = await find()
    assert.deepEqual([left?.body, left && "by" in left], ["Does this question have a name on it?", false])
  })

  test("is known to the owners before everybody else hears of it", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    await server.sql`update users set private = true where id = ${bob.id}`
    const [hers, his] = [newQuestion("Is this one from somebody we know?"), newQuestion("And is this one as well?")]
    await ann.ask([hers])
    await bob.ask([his])
    const { waiting } = await owner(server.app, REVIEW_KEY).queue()
    const find = (id: string) => waiting.find((question) => question.id === id)!
    assert.equal(find(hers.id).by?.did, ann.did)
    assert.ok(!("by" in find(his.id)), "they see the same as everybody will")
  })
})
