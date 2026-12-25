import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { after, before, test } from "node:test"
import { connect } from "../server/db.ts"
import { PROTOCOL, PROTOCOL_HEADER, WHO_HEADER } from "../shared/protocol.ts"
import { REVIEW_HEADER } from "../shared/review.ts"
import { heldUp, NOWHERE, newDatabase, newQuestion, root, signIn, until } from "./helpers.ts"

/** The server the way it is started in production, with nothing but settings. */

const KEY = "correct horse battery staple"

let database: Awaited<ReturnType<typeof newDatabase>>
before(async () => {
  database = await newDatabase()
})
after(() => database.drop())

/** Starts it, does something with it, stops it, and returns what it has written meanwhile. */
async function run(
  settings: Record<string, string>,
  visit: (site: string, stop: () => void) => Promise<void>,
): Promise<string> {
  const { NEW_QUESTIONS: _, REVIEW_KEY: __, PUBLIC_URL: ___, RAILWAY_PUBLIC_DOMAIN: ____, ...env } = process.env
  const given = { DATABASE_URL: database.url, NODE_ENV: "production", PORT: "0", BLUESKY_API: NOWHERE }
  const server = spawn(process.execPath, ["--no-warnings", "server/main.ts"], {
    cwd: root,
    env: { ...env, ...given, ...settings },
  })
  let said = ""
  const port = new Promise<string>((done, fail) => {
    server.once("exit", () => fail(new Error(`The server did not start:\n${said}`)))
    for (const output of [server.stdout, server.stderr]) {
      output.on("data", (text) => {
        said += text
        const [, port] = said.match(/listening on port (\d+)/) ?? []
        if (port) done(port)
      })
    }
  })
  const stop = () => void server.kill()
  try {
    await visit(`http://127.0.0.1:${await port}`, stop)
  } finally {
    stop()
    if (server.exitCode === null) await once(server, "exit")
  }
  assert.equal(server.exitCode, 0, "it was told to stop, and did, in its own time")
  return said
}

const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), "content-type": "application/json" }
/** What becomes of a new question. */
async function ask(site: string, body: string): Promise<string> {
  const sql = connect(database.url, { max: 1 })
  const { who, cookie, ready } = signIn(sql)
  await ready.finally(() => sql.end())
  const question = newQuestion(body, "ai-safety")
  const push = { epoch: null, since: 0, votesSince: 0, votes: [], questions: [question] }
  const init = { method: "POST", headers: { ...headers, [WHO_HEADER]: who, cookie }, body: JSON.stringify(push) }
  const response = await fetch(`${site}/api/push`, init)
  return ((await response.json()) as { asked: { status: string }[] }).asked[0]!.status
}
const open = async (site: string, key: string) =>
  (await fetch(`${site}/api/review`, { headers: { ...headers, [REVIEW_HEADER]: encodeURIComponent(key) } })).status

test("new questions wait unless the settings clearly say otherwise", async () => {
  const nobody = await run({}, async (site) => {
    assert.equal(await ask(site, "Does this one have to wait?"), "review")
    assert.equal(await open(site, KEY), 404)
  })
  assert.match(nobody, /New questions will wait, and nobody can approve them without REVIEW_KEY\./)

  const short = await run({ REVIEW_KEY: "swordfish", NEW_QUESTIONS: "yes" }, async (site) => {
    assert.equal(await ask(site, "Does this one have to wait as well?"), "review")
    assert.equal(await open(site, "swordfish"), 404, "easy to guess is as good as none")
  })
  assert.match(short, /REVIEW_KEY is too short to be safe\. It needs 20 characters\.\nNew questions will wait/)
  assert.doesNotMatch(short, /swordfish/, "not even a bad key is written down")

  const ready = await run({ REVIEW_KEY: ` ${KEY}\n` }, async (site) => {
    assert.equal(await open(site, KEY), 200)
    assert.equal(await open(site, "something else entirely"), 403)
  })
  assert.doesNotMatch(ready, /REVIEW_KEY|horse|something else/)

  const live = await run({ NEW_QUESTIONS: "Live" }, async (site) => {
    assert.equal(await ask(site, "Is this one there at once?"), "live")
  })
  assert.doesNotMatch(live, /REVIEW_KEY/)
})

test("a server that has to stop answers whoever is waiting, and then it is gone", async () => {
  const sql = connect(database.url, { max: 2 })
  const { promise: held, resolve: letGo } = Promise.withResolvers<void>()
  try {
    await run({}, async (site, stop) => {
      const { who, cookie, ready } = signIn(sql)
      await ready
      const listening = await fetch(`${site}/api/live?protocol=${PROTOCOL}`)
      const locked = Promise.withResolvers<void>()
      const lock = sql.begin(async (tx) => {
        // Whatever sends the news to everybody never looks at these, so it does not have to wait as well.
        await tx`lock table votes`
        locked.resolve()
        await held
      })
      lock.catch(() => {}) // Whoever waits for it below hears of it.
      await locked.promise
      const waiting = fetch(`${site}/api/sync`, { headers: { ...headers, [WHO_HEADER]: who, cookie } })
      await until(async () => (await heldUp(sql)) === 1, "somebody waits for an answer")
      stop()
      await listening.text()
      const isOpen = () =>
        fetch(`${site}/healthz`).then(
          () => true,
          () => false,
        )
      await until(async () => !(await isOpen()), "nobody new gets in")
      letGo()
      await lock
      const answer = (await (await waiting).json()) as { questions: unknown[] }
      assert.ok(answer.questions.length > 0)
    })
  } finally {
    letGo()
    await sql.end()
  }
})

test("Bluesky is told where the site is", async () => {
  /** What the site says about itself, if there is anything that Bluesky could look at. */
  const describe = async (site: string) => {
    const response = await fetch(`${site}/oauth-client-metadata.json`)
    return response.ok ? ((await response.json()) as { client_id: string; redirect_uris: string[] }) : response.status
  }
  const at = async (settings: Record<string, string>, origin: string) => {
    await run(settings, async (site) => {
      const { client_id, redirect_uris } = (await describe(site)) as Exclude<
        Awaited<ReturnType<typeof describe>>,
        number
      >
      assert.deepEqual(
        [client_id, ...redirect_uris],
        [`${origin}/oauth-client-metadata.json`, `${origin}/api/signin/callback`],
      )
    })
  }
  await at({ RAILWAY_PUBLIC_DOMAIN: "polls.up.railway.app" }, "https://polls.up.railway.app")
  await at({ RAILWAY_PUBLIC_DOMAIN: "polls.up.railway.app", PUBLIC_URL: " https://polls.test/ " }, "https://polls.test")
  for (const settings of [{}, { PUBLIC_URL: "http://127.0.0.1:5173" }] as Record<string, string>[])
    await run(settings, async (site) => assert.equal(await describe(site), 404))
  // Whoever finds the site through a proxy is not on this computer, so that is not where to send them back to.
  const lost = await run({ BEHIND_PROXY: "1" }, async () => {})
  assert.match(lost, /Nobody can sign in until PUBLIC_URL says where the site is\./)
  for (const PUBLIC_URL of ["http://polls.test", "polls.test", "http://localhost:3000"])
    await assert.rejects(
      run({ PUBLIC_URL }, async () => {}),
      /PUBLIC_URL has to be the address of the site/,
    )
})
