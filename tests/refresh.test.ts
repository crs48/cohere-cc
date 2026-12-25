import assert from "node:assert/strict"
import { getEventListeners, once } from "node:events"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { after, before, beforeEach, describe, test } from "node:test"
import { createBluesky } from "../server/bluesky.ts"
import { createRefresher } from "../server/refresh.ts"
import { type Somebody, startBluesky } from "./bluesky.ts"
import {
  addQuestions,
  countMismatches,
  handleOf,
  newDid,
  person,
  signIn,
  startServer,
  type TestServer,
} from "./helpers.ts"

/** Our copy of what Bluesky knows, and how it is kept up to date. */

const MODERATORS = "did:plc:ar7c4by46qjdydhdevvrndac"

let fake: Awaited<ReturnType<typeof startBluesky>>
let server: TestServer
before(async () => {
  fake = await startBluesky()
  server = await startServer({ bluesky: createBluesky(fake.url, { retryMs: 1 }) })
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

/** Somebody who is here, and on Bluesky as well. */
async function somebody(about: Partial<Somebody> = {}) {
  const account = signIn(server.sql)
  await account.ready
  const there: Somebody = { did: account.did, handle: handleOf(account.did), ...about }
  fake.people.push(there)
  return { ...account, there }
}
type Here = Awaited<ReturnType<typeof somebody>>

const row = async ({ id }: Here) => (await server.sql`select * from users where id = ${id}`)[0]!
const listOf = async ({ id }: Here): Promise<string[]> => {
  const rows = await server.sql<{ subject: string }[]>`select subject from follows where follower = ${id}`
  return rows.map(({ subject }) => subject).sort()
}
const dids = (count: number) => Array.from({ length: count }, newDid)
/** Time goes by, as far as people are concerned. */
const wait = (time: string) => server.sql`
  with visits as (update sessions set seen_at = seen_at - ${time}::interval)
  update users set profile_at = profile_at - ${time}::interval, follows_at = follows_at - ${time}::interval,
                   gone_at = gone_at - ${time}::interval`
/** A Bluesky that has only one thing to say. */
async function pretend(answer: (res: ServerResponse) => void) {
  const there = createServer((_req, res) => answer(res)).listen(0, "127.0.0.1")
  await once(there, "listening")
  const url = `http://localhost:${(there.address() as AddressInfo).port}`
  const close = () => {
    there.closeAllConnections()
    there.close()
  }
  return { url, close }
}
const lists = () => fake.log.filter((line) => line.startsWith("getFollows"))

describe("whom somebody follows", () => {
  test("comes in pages, which can be short or even empty", async () => {
    const all = dids(350)
    const gone = new Set([3, ...Array.from({ length: 120 }, (_, i) => 95 + i)].map((i) => all[i]!))
    for (const did of gone) fake.people.push({ did, handle: handleOf(did), gone: "deleted" })
    const ann = await somebody({ follows: all })
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), all.filter((did) => !gone.has(did)).sort())
    assert.deepEqual(fake.log, [
      "getProfiles 1 people",
      ...["", " 100", " 200", " 300"].map((page) => `getFollows ${ann.did}${page}`),
    ])
    const { follows_at, follows_count } = await row(ann)
    assert.ok(follows_at)
    assert.equal(follows_count, 350, "this is what Bluesky says, and it counts everybody")
  })

  test("takes the place of the old list", async () => {
    const [stays, leaves, comes] = dids(3) as [string, string, string]
    const ann = await somebody({ follows: [stays, leaves] })
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [stays, leaves].sort())
    ann.there.follows = [comes, stays]
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [stays, comes].sort())
    ann.there.follows = []
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [])
  })

  test("stays as it was if the new list breaks off half way", async () => {
    const old = dids(3)
    const ann = await somebody({ follows: old })
    await server.refresher.refresh(ann)
    const { follows_at } = await row(ann)

    ann.there.follows = dids(150)
    fake.trouble = (what) => (what.endsWith(" 100") ? 500 : undefined)
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [...old].sort())
    assert.deepEqual((await row(ann)).follows_at, follows_at)
    assert.equal(lists().filter((line) => line.endsWith(" 100")).length, 5, "it has not given up easily")

    fake.trouble = null
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [...ann.there.follows].sort())
  })

  test("gets through a bad moment", async () => {
    const ann = await somebody({ follows: dids(150) })
    const troubles = [503, 429, undefined, 500, undefined]
    fake.trouble = (what) => (what.startsWith("getFollows") ? troubles.shift() : undefined)
    await server.refresher.refresh(ann)
    assert.equal((await listOf(ann)).length, 150)
    assert.equal(troubles.length, 0)
  })

  test("is fetched once at a time for each person", async () => {
    const ann = await somebody({ follows: dids(5) })
    await Promise.all([1, 2, 3].map(() => server.refresher.refresh(ann)))
    assert.equal(lists().length, 1)
    await server.refresher.refresh(ann)
    assert.equal(lists().length, 2)
  })

  test("is never replaced by an older list, whichever server gets there first", async () => {
    const [older, newer] = [dids(150), dids(2)]
    const ann = await somebody({ follows: older })
    const { promise: held, resolve: letGo } = Promise.withResolvers<undefined>()
    fake.trouble = (what) => (what.endsWith(" 100") ? held : undefined)
    const slow = createRefresher(server.sql, createBluesky(fake.url))
    const late = slow.refresh(ann)
    while (!fake.log.some((line) => line.endsWith(" 100"))) await new Promise(setImmediate)

    ann.there.follows = newer
    await server.refresher.refresh(ann)
    letGo(undefined)
    await late
    assert.deepEqual(await listOf(ann), [...newer].sort())
  })

  test("ends with the newest 10,000", async () => {
    const all = dids(10_050)
    const ann = await somebody({ follows: all })
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), all.slice(0, 10_000).sort())
    // The next one takes the place of the one they have followed the longest.
    const one = newDid()
    ann.there.follows = [one, ...all]
    await server.refresher.refresh(ann)
    assert.deepEqual(await listOf(ann), [one, ...all.slice(0, 9_999)].sort())
  })

  test("ends after 200 pages, even if there is always one more", async () => {
    let pages = 0
    const endless = await pretend((res) =>
      res.end(JSON.stringify({ follows: pages % 2 ? [{ did: newDid() }] : [], cursor: String(++pages) })),
    )
    assert.equal((await createBluesky(endless.url).follows(newDid())).length, 100)
    assert.equal(pages, 200)
    endless.close()
  })

  test("is of no use if they have deleted everything meanwhile", async () => {
    const ann = await somebody({ follows: dids(150) })
    fake.trouble = async (what) => {
      if (what.endsWith(" 100")) await person(server.app, ann).forget()
      return undefined
    }
    await server.refresher.refresh(ann)
    assert.equal((await server.sql`select from follows`).length, 0)
  })
})

test("of very many followers only some are looked at, but not always the same", async () => {
  const ann = await somebody()
  const followers = dids(310)
  await server.sql`insert into users (did) select unnest(${followers}::text[])`
  await server.sql`insert into follows (follower, subject) select id, ${ann.did} from users where did <> ${ann.did}`
  // Whichever way they are counted, one of these comes last.
  for (const did of [followers[0]!, followers.at(-1)!])
    fake.people.push({ did, handle: handleOf(did), blocks: [ann.did] })
  for (let i = 0; i < 8; i++) await server.refresher.refresh(ann)
  assert.equal((await server.sql`select from follows`).length, 308, "both are out of her sight")
  assert.ok(fake.log.filter((line) => line.startsWith("getRelationships")).length <= 8 * 10)
})

test("Bluesky never gets more than four requests at a time, and nobody waits in the queue for ever", async () => {
  const people = await Promise.all(Array.from({ length: 9 }, () => somebody({ follows: dids(250) })))
  let [now, most] = [0, 0]
  fake.trouble = async () => {
    most = Math.max(most, ++now)
    await new Promise((done) => setTimeout(done, 5))
    now--
    return undefined
  }
  await Promise.all(people.map((each) => server.refresher.refresh(each)))
  assert.equal(most, 4)
  for (const each of people) assert.equal((await listOf(each)).length, 250)

  const { promise: held, resolve: letGo } = Promise.withResolvers<undefined>()
  fake.trouble = () => held
  const bluesky = createBluesky(fake.url)
  const busy = people.slice(0, 4).map(({ did }) => bluesky.profiles([did]))
  const begun = Date.now()
  await assert.rejects(
    bluesky.profiles([people[4]!.did], { tries: 1, signal: AbortSignal.timeout(50) }),
    /did not answer/,
  )
  assert.ok(Date.now() - begun < 1_000, "it was not even their turn yet")
  letGo(undefined)
  assert.equal((await Promise.all(busy)).length, 4)
})

test("whoever is waiting for an answer has their turn before all the lists", async () => {
  const people = await Promise.all(Array.from({ length: 12 }, () => somebody()))
  const { promise: held, resolve: letGo } = Promise.withResolvers<undefined>()
  fake.trouble = () => held
  const bluesky = createBluesky(fake.url)
  const lists = people.map(({ did }) => bluesky.follows(did))
  while (fake.log.length < 4) await new Promise(setImmediate)
  const [ann, bob] = people as [Here, Here]
  const profile = bluesky.blocks(ann.did, [bob.did], { tries: 1 })
  letGo(undefined)
  await Promise.all([...lists, profile])
  const place = fake.log.findIndex((line) => line.startsWith("getRelationships"))
  assert.ok(place < 8, `one of the next four, and not number ${place + 1}`)
})

test("Bluesky may ask for some patience, but not for an hour of it", async () => {
  let requests = 0
  const busy = await pretend((res) => {
    if (++requests === 1) res.writeHead(429, { "Retry-After": "3600" })
    res.end(JSON.stringify({ profiles: [] }))
  })
  const bluesky = createBluesky(busy.url, { retryMs: 1, longestMs: 100 })
  const begun = Date.now()
  assert.deepEqual(await bluesky.profiles([newDid()], { signal: AbortSignal.timeout(5_000) }), [])
  assert.ok(Date.now() - begun >= 95, "it does get some")
  assert.equal(requests, 2)
  busy.close()
})

test("nothing stays in memory of what Bluesky has said", async () => {
  const ann = await somebody({ follows: dids(250) })
  const { signal } = new AbortController()
  const bluesky = createBluesky(fake.url)
  assert.equal((await bluesky.follows(ann.did, { signal })).length, 250)
  assert.equal(getEventListeners(signal, "abort").length, 0, "one that is left would hold on to the whole reply")
})

describe("once an hour", () => {
  const seen = async (somebody: Here) => {
    const { handle, name, avatar, private: hides, gone_at } = await row(somebody)
    return { handle, name, avatar, hides, gone: gone_at !== null }
  }

  test("everybody gets their new name and picture", async () => {
    const people = await Promise.all(Array.from({ length: 30 }, () => somebody()))
    await server.refresher.round()
    assert.deepEqual(
      fake.log.filter((line) => !line.startsWith("getFollows")),
      ["getProfiles 25 people", "getProfiles 5 people"],
    )
    const ann = people[7]!
    const was = { handle: ann.there.handle, name: null, avatar: null, hides: false, gone: false }
    assert.deepEqual(await seen(ann), was)

    Object.assign(ann.there, {
      handle: "ann.example",
      name: " Ann\u202e \u2714\ufe0f  Lee ",
      avatar: "https://cdn.bsky.app/img/avatar/plain/did:plc:x/bafy",
      labels: [{ src: ann.did, val: "!no-unauthenticated" }],
    })
    await server.refresher.round()
    assert.deepEqual(await seen(ann), was, "her hour is not over")
    await wait("61 minutes")
    await server.refresher.round()
    const picture = "https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/bafy"
    const is = { handle: "ann.example", name: "Ann Lee", avatar: picture, hides: true, gone: false }
    assert.deepEqual(await seen(ann), is)

    ann.there.handle = "handle.invalid"
    ann.there.avatar = "https://elsewhere.example/picture.png"
    await wait("61 minutes")
    await server.refresher.round()
    assert.deepEqual(await seen(ann), { ...is, handle: null, avatar: null }, "somebody else may have it by now")
  })

  test("lists are fetched again if the number has changed, and once a day in any case", async () => {
    const [ann, bob] = [await somebody({ follows: dids(2) }), await somebody({ follows: dids(3) })]
    const fetched = async (time: string) => {
      fake.log.length = 0
      await wait(time)
      await server.refresher.round()
      return lists().map((line) => (line.includes(ann.did) ? "ann" : "bob"))
    }
    assert.deepEqual((await fetched("0")).sort(), ["ann", "bob"], "nobody has their list yet")
    assert.deepEqual(await fetched("2 hours"), [])
    ann.there.follows!.unshift(newDid())
    assert.deepEqual(await fetched("2 hours"), ["ann"])
    assert.equal((await listOf(ann)).length, 3)
    // One more and one less. The number is the same.
    bob.there.follows!.splice(0, 1, newDid())
    assert.deepEqual(await fetched("2 hours"), [])
    assert.deepEqual((await fetched("22 hours")).sort(), ["ann", "bob"])
    assert.deepEqual(await listOf(bob), [...bob.there.follows!].sort())
  })

  test("only one server does it", async () => {
    await somebody()
    const { promise: held, resolve: letGo } = Promise.withResolvers<undefined>()
    fake.trouble = () => held
    const first = server.refresher.round()
    while (fake.log.length === 0) await new Promise(setImmediate)
    const other = createRefresher(server.sql, createBluesky(fake.url), { pauseMs: 0 })
    await other.round()
    assert.deepEqual(fake.log, ["getProfiles 1 people"])
    letGo(undefined)
    await first
    await wait("2 hours")
    await other.round()
    assert.equal(
      fake.log.filter((line) => line.startsWith("getProfiles")).length,
      2,
      "and when it is done, another can",
    )
  })

  test("somebody disappears from Bluesky, and comes back", async () => {
    const [id] = (await addQuestions(server.sql, 1, "away")) as [string]
    const ann = await somebody()
    await person(server.app, ann).push({ [id]: 1 })
    const look = async (gone?: Somebody["gone"], labels: Somebody["labels"] = []) => {
      Object.assign(ann.there, { gone, labels })
      await wait("61 minutes")
      await server.refresher.round()
      return (await row(ann)).gone_at
    }
    assert.equal(await look(), null)
    for (const why of ["AccountDeactivated", "AccountTakedown", "deleted"] as const) {
      assert.ok(await look(why), why)
      assert.ok(await look(why), "she is still away")
      assert.equal(await look(), null, "she is back")
    }
    assert.ok(await look(undefined, [{ src: MODERATORS, val: "!hide" }]))
    assert.equal(await look(), null)
    assert.deepEqual(
      [...(await server.sql`select agree from question_stats where question_id = ${id}`)],
      [{ agree: 1 }],
    )
  })

  test("a month after somebody has deleted their account they are forgotten, but only if it is still gone", async () => {
    const [id] = (await addQuestions(server.sql, 1, "month")) as [string]
    const [ann, bob] = [await somebody(), await somebody()]
    for (const each of [ann, bob]) await person(server.app, each).push({ [id]: 1 })
    ann.there.gone = bob.there.gone = "deleted"
    await server.refresher.round()
    await wait("29 days")
    await server.refresher.round()
    assert.equal((await server.sql`select from users`).length, 2)

    // The site was off for a while, and meanwhile he came back.
    bob.there.gone = undefined
    await wait("2 days")
    await server.refresher.round()
    const left = await server.sql<{ did: string; gone_at: Date | null }[]>`select did, gone_at from users`
    assert.deepEqual([...left], [{ did: bob.did, gone_at: null }])
    assert.deepEqual(
      [...(await server.sql`select agree from question_stats where question_id = ${id}`)],
      [{ agree: 1 }],
    )
    assert.equal(await countMismatches(server.sql), 0)
    await assert.rejects(person(server.app, ann).sync(), /410/, "a page that is still open somewhere hears of it")
  })

  test("whoever still has an account keeps what they have said, however long nobody gets to see them", async () => {
    const [id] = (await addQuestions(server.sql, 1, "pause")) as [string]
    const people = [
      await somebody({ gone: "AccountDeactivated" }),
      await somebody({ gone: "AccountTakedown" }),
      await somebody({ labels: [{ src: MODERATORS, val: "!hide" }] }),
    ]
    for (const each of people) await person(server.app, each).push({ [id]: 1 })
    const answers = async () => (await server.sql`select from votes join users on id = user_id where choice = 1`).length
    for (let month = 0; month < 12; month++) {
      await wait("31 days")
      await server.refresher.round()
      for (const each of people) assert.ok((await row(each)).gone_at, "nobody else gets to see them")
    }
    assert.equal(await answers(), 3)

    assert.deepEqual(lists(), [], "and nobody asks whom they follow")

    // One of them comes back, and the others delete their accounts. Nobody could look for more than a month, but
    // theirs only begins now.
    Object.assign(people[0]!.there, { gone: undefined })
    for (const { there } of people.slice(1)) Object.assign(there, { gone: "deleted", labels: [] })
    await wait("31 days")
    await server.refresher.round()
    assert.equal((await row(people[0]!)).gone_at, null)
    await wait("29 days")
    await server.refresher.round()
    assert.equal(await answers(), 3)
    await wait("1 day")
    await server.refresher.round()
    assert.equal(await answers(), 1)
    assert.equal(await countMismatches(server.sql), 0)
  })

  test("nobody loses what they have said as long as they come here, even without an account", async () => {
    const [ann, bob] = [await somebody(), await somebody()]
    ann.there.gone = bob.there.gone = "deleted"
    for (let day = 0; day < 40; day += 10) {
      await wait("10 days")
      for (const each of [ann, bob]) await person(server.app, each).sync()
      await server.refresher.round()
    }
    assert.ok((await row(ann)).gone_at, "nobody else gets to see her")

    // Whoever signs out does not want us to know when they were here, so nothing is left to wait for.
    await server.app.request("/api/signout", { method: "POST", headers: person(server.app, bob).headers() })
    await wait("2 hours")
    await server.refresher.round()
    assert.deepEqual([await row(ann), await row(bob)].map(Boolean), [true, false])

    await wait("31 days")
    await server.refresher.round()
    assert.equal(await row(ann), undefined, "but this time she has been away from here, too")
  })

  test("no answer from Bluesky says nothing about anybody", async () => {
    const [ann, bob] = [await somebody({ name: "Ann" }), await somebody()]
    await server.refresher.round()
    const before = await row(ann)
    bob.there.gone = "deleted"
    await wait("2 hours")
    fake.trouble = () => 502
    await assert.rejects(server.refresher.round(), /did not answer actor.getProfiles: it said 502/)
    assert.deepEqual([(await row(ann)).name, (await row(ann)).gone_at], [before.name, null])

    // It says who is there, and not what has become of the other one.
    fake.trouble = (what) => (what.startsWith("getProfile ") ? 502 : undefined)
    await server.refresher.round()
    assert.equal((await row(bob)).gone_at, null)
    fake.trouble = null
    await wait("2 hours")
    await server.refresher.round()
    assert.ok((await row(bob)).gone_at)
  })

  test("one that Bluesky does not like does not hold up the others", async () => {
    const people = [await somebody(), await somebody(), await somebody()]
    const strange = people[0]!.did
    fake.trouble = (what) => (what === "getProfiles 3 people" || what === `getProfile ${strange}` ? 400 : undefined)
    await server.refresher.round()
    const looked = await server.sql<{ did: string }[]>`select did from users where profile_at is not null`
    assert.equal(looked.length, 3)
    assert.deepEqual(await Promise.all(people.map(async (each) => (await row(each)).follows_at !== null)), [
      false,
      true,
      true,
    ])
    assert.equal((await row(people[0]!)).gone_at, null, "that does not mean that they are gone")
  })

  test("nor does one that Bluesky stumbles over, or that we do", async () => {
    const people = [await somebody(), await somebody(), await somebody()]
    const looked = async () => {
      const rows = await Promise.all(people.map(row))
      return rows.map(({ profile_at, follows_at }) => [profile_at !== null, follows_at !== null])
    }
    // Whenever this one is among them, there is no reply at all.
    fake.trouble = (what) => (what === "getProfiles 3 people" ? 500 : undefined)
    await server.refresher.round()
    assert.deepEqual(await looked(), Array(3).fill([true, true]))

    // The reply is there, but what it says about this one makes no sense.
    await server.sql`update users set profile_at = null, follows_at = null`
    fake.trouble = null
    people[1]!.there.labels = null as never
    await server.refresher.round()
    assert.deepEqual(await looked(), [
      [true, true],
      [true, false],
      [true, true],
    ])
  })

  test("a server that stops does not leave anything half done", async () => {
    const old = dids(2)
    const ann = await somebody({ follows: old })
    await server.refresher.refresh(ann)
    ann.there.follows = dids(150)
    await wait("2 hours")
    const stopping = createRefresher(server.sql, createBluesky(fake.url))
    fake.trouble = (what) => (what.endsWith(" 100") ? new Promise(() => {}) : undefined)
    stopping.start()
    while (!fake.log.some((line) => line.endsWith(" 100"))) await new Promise(setImmediate)
    await stopping.close()
    assert.deepEqual(await listOf(ann), [...old].sort())
    fake.trouble = null
    await server.refresher.round()
    await wait("2 hours")
    await server.refresher.round()
    assert.equal((await listOf(ann)).length, 150, "the next one goes on")
  })
})
