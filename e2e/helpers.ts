import { test as base, expect, type Locator, type Page } from "@playwright/test"
import type { Choice, PushRequest, SyncResponse, VoteRow } from "../shared/protocol.ts"

/** Whatever else it checks, a test fails if a page throws an error or breaks the site's own security policy. */
export const test = base.extend<{ noErrors: undefined }>({
  noErrors: [
    async ({ context }, use) => {
      const errors: string[] = []
      context.on("weberror", (error) => errors.push(error.error().stack ?? error.error().message))
      context.on("console", (message) => {
        // Some tests take the network away on purpose.
        const network = /^Failed to load resource|^Fetch API cannot load|^EventSource cannot load/
        if (message.type() === "error" && !network.test(message.text())) errors.push(message.text())
      })
      await use(undefined)
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

export const rows = (page: Page): Locator => page.locator(".question-row")
export const row = (page: Page, text: string | RegExp): Locator => rows(page).filter({ hasText: text })
export const question = (page: Page, id: string): Locator =>
  rows(page).filter({ has: page.locator(`h3 a[href="/q/${id}"]`) })
export const button = (within: Locator, name: "Agree" | "Pass" | "Disagree"): Locator =>
  within.getByRole("button", { name: new RegExp(`(^|% )${name}$`) })

const api = async (path: string, init: RequestInit = {}): Promise<SyncResponse> => {
  const headers = { "x-cohere-protocol": "1", "content-type": "application/json", ...init.headers }
  const response = await fetch(`${test.info().project.use.baseURL}/api/${path}`, { ...init, headers })
  expect(response.status).toBe(200)
  return (await response.json()) as SyncResponse
}

/** Somebody else, who answers through the same door as the app. */
export function somebody() {
  const key = crypto.randomUUID().replaceAll("-", "")
  return {
    async answer(...answers: [questionId: string, choice: Choice][]): Promise<void> {
      const votes: VoteRow[] = answers.map(([id, choice]) => [id, choice, Date.now()])
      const push = { epoch: null, since: 0, votesSince: 0, votes, questions: [] } satisfies PushRequest
      await api("push", { method: "POST", headers: { "x-cohere-key": key }, body: JSON.stringify(push) })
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
