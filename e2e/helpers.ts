import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { test as base, expect, type Locator, type Page } from "@playwright/test"
import postgres from "postgres"
import type { Choice, PushRequest, Question, SyncResponse, VoteRow } from "../shared/protocol.ts"
import { REVIEW_HEADER, type Settled, type Verdict } from "../shared/review.ts"

const DATABASE = process.env.TEST_DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere"
/** What the owners type in to approve questions. Made up for each run. */
export const REVIEW_KEY = randomBytes(24).toString("base64")

export const test = base.extend<{ expected: RegExp; noErrors: undefined }, { site: string }>({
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
        env: {
          ...process.env,
          DATABASE_URL: url.href,
          NODE_ENV: "production",
          PORT: "0",
          CONTACT: "owner@example.com",
          REVIEW_KEY,
        },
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
  /** The errors of a test that breaks something on purpose. */
  expected: [/(?!)/, { option: true }],
  /** Whatever else it checks, a test fails if a page throws an error or breaks the site's own security policy. */
  noErrors: [
    async ({ context, expected }, use) => {
      const errors: string[] = []
      context.on("weberror", (error) => errors.push(error.error().stack ?? error.error().message))
      context.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text())
      })
      await use(undefined)
      // Some tests take the network away on purpose, and Safari complains when a page leaves before its answer comes.
      const network = /Failed to load resource|Fetch API cannot load|EventSource cannot load/
      expect(errors.filter((error) => !network.test(error) && !expected.test(error))).toEqual([])
    },
    { auto: true },
  ],
})

const areas = JSON.parse(readFileSync(new URL("../seed/questions.json", import.meta.url), "utf8")) as {
  topics: { id: string; questions: unknown[] }[]
}[]
/** How many starter questions a topic has. Anybody may add some, and no test should mind. */
export const countOf = (topicId: string): number =>
  areas.flatMap(({ topics }) => topics).find(({ id }) => id === topicId)!.questions.length

export const rows = (page: Page): Locator => page.locator(".question-row")
export const row = (page: Page, text: string | RegExp): Locator => rows(page).filter({ hasText: text })
export const question = (page: Page, id: string): Locator =>
  rows(page).filter({ has: page.locator(`h3 a[href="/q/${id}"]`) })
/** Waits for the list, which may be drawn a moment after the page has loaded. */
export async function idsOf(rows: Locator): Promise<string[]> {
  await expect(rows).not.toHaveCount(0)
  const links = rows.getByRole("heading").getByRole("link")
  return links.evaluateAll((all) => all.map((link) => link.getAttribute("href")!.split("/").pop()!))
}
export const button = (within: Locator, name: "Agree" | "Pass" | "Disagree"): Locator =>
  within.getByRole("button", { name: new RegExp(`(^|% )${name}$`) })

let address = ""
const api = async <T = SyncResponse>(path: string, init: RequestInit = {}): Promise<T> => {
  const headers = { "x-cohere-protocol": "1", "content-type": "application/json", ...init.headers }
  const response = await fetch(`${address}/api/${path}`, { ...init, headers })
  expect(response.status).toBe(200)
  return (await response.json()) as T
}

/** What one of the owners decides about a question that waits. */
export function review(id: string, verdict: Verdict): Promise<Settled> {
  const headers = { [REVIEW_HEADER]: encodeURIComponent(REVIEW_KEY) }
  return api<Settled>(`review/${id}`, { method: "POST", headers, body: JSON.stringify(verdict) })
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
    /** It waits until an owner has read it, and here one always does at once. */
    async ask(body: string, topicId: string): Promise<string> {
      const id = await this.suggest(body, topicId)
      expect(await review(id, { action: "publish", body, topicId })).toEqual({ done: "live", already: false })
      return id
    },
    async suggest(body: string, topicId: string): Promise<string> {
      const id = `u_${crypto.randomUUID().replaceAll("-", "")}`
      const { asked } = await push([], [{ id, topicId, body, createdAt: Date.now() }])
      expect(asked).toEqual([{ id, status: "review" }])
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

/**
 * Does to a page what Chrome does when it translates one, for as long as it is open: every piece
 * of text is taken out, and in its place comes an element with the new one. (Here it says the
 * same, so that a test can still find it.)
 */
export async function translate(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const replace = (root: Node) => {
      const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const found = root instanceof Text ? [root] : []
      while (texts.nextNode()) found.push(texts.currentNode as Text)
      for (const text of found) {
        if (!text.data.trim() || !text.parentElement || text.parentElement.closest("font, script, style, title"))
          continue
        const element = document.createElement("font")
        element.textContent = text.data
        text.replaceWith(element)
      }
    }
    new MutationObserver((changes) => {
      for (const { type, target, addedNodes } of changes) {
        if (type === "characterData") replace(target)
        for (const node of addedNodes) if (node.isConnected) replace(node)
      }
    }).observe(document, { subtree: true, childList: true, characterData: true })
  })
}

/**
 * Takes away what browsers have learned since Safari 15.4, or at least the part of it that is
 * easy to use without noticing. An iPhone 8 or X never got further than Safari 16.
 */
export async function growOld(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const newer: [object, string[]][] = [
      [URLSearchParams.prototype, ["size"]],
      [URL, ["canParse", "parse"]],
      [AbortSignal, ["any", "timeout"]],
      [Document.prototype, ["startViewTransition"]],
      [HTMLElement.prototype, ["showPopover", "hidePopover", "togglePopover"]],
      [Object, ["groupBy"]],
      [Map, ["groupBy"]],
      [Array, ["fromAsync"]],
      [Array.prototype, ["toReversed", "toSorted", "toSpliced", "with"]],
      [String.prototype, ["isWellFormed", "toWellFormed"]],
      [Set.prototype, ["union", "intersection", "difference", "symmetricDifference"]],
      [Set.prototype, ["isSubsetOf", "isSupersetOf", "isDisjointFrom"]],
      [Promise, ["try", "withResolvers"]],
      [RegExp, ["escape"]],
      [globalThis, ["Iterator", "navigation", "requestIdleCallback", "scheduler"]],
    ]
    for (const [where, names] of newer) for (const name of names) Reflect.deleteProperty(where, name)

    // They cannot mix colours either, so whatever a style sheet does for browsers that can is not for them.
    const strip = (parent: CSSStyleSheet | CSSGroupingRule) => {
      for (let i = parent.cssRules.length - 1; i >= 0; i--) {
        const rule = parent.cssRules[i]
        if (rule instanceof CSSSupportsRule && rule.conditionText.includes("color-mix")) parent.deleteRule(i)
        else if (rule instanceof CSSGroupingRule) strip(rule)
      }
    }
    addEventListener("DOMContentLoaded", () => {
      for (const sheet of document.styleSheets) strip(sheet)
    })
  })
}

export const middle = async (target: Locator): Promise<number> => {
  const box = (await target.boundingBox())!
  return box.y + box.height / 2
}
