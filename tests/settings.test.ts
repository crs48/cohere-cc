import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { after, before, test } from "node:test"
import { connect } from "../server/db.ts"
import { PROTOCOL, PROTOCOL_HEADER, WHO_HEADER } from "../shared/protocol.ts"
import { REVIEW_HEADER } from "../shared/review.ts"
import { newDatabase, newQuestion, root, signIn } from "./helpers.ts"

/** The server the way it is started in production, with nothing but settings. */

const KEY = "correct horse battery staple"

let database: Awaited<ReturnType<typeof newDatabase>>
before(async () => {
  database = await newDatabase()
})
after(() => database.drop())

/** Starts it, does something with it, and returns what it has written meanwhile. */
async function run(settings: Record<string, string>, visit: (site: string) => Promise<void>): Promise<string> {
  const { NEW_QUESTIONS: _, REVIEW_KEY: __, ...env } = process.env
  const server = spawn(process.execPath, ["--no-warnings", "server/main.ts"], {
    cwd: root,
    env: { ...env, DATABASE_URL: database.url, NODE_ENV: "production", PORT: "0", ...settings },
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
  try {
    await visit(`http://127.0.0.1:${await port}`)
  } finally {
    server.kill()
    if (server.exitCode === null) await once(server, "exit")
  }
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
