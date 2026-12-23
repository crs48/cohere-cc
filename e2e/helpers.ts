import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { createInterface } from "node:readline"
import { test as base, expect, type Locator, type Page } from "@playwright/test"
import postgres from "postgres"
import type { Choice, PushRequest, Question, SyncResponse, VoteRow } from "../shared/protocol.ts"

const DATABASE = process.env.TEST_DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere"

export const test = base.extend<{ noErrors: undefined }, { site: string }>({
  /**
   * The real server on a new database, for each of Playwright's workers. A test that fails is
   * tried again by a new worker, so the second attempt does not find the answers of the first.
   */
  site: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright insists on it
    async ({}, use) => {
      if (process.env.LIVE_URL) return use(new URL(process.env.LIVE_URL).origin)
      const name = `e2e_${randomBytes(6).toString("hex")}`
      const admin = postgres(DATABASE, { max: 1, onnotice: () => {} })
      await admin`create database ${admin(name)}`
      const url = new URL(DATABASE)
      url.pathname = `/${name}`
      const server = spawn(process.execPath, ["server/main.ts"], {
        env: { ...process.env, DATABASE_URL: url.href, NODE_ENV: "production", PORT: "0" },
        stdio: ["ignore", "pipe", "inherit"],
      })
      const port = new Promise<string>((done, fail) => {
        server.once("exit", () => fail(new Error("The server did not start")))
        createInterface({ input: server.stdout }).on("line", (line) => {
          const [, port] = line.match(/listening on port (\d+)/) ?? []
          if (port) done(port)
        })
      })
      await use(`http://localhost:${await port}`)
      server.kill()
      await once(server, "exit")
      await admin`drop database ${admin(name)} with (force)`
      await admin.end()
    },
    { scope: "worker" },
  ],
  baseURL: ({ site }, use) => {
    address = site
    return use(site)
  },
  /** Whatever else it checks, a test fails if a page throws an error or breaks the site's own security policy. */
  noErrors: [
    async ({ context }, use) => {
      const errors: string[] = []
      context.on("weberror", (error) => errors.push(error.error().stack ?? error.error().message))
      context.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text())
      })
      await use(undefined)
      // Some tests take the network away on purpose, and Safari complains when a page leaves before its answer comes.
      const network = /Failed to load resource|Fetch API cannot load|EventSource cannot load/
      expect(errors.filter((error) => !network.test(error))).toEqual([])
    },
    { auto: true },
  ],
})

export const rows = (page: Page): Locator => page.locator(".question-row")
export const row = (page: Page, text: string | RegExp): Locator => rows(page).filter({ hasText: text })
export const question = (page: Page, id: string): Locator =>
  rows(page).filter({ has: page.locator(`h3 a[href="/q/${id}"]`) })
export const idsOf = (rows: Locator): Promise<string[]> =>
  rows
    .getByRole("heading")
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")!.split("/").pop()!))
export const button = (within: Locator, name: "Agree" | "Pass" | "Disagree"): Locator =>
  within.getByRole("button", { name: new RegExp(`(^|% )${name}$`) })

let address = ""
const api = async (path: string, init: RequestInit = {}): Promise<SyncResponse> => {
  const headers = { "x-cohere-protocol": "1", "content-type": "application/json", ...init.headers }
  const response = await fetch(`${address}/api/${path}`, { ...init, headers })
  expect(response.status).toBe(200)
  return (await response.json()) as SyncResponse
}

/** Somebody else, who answers and asks through the same door as the app. */
export function somebody() {
  const key = crypto.randomUUID().replaceAll("-", "")
  const push = async (votes: VoteRow[], questions: Question[]) => {
    const body = { epoch: null, since: 0, votesSince: 0, votes, questions } satisfies PushRequest
    return api("push", { method: "POST", headers: { "x-cohere-key": key }, body: JSON.stringify(body) })
  }
  return {
    async answer(...answers: [questionId: string, choice: Choice][]): Promise<void> {
      await push(
        answers.map(([id, choice]) => [id, choice, Date.now()]),
        [],
      )
    },
    async ask(body: string, topicId: string): Promise<string> {
      const id = `u_${crypto.randomUUID().replaceAll("-", "")}`
      const { asked } = await push([], [{ id, topicId, body, createdAt: Date.now() }])
      expect(asked).toEqual([{ id, status: "live" }])
      return id
    },
  }
}

/** What the server says about a question right now: how many agree, pass and disagree. */
export async function tally(id: string): Promise<number[]> {
  const { stats } = await api("sync")
  return stats.find((each) => each[0] === id)!.slice(1, 4) as number[]
}

/** Wait until the browser has its own copy of the app and of the questions, moments after a first visit. */
export async function installed(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", done, { once: true }))
    }
  })
  const savedQuestions = () =>
    page.evaluate(
      () =>
        new Promise<number>((done) => {
          const opening = indexedDB.open("cohere")
          opening.onsuccess = () => {
            const counting = opening.result.transaction("questions").objectStore("questions").count()
            counting.onsuccess = () => {
              opening.result.close()
              done(counting.result)
            }
          }
        }),
    )
  await expect.poll(savedQuestions).toBeGreaterThan(0)
}

export const middle = async (target: Locator): Promise<number> => {
  const box = (await target.boundingBox())!
  return box.y + box.height / 2
}
