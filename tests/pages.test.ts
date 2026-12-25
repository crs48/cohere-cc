import assert from "node:assert/strict"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { brotliDecompressSync } from "node:zlib"
import { connect } from "../server/db.ts"
import { PROTOCOL, type SyncResponse } from "../shared/protocol.ts"
import { addQuestions, handleOf, newDid, newQuestion, person, startServer, type TestServer } from "./helpers.ts"

let server: TestServer
let app: TestServer["app"]
let directory: string
before(async () => {
  directory = await mkdtemp(join(tmpdir(), "cohere-site-"))
  await mkdir(join(directory, "assets"))
  await writeFile(
    join(directory, "index.html"),
    `<!doctype html><html><head><!--meta--><title>Dev</title><!--/meta--></head><body><div id="root"><div data-page="home"><h2><!--heading--></h2></div></div><!--snapshot--></body></html>`,
  )
  await writeFile(join(directory, "assets", "app-abc123.js"), "console.log(1)")
  await writeFile(join(directory, "assets", "app-abc123.js.br"), "compressed")
  await writeFile(join(directory, "sw.js"), "// worker")
  server = await startServer()
  app = server.another({ site: directory })
})
after(() => server.close())

const snapshotIn = (html: string): SyncResponse | null => {
  const match = html.match(/<script type="application\/json" id="snapshot">(.*?)<\/script>/s)
  return match ? JSON.parse(match[1]!) : null
}

test("a first visit carries the questions with it", async () => {
  const [id] = (await addQuestions(server.sql, 1, "page")) as [string]
  const response = await app.request("/")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("cache-control"), "private, no-cache")
  assert.match(response.headers.get("content-security-policy")!, /default-src 'self'.*frame-ancestors 'none'/)
  const html = await response.text()
  assert.match(html, /<title>Cohere<\/title>/)
  assert.ok(!html.includes("<!--"))
  const snapshot = snapshotIn(html)!
  assert.equal(snapshot.reset, true)
  assert.equal(snapshot.me, null)
  assert.ok(snapshot.questions.some((q) => q.id === id))
})

/** What stands there until the app has started: which shape the page has, and the words at its top. */
const waitingIn = (html: string) => html.match(/<div data-page="(\w+)"><h2>(.*?)<\/h2>/s)?.slice(1)

test("while the app starts, the page says already where you are", async () => {
  const [id] = (await addQuestions(server.sql, 1, "wait")) as [string]
  const ann = person(server.app)
  await ann.push({ [id]: 1 })
  const waiting = async (path: string, headers = {}) => waitingIn(await (await app.request(path, { headers })).text())
  assert.deepEqual(await waiting("/"), ["home", "Questions"], "somebody new is told what this is")
  assert.deepEqual(await waiting("/", { cookie: ann.account!.cookie }), ["list", "Questions"])
  assert.deepEqual(await waiting("/t/topic-a"), ["topic", "Topic A"])
  assert.deepEqual(await waiting(`/q/${id}`), ["question", "Is this wait-001 a question?"])
  assert.deepEqual(await waiting("/topics"), ["page", "Topics"])
  assert.deepEqual(await waiting("/shell"), ["list", "Questions"])
})

test("the owner's address is only there if there is one", async () => {
  const contact = "owner@example.com"
  const reachable = server.another({ site: directory, contact })
  assert.equal(snapshotIn(await (await app.request("/")).text())!.contact, null)
  assert.equal(snapshotIn(await (await reachable.request("/")).text())!.contact, contact)
  assert.equal((await person(reachable).sync()).contact, contact)
  assert.equal((await person(reachable).push({})).contact, contact)
})

test("the page says whether somebody reads new questions first", async () => {
  const waits = server.another({ site: directory, reviewQuestions: true })
  assert.equal(snapshotIn(await (await app.request("/ask")).text())!.review, false)
  assert.equal(snapshotIn(await (await waits.request("/ask")).text())!.review, true)
})

test("the owners' page is not for search engines", async () => {
  const response = await app.request("/review")
  assert.equal(response.status, 200)
  assert.equal(response.headers.get("x-robots-tag"), "noindex")
  assert.match(await response.text(), /<title>Review · Cohere<\/title>/)
  assert.equal((await app.request("/topics")).headers.get("x-robots-tag"), null)
})

const DESCRIPTION = "Agree, disagree or pass. Answer quick questions and see where everyone stands."
/** Every page is asked for by somebody who is signed out, and by somebody who is signed in. */
const bothWays = (cookie: string): Record<string, string>[] => [{}, { cookie }]
/** What the server says about an address, for link previews and search engines. */
const aboutIn = (html: string) => ({
  title: html.match(/<title>(.*?)<\/title>/)?.[1],
  heading: html.match(/<meta property="og:title" content="(.*?)">/)?.[1],
  descriptions: [...html.matchAll(/<meta (?:name|property)="(?:og:)?description" content="(.*?)">/g)].map(
    ([, it]) => it,
  ),
})

test("the pages about people and privacy open for everybody, and search engines may find them", async () => {
  const { cookie, ready } = person(server.app).account!
  await ready
  for (const [path, name] of [
    ["/people", "People"],
    ["/privacy", "Privacy"],
  ] as const) {
    for (const headers of bothWays(cookie)) {
      const response = await app.request(path, { headers })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get("x-robots-tag"), null)
      const html = await response.text()
      assert.deepEqual(aboutIn(html), {
        title: `${name} · Cohere`,
        heading: name,
        descriptions: [DESCRIPTION, DESCRIPTION],
      })
      assert.deepEqual(waitingIn(html), ["page", name])
      assert.equal(snapshotIn(html)?.me === null, !("cookie" in headers))
    }
  }
})

test("the address of somebody's page tells nobody who that is, or whether they are here", async () => {
  const [ann, shy, reader] = [person(server.app), person(server.app), person(server.app)].map((each) => each.account!)
  await Promise.all([ann, shy, reader].map((each) => each!.ready))
  await server.sql`update users set name = 'Ann Alder', handle = 'ann.example' where did = ${ann!.did}`
  await server.sql`update users set name = 'Ben Birch', handle = 'ben.example', private = true where did = ${shy!.did}`
  /** Everything but the questions, which are the same everywhere, and the address itself. */
  const open = async (id: string, headers: Record<string, string>) => {
    const response = await app.request(`/u/${id}`, { headers })
    assert.equal(response.status, 200, id)
    assert.equal(response.headers.get("x-robots-tag"), "noindex", id)
    const html = await response.text()
    const { origin, pathname } = new URL(html.match(/<meta property="og:url" content="(.*?)">/)![1]!)
    assert.ok(pathname.startsWith("/u/"), origin)
    return html.replace(/<script type="application\/json".*?<\/script>/s, "").replace(/(og:url" content=").*?"/, '$1"')
  }
  for (const headers of bothWays(reader!.cookie)) {
    const nobody = await open(newDid(), headers)
    assert.deepEqual(aboutIn(nobody), {
      title: "Profile · Cohere",
      heading: "Profile",
      descriptions: [DESCRIPTION, DESCRIPTION],
    })
    assert.deepEqual(waitingIn(nobody), ["page", "Profile"])
    const nonsense = ["nobody", "did:plc:", "did:web:example.com", "%00", "%E0%A4%A", "%F0%9F%A6%8B", "x".repeat(2_000)]
    for (const id of [ann!.did, shy!.did, reader!.did, ...nonsense]) assert.equal(await open(id, headers), nobody, id)
  }
})

test("whoever wants to be shown to nobody who is signed out is in no page but their own", async () => {
  const [shy, reader] = [person(server.app), person(server.app)]
  const question = newQuestion("Should people be left alone if that is what they want?")
  await shy.push([], [question])
  await reader.push({})
  const { did, cookie } = shy.account!
  const [name, handle] = ["Shy Sequoia", "shy-sequoia.example"]
  await server.sql`update users set ${server.sql({ name, handle, private: true })} where did = ${did}`
  const fresh = server.another({ site: directory })
  const open = async (path: string, headers = {}) => (await fresh.request(path, { headers })).text()
  for (const headers of bothWays(reader.account!.cookie)) {
    for (const path of ["/", "/people", `/q/${question.id}`, `/u/${did}`]) {
      const html = await open(path, headers)
      assert.ok(snapshotIn(html)!.questions.some(({ id }) => id === question.id))
      // Whoever has the address of their page has got their DID from somewhere else.
      const found = [name, handle, did].filter((each) => html.replace(`/u/${did}`, "").includes(each))
      assert.deepEqual(found, [], path)
    }
  }
  const { me } = snapshotIn(await open("/", { cookie }))!
  assert.deepEqual([me?.did, me?.name, me?.handle], [did, name, handle])
})

test("somebody we know gets their own answers, and nobody else does", async () => {
  const [id] = (await addQuestions(server.sql, 1, "mine")) as [string]
  const ann = person(server.app)
  await ann.push({ [id]: 1 })
  const { did, id: number, cookie } = ann.account!
  const html = await (await app.request("/", { headers: { cookie } })).text()
  assert.deepEqual(
    snapshotIn(html)!.votes.map((v) => v.slice(0, 2)),
    [[id, 1]],
  )
  assert.deepEqual(snapshotIn(html)!.me, { did, id: number, handle: handleOf(did), name: null, avatar: null })
  assert.ok(!html.includes(cookie.match(/session=([^;]+)/)![1]!), "what is in the cookie is not in the page")
  assert.deepEqual(snapshotIn(await (await app.request("/")).text())!.votes, [])
})

test("what people write cannot break out of the page", async () => {
  const nasty = `</script><script>alert("$& $1 'hi'")</script><!--snapshot--><!--heading--> data-page="home"`
  const question = newQuestion(nasty)
  const author = person(server.app)
  await author.push([], [question])
  await server.sql`update users set name = ${nasty} where did = ${author.account!.did}`
  const fresh = server.another({ site: directory })
  const html = await (await fresh.request(`/q/${question.id}`)).text()
  assert.equal(html.match(/<script/g)?.length, 1)
  assert.equal(html.match(/<\/script/g)?.length, 1)
  assert.ok(!html.includes("<script>alert"))
  assert.match(html, /<meta property="og:title" content="&#60;\/script&#62;/)
  assert.match(waitingIn(html)![1]!, /^&#60;\/script&#62;.*&#60;!--heading--&#62; data-page=&#34;home&#34;$/)
  assert.ok(snapshotIn(html)!.questions.some((q) => q.body === nasty && q.by?.name === nasty))
})

test("neither can what they are called, or an address that somebody has made up", async () => {
  const nasty = `</script><script>alert("$& $1 'hi'")</script><!--snapshot--><!--heading--> data-page="home" x="`
  const question = newQuestion("Is this somebody with a strange name?")
  const author = person(server.app)
  await author.push([], [question])
  const { did, cookie } = author.account!
  await server.sql`update users set ${server.sql({ name: nasty, handle: nasty, avatar: nasty })} where did = ${did}`
  const fresh = server.another({ site: directory })
  for (const path of ["/", "/people", "/you", `/q/${question.id}`, `/u/${did}`, `/u/${encodeURIComponent(nasty)}`]) {
    for (const headers of bothWays(cookie)) {
      const html = await (await fresh.request(path, { headers })).text()
      assert.equal(html.match(/<script/g)?.length, 1, path)
      assert.equal(html.match(/<\/script/g)?.length, 1, path)
      assert.equal(html.match(/<div data-page="/g)?.length, 1, path)
      assert.ok(!html.includes("<!--"), path)
      // Every one of them has nothing but a name and a value.
      for (const [tag] of html.matchAll(/<meta [^>]*>/g)) assert.match(tag, /^<meta \w+="[\w:]+" content="[^"]*">$/)
      const { me, questions } = snapshotIn(html)!
      const { by } = questions.find(({ id }) => id === question.id)!
      for (const each of [by, ...(me ? [me] : [])])
        assert.deepEqual([each?.name, each?.handle, each?.avatar], [nasty, nasty, nasty])
    }
  }
})

test("link previews name the question or the topic", async () => {
  const [id] = (await addQuestions(server.sql, 1, "og")) as [string]
  const question = await (await app.request(`https://cohere.test/q/${id}`)).text()
  assert.match(question, /<meta property="og:title" content="Is this og-001 a question\?">/)
  assert.match(question, new RegExp(`<meta property="og:url" content="https://cohere\\.test/q/${id}">`))
  assert.match(question, /<meta property="og:image" content="https:\/\/cohere\.test\/og\.png">/)
  assert.match(await (await app.request("/t/topic-a")).text(), /<title>Topic A · Cohere<\/title>/)
})

test("link previews point to the address the visitor used, whatever others use", async () => {
  const image = async (host: string) =>
    (await (await app.request(`https://${host}/`)).text()).match(/og:image" content="([^"]*)"/)?.[1]
  assert.equal(await image("somebody-else.test"), "https://somebody-else.test/og.png")
  assert.equal(await image("cohere.test"), "https://cohere.test/og.png")
  assert.equal(await image("cohere.test"), "https://cohere.test/og.png")
})

test("unknown addresses are a 404 that still opens the app", async () => {
  const strange = ["/q/%00", "/t/%E0%A4%A", "/wp-login.php", "/a/b/c", "/u/", "/u/did:plc:ann/more", "/people/ann"]
  for (const path of ["/q/nope", "/t/nope", ...strange]) {
    const response = await app.request(path)
    assert.equal(response.status, 404, path)
    const html = await response.text()
    assert.match(html, /<div id="root">/)
    assert.equal(snapshotIn(html), null, "robots that try every address get a small page")
  }
  const gone = (name: string, dest: string) => app.request(`/assets/${name}`, { headers: { "sec-fetch-dest": dest } })
  assert.equal((await gone("gone.css", "style")).status, 404)
  assert.equal((await gone("gone.js", "empty")).status, 404, "the service worker must not keep it")
  const old = await gone("gone.js", "script")
  assert.equal(old.status, 200)
  assert.match(old.headers.get("content-type")!, /javascript/)
  assert.equal(old.headers.get("cache-control"), "no-store")
  assert.match(await old.text(), /location\.reload\(\)/, "a page from before an update fetches itself again")
  assert.equal((await app.request("/api/nope", { headers: { "x-cohere-protocol": String(PROTOCOL) } })).status, 404)
})

test("compression and caching", async () => {
  const home = await app.request("/", { headers: { "accept-encoding": "gzip, deflate, br" } })
  assert.equal(home.headers.get("content-encoding"), "br")
  assert.ok(snapshotIn(brotliDecompressSync(Buffer.from(await home.arrayBuffer())).toString()))

  const script = await app.request("/assets/app-abc123.js", { headers: { "accept-encoding": "br" } })
  assert.equal(script.headers.get("content-encoding"), "br")
  assert.equal(script.headers.get("cache-control"), "public, max-age=31536000, immutable")
  assert.match(script.headers.get("content-type")!, /javascript/)
  assert.equal((await app.request("/sw.js")).headers.get("cache-control"), "no-cache")
  assert.equal((await app.request("/index.html")).headers.get("location"), "/")
})

test("in a rush everybody gets a page, if not always with the questions in it", async () => {
  const [id] = (await addQuestions(server.sql, 1, "rush")) as [string]
  const busy = server.another({ site: directory, behindProxy: true })
  const visit = async (ip: string) => {
    const response = await busy.request(`/q/${id}`, { headers: { "x-real-ip": ip } })
    assert.equal(response.status, 200)
    return snapshotIn(await response.text()) !== null
  }
  const visits = await Promise.all(Array.from({ length: 3_000 }, () => visit("198.51.100.4")))
  const complete = visits.filter(Boolean).length
  assert.ok(complete >= 2_000 && complete < 2_900, `${complete} of 3,000 pages with questions in them`)
  assert.equal(await visit("198.51.100.5"), true, "others do not notice")
})

test("the offline shell has no data in it", async () => {
  const html = await (await app.request("/shell")).text()
  assert.equal(snapshotIn(html), null)
  assert.match(html, /<div id="root">/)
})

test("if the database fails half way, somebody we know still gets a page that their browser can read", async () => {
  const ann = person(server.app)
  await ann.sync()
  // It still knows who she is, and then not what she has said.
  await server.sql`alter table votes rename to lost`
  try {
    const headers = { cookie: ann.account!.cookie, "accept-encoding": "gzip, deflate, br" }
    const response = await app.request("/you", { headers })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get("content-encoding"), null, "nothing here is compressed")
    const html = await response.text()
    assert.match(html, /<div id="root">/)
    assert.equal(snapshotIn(html), null)
  } finally {
    await server.sql`alter table lost rename to votes`
  }
})

test("without the database there is still a page, for whoever comes from wherever", async () => {
  const lost = connect("postgres://nobody@127.0.0.1:1/nothing")
  const alone = server.another({ site: directory, sql: lost })
  for (const path of ["/", "/topics", "/t/topic-a", "/q/some-question", "/people", "/u/did:plc:somebody"]) {
    for (const cookie of ["", "session=something"]) {
      const response = await alone.request(path, { headers: { cookie } })
      assert.equal(response.status, 200, path)
      const html = await response.text()
      assert.match(html, /<div id="root">/)
      assert.equal(snapshotIn(html), null)
    }
  }
  assert.equal((await alone.request("/healthz")).status, 200, "a restart would not bring the database back")
  await lost.end()
})
