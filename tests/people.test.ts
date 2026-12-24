import assert from "node:assert/strict"
import { after, before, beforeEach, describe, test } from "node:test"
import { createBluesky } from "../server/bluesky.ts"
import { createBlocks } from "../server/profiles.ts"
import type { CircleResponse, CircleRow, PeopleResponse, Profile } from "../shared/people.ts"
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
  ids = await addQuestions(server.sql, 12, "around")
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
      read<CircleResponse>(`circle?since=${since}${epoch ? `&epoch=${epoch}` : ""}`),
    people: () => read<PeopleResponse>("people"),
    profile: (did: string) => read<Profile>(`people/${encodeURIComponent(did)}`),
  }
}

const rowFor = (circle: CircleResponse, id: string) => circle.rows.find((row) => row[0] === id)?.slice(1)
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
    assert.deepEqual(rowFor(circle, one), [1, 0, 1, 0, 0, 2])
    assert.deepEqual(rowFor(circle, two), [0, 2, 0, 0, 1, 0])
    assert.equal(rowFor(circle, three), undefined, "nobody around her has said anything there")
    assert.doesNotMatch(JSON.stringify(circle), /did:|\.test/, "sums name nobody")
    assert.deepEqual((await stranger.circle()).rows.map((row) => row[0]).sort(), [one, two])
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
    await friend.say({ [two]: -1, [three]: 0 })
    const rows: CircleRow[] = [
      [two, 0, 0, 1, 0, 0, 0],
      [three, 0, 1, 0, 0, 0, 0],
    ]
    assert.deepEqual((await news()).sort(), rows.sort())
    await untilSettled(async () => (await news()).length === 0, "nothing is new")
    await friend.say({ [one]: null })
    assert.deepEqual(await news(), [[one, 0, 0, 0, 0, 0, 0]], "otherwise the old number would stay")
    assert.deepEqual((await ann.circle()).rows.length, 2)

    assert.equal((await ann.circle(cursor + 1_000_000, epoch)).reset, true)
    await newEpoch(server.sql)
    const again = await ann.circle(cursor, epoch)
    assert.deepEqual([again.reset, again.rows.length], [true, 2])
  })

  test("questions that wait or are hidden never show up", async () => {
    const friend = await somebody()
    const ann = await somebody(friend.did)
    const question = newQuestion("Should everybody see what is waiting here?")
    await friend.ask([question])
    await friend.say({ [question.id]: 1, [ids[0]!]: 1 })
    await ann.say({ [ids[0]!]: 1 })
    const look = async () => ({
      circle: (await ann.circle()).rows.map((row) => row[0]).sort(),
      both: (await ann.people()).people[0]!.both,
      profile: (await ann.profile(friend.did)).answers.map((row) => row[0]).sort(),
      own: (await friend.profile(friend.did)).answers.length,
    })
    const only = { circle: [ids[0]!], both: 1, profile: [ids[0]!], own: 1 }
    assert.deepEqual(await look(), only)

    const { cursor, epoch } = await ann.circle()
    const settle = owner(server.app, REVIEW_KEY).settle
    await settle(question.id, { action: "publish", body: question.body, topicId: "topic-a" })
    const all = [ids[0]!, question.id].sort()
    assert.deepEqual(await look(), { circle: all, both: 1, profile: all, own: 2 })
    const news = await ann.circle(cursor, epoch)
    assert.deepEqual(rowFor(news, question.id), [1, 0, 0, 0, 0, 0], "the answer is older, but nobody could see it")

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

    ann.there.follows = [recent.did, old.did]
    await server.sql`update users set follows_at = now() - interval '11 minutes' where id = ${ann.id}`
    const { cursor, epoch } = await ann.circle(5, (await ann.circle(1)).epoch)
    assert.ok(cursor > 0, "later requests do not wake up anybody")
    assert.equal(fake.log.length, 0)

    const opened = await ann.circle()
    assert.deepEqual([opened.ready, opened.cursor, opened.following], [true, 0, 1], "what is there comes at once")
    let next = opened
    await until(async () => {
      next = await ann.circle(next.cursor, epoch)
      return next.cursor > 0
    }, "the new list is there")
    assert.deepEqual([next.reset, next.following, rowFor(next, one)], [true, 2, [2, 0, 0, 0, 0, 0]])
    assert.equal(fake.log.filter((line) => line.startsWith("getFollows")).length, 1)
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
  let seed = 7
  const random = (below: number) => {
    seed = (seed * 48_271) % 2_147_483_647
    return seed % below
  }
  const people: Awaited<ReturnType<typeof somebody>>[] = []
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
        ...[following, followers].flatMap((group) => ([1, 0, -1] as const).map((choice) => count(group, id, choice))),
      ])
      .filter((row) => row.slice(1).some(Boolean))
    const circle = await me.circle()
    assert.deepEqual([circle.following, circle.followers], [following.length, followers.length])
    assert.deepEqual(circle.rows.sort(), rows.sort())

    const mine = said.get(me.did)!
    const around = [...new Set([...following, ...followers])].map(({ did }) => {
      const theirs = said.get(did)!
      const common = ids.filter((id) => mine[id] && theirs[id])
      return [
        did,
        following.some((each) => each.did === did),
        followers.some((each) => each.did === did),
        common.length,
        common.filter((id) => mine[id] === theirs[id]).length,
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
    for (const did of [bob.did, eve.did, newDid(), "nobody", "did:plc:"]) {
      const response = await ann.get(`people/${encodeURIComponent(did)}`)
      assert.equal(response.status, 404, did)
      bodies.add(await response.text())
    }
    assert.deepEqual([...bodies], ['{"error":"not found"}'], "and it does not say which of these it is")
    for (const each of [bob, eve]) assert.equal((await each.get(`people/${ann.did}`)).status, 404)
    assert.equal((await ann.get(`people/${dan.did}`)).status, 200)
    assert.equal((await bob.get(`people/${eve.did}`)).status, 200)
  })

  test("does not come if Bluesky cannot say whether somebody is blocked", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    fake.trouble = () => 500
    for (let i = 0; i < 110; i++) assert.equal((await ann.get(`people/${bob.did}`)).status, 503)
    assert.equal((await ann.get(`people/${ann.did}`)).status, 200)
    fake.trouble = null
    assert.equal((await ann.get(`people/${bob.did}`)).status, 200, "it neither remembers that, nor counts it")
  })

  test("asks Bluesky about two people once in ten minutes", async () => {
    let [now, asked, blocked] = [0, 0, false]
    const isBlocked = createBlocks(
      {
        blocks: async () => {
          asked++
          return blocked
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
  const publish = async (asker: Awaited<ReturnType<typeof somebody>>, body: string) => {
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
