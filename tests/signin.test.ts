import assert from "node:assert/strict"
import { after, afterEach, before, beforeEach, describe, mock, test } from "node:test"
import type { Hono } from "hono"
import { createBluesky } from "../server/bluesky.ts"
import { toHandle } from "../server/signin.ts"
import {
  PROTOCOL,
  PROTOCOL_HEADER,
  type SignInReply,
  type SignInRequest,
  type SyncResponse,
  WHO_COOKIE,
  WHO_HEADER,
} from "../shared/protocol.ts"
import * as page from "../src/lib/signin.ts"
import { type Somebody, startBluesky } from "./bluesky.ts"
import { closeAll, browser as openBrowser } from "./browser.ts"
import { addQuestions, Cookies, newDid, ORIGIN, startServer, type TestServer, until } from "./helpers.ts"

const PICTURE = "https://cdn.bsky.app/img/avatar/plain/did:plc:x/bafy"
const alice: Somebody = { did: newDid(), handle: "alice.test", name: "Alice \u2705", avatar: PICTURE }
const bob: Somebody = { did: newDid(), handle: "bob.test" }
/** Her account is with another server than theirs. */
const carol: Somebody = { did: newDid(), handle: "carol.test" }

let fake: Awaited<ReturnType<typeof startBluesky>>
let elsewhere: typeof fake
let server: TestServer
before(async () => {
  elsewhere = await startBluesky()
  carol.home = elsewhere.url
  fake = await startBluesky([alice, bob, carol])
  server = await startServer({ bluesky: createBluesky(fake.url, { retryMs: 1 }), behindProxy: true })
})
after(async () => {
  await server.close()
  await fake.close()
  await elsewhere.close()
})
beforeEach(async () => {
  fake.issuer = fake.subject = fake.trouble = null
  fake.log.length = fake.revoked.length = 0
  await server.sql`truncate sessions, signins`
})

let visitors = 0
/** A browser, as far as cookies and addresses go. */
class Visitor {
  readonly cookies = new Cookies()
  readonly app: Hono
  readonly origin: string
  readonly ip = `10.9.${++visitors >> 8}.${visitors & 255}`
  constructor(app = server.app, origin = ORIGIN) {
    this.app = app
    this.origin = origin
  }
  async open(address: string, { headers = {}, ...init }: RequestInit & { headers?: Record<string, string> } = {}) {
    const sent = { cookie: String(this.cookies), "x-real-ip": this.ip, ...headers }
    return this.cookies.keep(await this.app.request(new URL(address, this.origin).href, { ...init, headers: sent }))
  }
  ask(request: unknown): Promise<Response> {
    const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), "content-type": "application/json" }
    return this.open("/api/signin", { method: "POST", headers, body: JSON.stringify(request) })
  }
  /** What the server says when they want to sign in. */
  async start(request: Partial<SignInRequest> = {}): Promise<{ url?: string; problem?: string }> {
    const response = await this.ask({ back: "/", agreed: "2026-12", ...request })
    assert.equal(response.status, 200)
    return (await response.json()) as SignInReply
  }
  /** Goes to Bluesky, presses a button there, and comes back. Returns where they end up. */
  async signIn(choice: string, request: Partial<SignInRequest> = {}): Promise<string> {
    const { url } = await this.start(request)
    return this.comeBack(fake.decide(url!, choice))
  }
  async comeBack(address: string): Promise<string> {
    return (await this.arrive(address)).replace(/[?&]signin=\d+/, "")
  }
  /** The same, but the address also says who has signed in, the way the page gets to see it. */
  async arrive(address: string): Promise<string> {
    const response = await this.open(address)
    assert.equal(response.status, 303)
    return response.headers.get("location")!
  }
  /** Whom the server takes them for. */
  async me() {
    const who = this.cookies.get(WHO_COOKIE)
    const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), ...(who && { [WHO_HEADER]: who }) }
    const response = await this.open("/api/sync", { headers })
    assert.equal(response.status, 200)
    return ((await response.json()) as SyncResponse).me
  }
}

/** What Bluesky has been asked for by somebody who wants to sign in. */
const asked = () => fake.log.filter((line) => line.startsWith("par"))
const count = async (table: "sessions" | "signins") => (await server.sql`select from ${server.sql(table)}`).length
const row = async ({ did }: Somebody) => (await server.sql`select * from users where did = ${did}`)[0]

describe("signing in", () => {
  test("with a handle, all the way", async () => {
    const visitor = new Visitor()
    const { url } = await visitor.start({ handle: " @Alice.test ", back: "/q/7?x=1#top", agreed: "first" })
    assert.ok(url?.startsWith(`${fake.url}/oauth/authorize?client_id=http%3A%2F%2Flocalhost%3Fredirect_uri%3D`), url)
    assert.deepEqual(asked(), ["par hint=alice.test prompt=null"])
    assert.match(String(visitor.cookies), /^signin=[\w-]{43}$/)
    assert.equal(await row(alice), undefined, "nobody is here before they have come back")

    const back = await visitor.arrive(fake.decide(url!, alice.did))
    const { id, did, handle, name, avatar, agreed_to, agreed_at, profile_at, key_hash, ...rest } = (await row(alice))!
    assert.equal(back, `${ORIGIN}/q/7?x=1&signin=${id}#top`)
    assert.deepEqual(await visitor.me(), { did, id: String(id), handle: "alice.test", name: "Alice", avatar })
    assert.equal(avatar, "https://cdn.bsky.app/img/avatar_thumbnail/plain/did:plc:x/bafy", "a small one will do")
    assert.deepEqual([handle, name, agreed_to, key_hash], ["alice.test", "Alice", "first", null])
    assert.ok(agreed_at && profile_at)
    assert.deepEqual([rest.private, rest.gone_at], [false, null])
    assert.deepEqual([await count("sessions"), await count("signins")], [1, 0])
    await until(() => fake.revoked.length === 1, "Bluesky has its token back")
  })

  test("without typing anything, and with an account that is yet to be made", async () => {
    const visitor = new Visitor()
    await visitor.start()
    await visitor.start({ create: true })
    await visitor.start({ handle: "bob.test", create: true })
    assert.deepEqual(asked(), [
      "par hint=null prompt=null",
      "par hint=null prompt=create",
      "par hint=bob.test prompt=null",
    ])
    assert.equal(await visitor.signIn(bob.did), `${ORIGIN}/`)
    assert.equal((await visitor.me())?.did, bob.did)
  })

  test("with an account on another server", async () => {
    const visitor = new Visitor()
    const { url } = await visitor.start({ handle: "carol.test" })
    assert.ok(url?.startsWith(elsewhere.url), url)
    elsewhere.people = [carol]
    assert.equal(await visitor.comeBack(elsewhere.decide(url!, carol.did)), `${ORIGIN}/`)
    assert.equal((await visitor.me())?.handle, "carol.test")
  })

  test("again, on another device or later, is still the same person", async () => {
    const [phone, laptop] = [new Visitor(), new Visitor()]
    await phone.signIn(alice.did, { agreed: "old words" })
    const { id, agreed_at } = (await row(alice))!
    await laptop.signIn(alice.did, { agreed: "old words" })
    const [one, two] = [await phone.me(), await laptop.me()]
    assert.deepEqual([one?.id, two?.id], [String(id), String(id)])
    assert.deepEqual((await row(alice))!.agreed_at, agreed_at, "they had said yes to that already")
    await laptop.signIn(alice.did, { agreed: "new words" })
    const now = (await row(alice))!
    assert.equal(now.agreed_to, "new words")
    assert.ok(now.agreed_at > agreed_at)
    assert.equal(await count("sessions"), 2, "nobody else can use what a browser had before")
  })

  test("in two tabs at once, the last one counts", async () => {
    const visitor = new Visitor()
    const [one, two] = [await visitor.start(), await visitor.start()]
    await visitor.comeBack(fake.decide(one.url!, alice.did))
    await visitor.comeBack(fake.decide(two.url!, bob.did))
    assert.equal((await visitor.me())?.did, bob.did)
    assert.equal(await count("sessions"), 1)
  })

  test("brings along whom they follow, a moment later", async () => {
    const people = Array.from({ length: 120 }, newDid)
    const gina: Somebody = { did: newDid(), handle: "gina.test", follows: people }
    fake.people.push(gina)
    await new Visitor().signIn(gina.did)
    await until(async () => (await row(gina))!.follows_at !== null, "the list has come")
    const rows = await server.sql<{ subject: string }[]>`
      select subject from follows f join users u on u.id = f.follower where u.did = ${gina.did}`
    assert.deepEqual(rows.map(({ subject }) => subject).sort(), people.sort())
  })

  test("does not have to wait for a name", async () => {
    const dave: Somebody = { did: newDid(), handle: "dave.test", name: "Dave" }
    fake.people.push(dave)
    fake.trouble = (what) => (what.startsWith("getProfiles") ? new Promise(() => {}) : undefined)
    const visitor = new Visitor()
    const begun = Date.now()
    assert.equal(await visitor.signIn(dave.did), `${ORIGIN}/`)
    assert.ok(Date.now() - begun < 4_500, "Bluesky keeps quiet, and they are here all the same")
    const { handle, name } = (await visitor.me())!
    assert.deepEqual([handle, name], [dave.did, null])
    assert.equal((await row(dave))!.private, true, "nobody knows yet whether they want to be shown to everybody")
    fake.trouble = null
    await visitor.signIn(dave.did)
    assert.equal((await visitor.me())?.handle, "dave.test")
    assert.equal((await row(dave))!.private, false)
  })

  test("what Bluesky says about somebody counts here as well", async () => {
    const moderators = "did:plc:ar7c4by46qjdydhdevvrndac"
    const erin: Somebody = { did: newDid(), handle: "erin.test", avatar: PICTURE, labels: [] }
    fake.people.push(erin)
    const see = async (labels: Somebody["labels"]) => {
      erin.labels = labels
      await new Visitor().signIn(erin.did)
      const { avatar, gone_at, private: hides } = (await row(erin))!
      return { picture: avatar !== null, hides, gone: gone_at !== null }
    }
    const fine = { picture: true, hides: false, gone: false }
    assert.deepEqual(await see([]), fine)
    assert.deepEqual(await see([{ src: erin.did, val: "!no-unauthenticated" }]), { ...fine, hides: true })
    assert.deepEqual(await see([{ src: moderators, val: "porn" }]), { ...fine, picture: false })
    assert.deepEqual(await see([{ src: moderators, val: "!hide" }]), { ...fine, gone: true })
    const others = [
      { src: "did:plc:somebody", val: "!hide" },
      { src: moderators, val: "!hide", neg: true },
      { src: moderators, val: "!no-unauthenticated" },
    ]
    assert.deepEqual(await see(others), fine, "nobody else has a say in it, and they are back")
  })
})

describe("nobody is signed in when", () => {
  const refused = async (visitor: Visitor, address: string, problem: string, path = "/") => {
    const url = new URL(await visitor.comeBack(address))
    assert.deepEqual([url.origin, url.pathname, url.search], [ORIGIN, path, `?signin=${problem}`])
    assert.equal(await visitor.me(), null)
    assert.equal(await count("sessions"), 0)
  }

  test("they press Deny", async () => {
    const visitor = new Visitor()
    const { url } = await visitor.start({ back: "/ask?signin=failed" })
    await refused(visitor, fake.decide(url!, "deny"), "cancelled", "/ask")
  })

  test("the answer turns up in another browser", async () => {
    const [attacker, victim] = [new Visitor(), new Visitor()]
    const { url } = await attacker.start({ back: "/you" })
    await refused(victim, fake.decide(url!, bob.did), "other-browser", "/you")
    await victim.start()
    const again = await attacker.start()
    await refused(victim, fake.decide(again.url!, bob.did), "other-browser")
  })

  test("the answer is made up, or an hour late", async () => {
    const visitor = new Visitor()
    await refused(visitor, `/api/signin/callback?state=x&code=y&iss=${encodeURIComponent(fake.url)}`, "failed")
    await refused(visitor, "/api/signin/callback", "failed")
    const { url } = await visitor.start()
    await server.sql`update signins set created_at = now() - interval '61 minutes'`
    await refused(visitor, fake.decide(url!, alice.did), "failed")
  })

  test("another server claims to have answered", async () => {
    const visitor = new Visitor()
    fake.issuer = "https://evil.example"
    const { url } = await visitor.start({ back: "/you" })
    await refused(visitor, fake.decide(url!, alice.did), "failed", "/you")
    assert.ok(!fake.log.includes("token"), "nobody has got the code")
  })

  test("a server vouches for somebody whose home is elsewhere", async () => {
    const visitor = new Visitor()
    fake.subject = carol.did
    const { url } = await visitor.start()
    await refused(visitor, fake.decide(url!, alice.did), "failed")
  })

  test("Bluesky breaks down on the way back", async () => {
    const visitor = new Visitor()
    fake.trouble = (what) => (what === "token" ? 500 : undefined)
    const { url } = await visitor.start({ back: "/topics" })
    await refused(visitor, fake.decide(url!, alice.did), "failed", "/topics")
  })

  test("too many new people come from one place, but those who have been here before are welcome", async () => {
    await new Visitor().signIn(alice.did)
    const app = server.another()
    const crowd = new Visitor(app)
    // Deleting what was never there costs as much as a new person.
    const headers = { [PROTOCOL_HEADER]: String(PROTOCOL) }
    const all = Array.from({ length: 500 }, () => crowd.open("/api/before", { method: "DELETE", headers }))
    assert.ok((await Promise.all(all)).every((response) => response.status === 200))
    const frank: Somebody = { did: newDid(), handle: "frank.test" }
    fake.people.push(frank)
    assert.equal(await crowd.signIn(frank.did), `${ORIGIN}/?signin=failed`)
    assert.equal(await row(frank), undefined)
    assert.equal(await crowd.signIn(alice.did), `${ORIGIN}/`)
  })
})

test("an answer works once, and going back to it later does no harm", async () => {
  const visitor = new Visitor()
  const { url } = await visitor.start({ back: "/you" })
  const address = fake.decide(url!, alice.did)
  const both = await Promise.all([visitor.comeBack(address), visitor.comeBack(address)])
  assert.equal(both.filter((each) => each === `${ORIGIN}/you`).length, 1)
  assert.equal(await count("sessions"), 1)
  assert.equal(await visitor.comeBack(address), `${ORIGIN}/`)
  assert.equal((await visitor.me())?.did, alice.did)
})

test("nobody can find out by counting that somebody was here once", async () => {
  // Everybody can ask what became of <did>#<id>, and hears it if they have deleted everything.
  const numbers: bigint[] = []
  for (let n = 0; n < 4; n++) {
    const somebody = { did: newDid(), handle: `counted${n}.test` }
    fake.people.push(somebody)
    const visitor = new Visitor()
    await visitor.signIn(somebody.did)
    numbers.push(BigInt(visitor.cookies.get(WHO_COOKIE)!.split("#")[1]!))
  }
  const inOrder = numbers.toSorted((a, b) => (a < b ? -1 : 1))
  for (const [i, number] of inOrder.slice(1).entries()) assert.ok(number - inOrder[i]! > 1e9, String(inOrder))
})

test("whoever does not say yes does not get anywhere", async () => {
  const visitor = new Visitor()
  for (const request of [
    { back: "/" },
    { back: "/", agreed: "" },
    { agreed: "2026-12" },
    { back: 7, agreed: "x" },
    null,
  ])
    assert.equal((await visitor.ask(request)).status, 400, JSON.stringify(request))
  assert.equal(await count("signins"), 0)
  const stranger = await visitor.open("/api/signin", { method: "POST", body: '{"back":"/","agreed":"x"}' })
  assert.equal(stranger.status, 409, "a page on another site cannot start it")
})

test("a handle that nobody has is not the same as no answer", async () => {
  const visitor = new Visitor()
  for (const handle of [
    "nobody.test",
    "someone@example.com",
    "https://evil.example/",
    "a b/c",
    "..",
    "bsky.app/profile/",
  ])
    assert.deepEqual(await visitor.start({ handle }), { problem: "handle" }, handle)
  // This one still leads to somebody, who says that they have another one by now.
  fake.people.push({ did: newDid(), handle: "new.test", formerly: "old.test" })
  assert.deepEqual(await visitor.start({ handle: "old.test" }), { problem: "handle" })

  assert.equal(await count("signins"), 0)
  fake.trouble = (what) => (what.startsWith("par") || what === "directions" ? 503 : undefined)
  assert.deepEqual(await visitor.start(), { problem: "unreachable" })
  assert.deepEqual(await visitor.start({ handle: "alice.test" }), { problem: "unreachable" })
  const nowhere = new Visitor(server.another({ bluesky: createBluesky("http://127.0.0.1:1") }))
  const log = mock.method(console, "error", () => {})
  assert.deepEqual(await nowhere.start(), { problem: "unreachable" })
  assert.deepEqual(await nowhere.start({ handle: "alice.test" }), { problem: "unreachable" })
  // Whoever runs the site can see what it was.
  const lines = log.mock.calls.map((call) => call.arguments.join(" "))
  assert.equal(lines.length, 2)
  for (const line of lines) assert.match(line, /^A sign-in could not begin: ".+ fetch failed: .+"$/)
})

test("the way back never leads to another site", async () => {
  const visitor = new Visitor()
  const evil = ["https://evil.example/", "//evil.example", "/\\evil.example", "/\t/evil.example", "javascript:alert(1)"]
  for (const back of [...evil, "http://127.0.0.1:3000@evil.example", "http://127.0.0.1:3001/"])
    assert.equal(await visitor.signIn(alice.did, { back }), `${ORIGIN}/`, back)
  assert.equal(new URL(await visitor.signIn(alice.did, { back: "/.//evil.example" })).origin, ORIGIN)
  // Nor does it matter where somebody claims to be.
  const lost = new Visitor(server.app, "http://evil.example")
  const { url } = await lost.start({ back: "/you" })
  assert.equal(await lost.comeBack(fake.decide(url!, alice.did)), `${ORIGIN}/you`)
})

test("one address can start only so many", async () => {
  const visitor = new Visitor()
  const all = await Promise.all(Array.from({ length: 31 }, () => visitor.ask({ back: "/", agreed: "x" })))
  assert.deepEqual(
    all
      .map(({ status }) => status)
      .sort()
      .slice(-2),
    [200, 429],
  )
  assert.ok((await new Visitor().start()).url)
})

describe("the page", () => {
  const { fetch } = globalThis
  /** Just as much of a browser as it takes. */
  const put = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  const storage = () => {
    const items = new Map<string, string>()
    return {
      getItem: (name: string) => items.get(name) ?? null,
      setItem: (name: string, value: string) => void items.set(name, value),
      removeItem: (name: string) => void items.delete(name),
    }
  }
  let reloads = 0
  /** Where the page goes. What it does after that moment has to wait for the clock. */
  let leaves: Promise<string>
  beforeEach(() => {
    reloads = 0
    put("sessionStorage", storage())
    put("localStorage", storage())
    leaves = new Promise((done) => {
      const assign = (address: string) => {
        mock.timers.enable({ apis: ["setTimeout"] })
        done(address)
      }
      put("location", { pathname: "/q/7", search: "?x=1", assign, reload: () => reloads++ })
    })
  })
  afterEach(() => {
    mock.timers.reset()
    globalThis.fetch = fetch
    for (const name of ["sessionStorage", "localStorage", "location"]) Reflect.deleteProperty(globalThis, name)
    closeAll()
  })
  type Sent = RequestInit & { headers: Record<string, string> }
  /** Who replies to the page. The server runs in here as well, and still gets to talk to Bluesky. */
  const serve = (reply: (path: string, init: Sent) => Promise<Response>) => {
    globalThis.fetch = (to, init) => (String(to).startsWith("/") ? reply(String(to), init as Sent) : fetch(to, init))
  }
  const isIn = (visitor: Visitor) => serve((path, init) => visitor.open(path, init))
  /** What somebody finds who has signed in, and comes back to this page now. */
  const waiting = () => {
    put("location", { ...location, search: "?signin=1" })
    return page.comeBack(`${alice.did}#1`)
  }
  const isAway = () => serve(() => Promise.reject(new TypeError("Failed to fetch")))

  test("leaves for Bluesky, and what somebody has tapped is still there when they are back", async () => {
    const visitor = new Visitor()
    isIn(visitor)
    const answer = { id: "7", choice: 1 } as const
    const busy = page.signIn({ handle: "@alice.test", answer })
    const url = await leaves
    let isBusy = true
    void busy.then(() => {
      isBusy = false
    })
    mock.timers.tick(4_000)
    await Promise.resolve()
    assert.ok(isBusy, "the other page may take a moment")
    mock.timers.tick(1_000)
    assert.equal(await busy, null)
    mock.timers.reset()

    const { pathname, search } = new URL(await visitor.arrive(fake.decide(url, alice.did)))
    assert.equal((await visitor.me())?.did, alice.did)
    assert.equal((await row(alice))?.agreed_to, page.AGREED)
    put("location", { pathname, search })
    assert.equal(page.readProblem(pathname + search), "/q/7?x=1")
    assert.equal(page.signInProblem.get(), null)
    const who = visitor.cookies.get(WHO_COOKIE)
    assert.deepEqual(page.comeBack(who), { answer })
    assert.deepEqual(page.comeBack(who), {}, "it only counts once")
  })

  test("gives what waits to nobody but the one who has just signed in", () => {
    const answer = { id: "7", choice: 1 } as const
    const bob = `${newDid()}#13`
    for (const [search, who] of [
      // They have gone back, or have pressed Deny, and Bob has signed in on another tab meanwhile.
      ["", bob],
      ["?signin=cancelled", bob],
      ["?signin=failed", bob],
      // It has worked, and he was quicker than this page.
      ["?signin=12", bob],
      ["?signin=3", bob],
      ["?signin=13", null],
      ["?signin=", null],
    ] as const) {
      put("location", { pathname: "/", search })
      page.keepForLater({ answer })
      assert.equal(page.comeBack(who), null, search)
      put("location", { pathname: "/", search: "?signin=13" })
      assert.deepEqual(page.comeBack(bob), {}, "and it is gone")
    }
  })

  test("goes to where one makes an account, and an answer from an earlier try stays behind", async () => {
    isIn(new Visitor())
    page.keepForLater({ answer: { id: "7", choice: 1 } })
    void page.signIn({ create: true })
    await leaves
    assert.deepEqual(asked(), ["par hint=null prompt=create"])
    assert.deepEqual(waiting(), {})
  })

  test("says what is in the way, and stays", async () => {
    isIn(new Visitor())
    const answer = { id: "7", choice: 1 } as const
    assert.equal(await page.signIn({ handle: "nobody.test", answer }), "handle")
    assert.deepEqual(waiting(), {}, "they may still give up")
    fake.trouble = () => 500
    assert.equal(await page.signIn(), "unreachable")

    serve(async () => Response.json({}, { status: 429 }))
    assert.equal(await page.signIn(), "limit")
    serve(async () => Response.json({}, { status: 503 }))
    assert.equal(await page.signIn(), "offline")
    isAway()
    assert.equal(await page.signIn(), "offline")
    assert.equal(reloads, 0)
    serve(async () => Response.json({}, { status: 409 }))
    assert.equal(await page.signIn(), "offline")
    assert.equal(reloads, 1, "it is too old, and the next one can")
  })

  test("reads what came of it from the address, and takes it out", () => {
    for (const [address, rest, problem] of [
      ["/topics?signin=cancelled", "/topics", "cancelled"],
      ["/?sort=new&signin=other-browser&q=a+b", "/?sort=new&q=a+b", "other-browser"],
      ["/?signin=12", "/", null],
      // Somebody has made up this link, and the browser would take it for an address on another site.
      ["//evil.example/?signin=failed", "/evil.example/", "failed"],
      ["/?q=signin", null, null],
      ["/", null, null],
    ] as const) {
      page.signInProblem.set(null)
      assert.equal(page.readProblem(address), rest, address)
      assert.equal(page.signInProblem.get(), problem, address)
    }
  })

  test("lets go of what waits after an hour, and can do without storage", (t) => {
    const answer = { id: "7", choice: 0 } as const
    const question = { id: "u_12345678", topicId: "tech", body: "Does a question wait as well?", createdAt: 5 }
    let now = Date.now()
    t.mock.method(Date, "now", () => now)
    for (const asked of [{ answer }, { question }]) {
      page.keepForLater(asked)
      now += 59 * 60_000
      assert.deepEqual(waiting(), asked)
      page.keepForLater(asked)
      now += 61 * 60_000
      assert.deepEqual(waiting(), {})
    }

    Reflect.deleteProperty(globalThis, "sessionStorage")
    page.keepForLater({ answer })
    assert.deepEqual(waiting(), {})
  })

  test("remembers who was here last", async () => {
    page.lastHandle.set("alice.test")
    // Not from the memory of this page, but from the browser's.
    const next: string = "../src/lib/signin.ts?next"
    const { lastHandle }: typeof page = await import(next)
    assert.equal(lastHandle.get(), "alice.test")
    lastHandle.set(null)
    assert.equal(localStorage.getItem("cohere:handle"), null)
  })

  test("signs out, but not before the last answer has been sent", async () => {
    const [id] = (await addQuestions(server.sql, 1)) as [string]
    const ann = openBrowser(server.app, undefined, 60_000)
    await ann.engine.flush()
    const other = await ann.visit()
    ann.engine.answer(id, 1)
    isAway()
    await assert.rejects(page.signOut(ann.engine))
    serve(async () => Response.json({}, { status: 503 }))
    await assert.rejects(page.signOut(ann.engine))
    serve(async (path, init) => {
      const headers = { ...init.headers, cookie: String(ann.cookies) }
      return ann.cookies.keep(await server.app.request(path, { ...init, headers }))
    })
    assert.equal(other.misplaced, 0)
    await page.signOut(ann.engine)
    assert.equal(await leaves, "/")
    mock.timers.reset()
    assert.equal(String(ann.cookies), "")
    // Nobody has to look at it first. It may be in a window of its own, next to this one.
    await until(() => other.misplaced === 1, "the other tab has heard of it")
    const of = server.sql`user_id = ${ann.account.id}::bigint`
    assert.deepEqual([...(await server.sql`select choice from votes where ${of}`)], [{ choice: 1 }])
    assert.equal((await server.sql`select from sessions where ${of}`).length, 0)
    assert.equal((await ann.saved(ann.store.who))?.votes.length, 1, "it is still here when they come back")
  })

  test("says what has not been sent yet, and signs out all the same if somebody insists", async () => {
    const [one, two] = (await addQuestions(server.sql, 2, "unsent")) as [string, string]
    const ann = openBrowser(server.app, undefined, 60_000)
    await ann.engine.flush()
    ann.state.network = async (path, _init, go) =>
      path === "/api/push" ? Response.json({ error: "unavailable" }, { status: 503 }) : go()
    ann.engine.answer(one, 1)
    ann.engine.answer(two, -1)
    serve(async (path, init) => {
      const headers = { ...init.headers, cookie: String(ann.cookies) }
      return ann.cookies.keep(await server.app.request(path, { ...init, headers }))
    })
    await assert.rejects(page.signOut(ann.engine), (error) => error instanceof page.Unsent && error.count === 2)
    const count = async () => (await server.sql`select from sessions where user_id = ${ann.account.id}::bigint`).length
    assert.equal(await count(), 1, "nobody has signed out")

    await page.signOut(ann.engine, { anyway: true })
    assert.equal(await leaves, "/")
    assert.equal(await count(), 0)
    const waiting = (await ann.saved(ann.store.who))?.votes.map(({ dirty }) => dirty)
    assert.deepEqual(waiting, [true, true], "they are kept for when she is back")
  })
})

test("what people type", () => {
  for (const [typed, handle] of [
    ["Alice", "alice.bsky.social"],
    [" @alice.bsky.social\u200e", "alice.bsky.social"],
    ["\u202aalice.com\u202c", "alice.com"],
    ["https://bsky.app/profile/alice.com/post/3k", "alice.com"],
    ["bsky.app/profile/alice.com", "alice.com"],
    ["at://alice.com", "alice.com"],
    [alice.did, alice.did],
    ["alice@example.com", null],
    ["http://169.254.169.254", null],
    ["169.254.169.254", null],
    ["localhost:3000", null],
  ] as const)
    assert.equal(toHandle(typed), handle, typed)
})

describe("where there is https", () => {
  const origin = "https://polls.test"
  const start = () => server.another({ origin: () => origin })
  const keysOf = async (app: Hono) => {
    const response = await new Visitor(app, origin).open("/oauth-client-metadata.json")
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-type"), "application/json")
    return (await response.json()) as { client_id: string; redirect_uris: string[]; jwks: { keys: { d?: string }[] } }
  }

  test("the site has a key of its own, which all servers share", async () => {
    // Both of them need it for the first time, at the same moment.
    const [one, two] = await Promise.all([keysOf(start()), keysOf(start())])
    assert.deepEqual(one, two)
    assert.deepEqual(await keysOf(start()), one)
    assert.deepEqual(
      [one.client_id, one.redirect_uris],
      [`${origin}/oauth-client-metadata.json`, [`${origin}/api/signin/callback`]],
    )
    assert.equal(one.jwks.keys.length, 1)
    assert.ok(!("d" in one.jwks.keys[0]!), "the private half stays here")
    assert.equal((await new Visitor().open("/oauth-client-metadata.json")).status, 404, "in development there is none")
  })

  test("nobody keeps what it says about itself while the database is away", async () => {
    await server.sql`alter table secrets rename to lost`
    try {
      const response = await new Visitor(start(), origin).open("/oauth-client-metadata.json")
      assert.deepEqual([response.status, response.headers.get("cache-control")], [503, "no-store"])
    } finally {
      await server.sql`alter table lost rename to secrets`
    }
  })

  test("it signs for itself, and the cookies are for this site alone", async () => {
    const app = start()
    const { client_id, jwks } = await keysOf(app)
    fake.apps.set(client_id, jwks as never)
    const visitor = new Visitor(app, origin)
    assert.equal(await visitor.signIn(alice.did, { handle: "alice.test" }), `${origin}/`)
    assert.deepEqual(
      String(visitor.cookies)
        .replace(/=[^;]+/g, "")
        .split("; "),
      ["__Host-signin", "__Host-session", "cohere_who"],
    )

    await server.sql`delete from secrets`
    const thief = new Visitor(start(), origin)
    assert.deepEqual(await thief.start(), { problem: "unreachable" }, "nobody else can pass for this site")
  })
})
