import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { seed } from "../server/migrate.ts"
import { askedByVisitor, checkBody, tidyBody } from "../shared/ask.ts"
import { newQuestion, person, root, startServer, type TestServer } from "./helpers.ts"

let server: TestServer
before(async () => {
  server = await startServer()
})
after(() => server.close())

interface Area {
  id: string
  topics: { id: string; questions: { id: string; body: string }[] }[]
}
const readSeed = async (): Promise<Area[]> => JSON.parse(await readFile(join(root, "seed", "questions.json"), "utf8"))

/** Seed from an edited copy of the file, as if you had changed it and deployed. */
async function seedWith(edit: (areas: Area[]) => void): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "cohere-seed-"))
  const areas = await readSeed()
  edit(areas)
  await mkdir(join(directory, "seed"))
  await writeFile(join(directory, "seed", "questions.json"), JSON.stringify(areas))
  await seed(server.sql, directory)
}
const live = async (id: string) =>
  (await server.sql`select body, status, changed_xid::text from questions where id = ${id}`)[0]

test("every starter question follows the rules everybody else has to follow", async () => {
  const questions = (await readSeed()).flatMap((area) => area.topics.flatMap((topic) => topic.questions))
  assert.ok(questions.length >= 400)
  for (const { id, body } of questions) {
    assert.equal(checkBody(body), null, id)
    assert.equal(tidyBody(body), body, id)
    assert.equal(askedByVisitor(id), false, id)
  }
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length)
})

test("somebody who already asked the same thing keeps their question", async () => {
  const first = (await readSeed())[0]!.topics[0]!.questions[0]!
  const theirs = newQuestion(first.body.toUpperCase())
  await person(server.app).push([[theirs.id, 1, Date.now()]], [theirs])
  await seed(server.sql, root)
  assert.equal(await live(first.id), undefined)
  assert.equal((await live(theirs.id))?.status, "live")
  const [count] = await server.sql`select count(*)::int as n from questions`
  assert.equal(count!.n, (await readSeed()).flatMap((a) => a.topics.flatMap((t) => t.questions)).length)
})

test("starting again changes nothing", async () => {
  const before =
    await server.sql`select id, changed_xid::text from questions union all select id, changed_xid::text from topics order by 1`
  await Promise.all([seed(server.sql, root), seed(server.sql, root)])
  const after =
    await server.sql`select id, changed_xid::text from questions union all select id, changed_xid::text from topics order by 1`
  assert.deepEqual([...after], [...before])
})

test("what you delete stays away", async () => {
  const last = (await readSeed()).at(-1)!
  const [topic, neighbour] = last.topics as [Area["topics"][0], Area["topics"][0]]
  const single = neighbour.questions[0]!
  await server.sql`delete from questions where id = ${single.id} or topic_id = ${topic.id}`
  await server.sql`delete from topics where id = ${topic.id}`
  // Not even something new in the file can bring back the topic it belongs to.
  await seedWith((areas) => {
    areas.at(-1)!.topics[0]!.questions.push({ id: "new-one-001", body: "Is there still a place for this one?" })
  })
  assert.equal(await live(single.id), undefined)
  assert.equal(await live("new-one-001"), undefined)
  assert.equal((await server.sql`select from topics where id = ${topic.id}`).length, 0)
  assert.equal((await live(neighbour.questions[1]!.id))?.status, "live")
})

test("fixing the wording keeps the answers, and a hidden question stays hidden", async () => {
  const [area] = await readSeed()
  const reworded = area!.topics[1]!.questions[0]!
  const hidden = area!.topics[1]!.questions[1]!
  await person(server.app).push({ [reworded.id]: 1 })
  await server.sql`update questions set status = 'hidden' where id = ${hidden.id}`
  await seedWith((areas) => {
    areas[0]!.topics[1]!.questions[0]!.body = "This wording is a good deal clearer than before."
    areas[0]!.topics[1]!.questions[1]!.body = "A new wording does not bring it back."
  })
  assert.equal((await live(reworded.id))?.body, "This wording is a good deal clearer than before.")
  assert.equal((await live(hidden.id))?.status, "hidden")
  const [stats] = await server.sql`select agree from question_stats where question_id = ${reworded.id}`
  assert.equal(stats!.agree, 1)
})
