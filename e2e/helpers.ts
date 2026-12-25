import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { type BrowserContext, test as base, expect, type Locator, type Page } from "@playwright/test"
import postgres from "postgres"
import {
  type Care,
  type Choice,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type Question,
  type SyncResponse,
  type VoteRow,
  WHO_HEADER,
} from "../shared/protocol.ts"
import { REVIEW_HEADER, type Settled, type Verdict } from "../shared/review.ts"
import { type Somebody, startBluesky } from "../tests/bluesky.ts"
import { handleOf, newKey, type SignedIn, signIn } from "../tests/helpers.ts"

const DATABASE = process.env.TEST_DATABASE_URL ?? "postgres://cohere:cohere@127.0.0.1:54329/cohere"
/** What the owners type in to approve questions. Made up for each run. */
export const REVIEW_KEY = randomBytes(24).toString("base64")

interface Options {
  expected: RegExp
  noErrors: undefined
  newcomer: boolean
  visitor: boolean
}

export const test = base.extend<Options, { bluesky: Awaited<ReturnType<typeof startBluesky>>; site: string }>({
  /** Nobody knows the real one here. Whoever is on the list can sign in, and there are no passwords. */
  bluesky: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright insists on it
    async ({}, use) => {
      const bluesky = await startBluesky()
      await use(bluesky)
      await bluesky.close()
    },
    { scope: "worker" },
  ],
  /**
   * The real server on a new database, for each of Playwright's workers. A test that fails is
   * tried again by a new worker, so the second attempt does not find the answers of the first.
   */
  site: [
    async ({ bluesky }, use) => {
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
          PUBLIC_URL: "",
          BLUESKY_API: bluesky.url,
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
      // Bluesky sends people back to this address, but never to "localhost".
      const site = `http://127.0.0.1:${await port}`
      database = postgres(url.href, { max: 2 })
      people = bluesky.people
      await use(site)
      server.kill()
      await once(server, "exit")
      await database.end()
      await admin`drop database ${admin(name)} with (force)`
      await admin.end()
    },
    { scope: "worker" },
  ],
  baseURL: ({ site }, use) => {
    address = site
    return use(site)
  },
  /** Whether it is the very first visit. On a phone, the first question then shows that it can be pulled aside. */
  newcomer: [false, { option: true }],
  /** Whether nobody is signed in. On the live site that is so in any case. */
  visitor: [Boolean(process.env.LIVE_URL), { option: true }],
  context: async ({ context, newcomer, visitor }, use) => {
    if (!visitor) await enter(context)
    if (!newcomer) {
      await context.addInitScript(() => {
        // An empty page has no storage, and says so with an error.
        if (location.protocol !== "about:") localStorage.setItem("cohere:swipes", "yes")
      })
    }
    await use(context)
  },
  /** The errors of a test that breaks something on purpose. */
  expected: [/(?!)/, { option: true }],
  /** Whatever else it checks, a test fails if a page throws an error or breaks the site's own security policy. */
  noErrors: [
    async ({ context, expected }, use) => {
      const errors: string[] = []
      context.on("weberror", (error) => errors.push(error.error().stack || String(error.error())))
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

export const rows = (page: Page): Locator => page.locator("main .question-row")
export const row = (page: Page, text: string | RegExp): Locator => rows(page).filter({ hasText: text })
export const question = (page: Page, id: string): Locator =>
  rows(page).filter({ has: page.locator(`h3 a[href="/q/${id}"]`) })
/** Waits for the list, which may be drawn a moment after the page has loaded. */
export async function idsOf(rows: Locator): Promise<string[]> {
  await expect(rows).not.toHaveCount(0)
  const links = rows.getByRole("heading").getByRole("link")
  return links.evaluateAll((all) => all.map((link) => link.getAttribute("href")!.split("/").pop()!))
}
export type Answer = "Agree" | "Pass" | "Disagree"
/** Its name is the answer, then also how many have given it, and on the question's own page how many people that is. */
export const button = (within: Locator, name: Answer): Locator =>
  within.getByRole("button", { name: new RegExp(`(^|% )${name}( [\\d.,K]+ answers?)?$`) })

/** With a finger where there is one, with the mouse everywhere else. */
export async function press(target: Locator): Promise<void> {
  const hasTouch = await target.evaluate(() => "ontouchstart" in window)
  await (hasTouch ? target.tap() : target.click())
}

/**
 * Taps twice in the same place, as people do out of habit: the second one does not wait until the page has done what the
 * first one asked for. If the computer that runs the tests needs longer than that for it, in milliseconds, somebody must
 * have meant both, and there is nothing to test.
 */
export async function twice(page: Page, x: number, y: number, { pause, within }: { pause: number; within: number }) {
  const times = await page.evaluateHandle(() => {
    const times: number[] = []
    addEventListener("click", ({ timeStamp }) => times.push(timeStamp), true)
    return times
  })
  const hasTouch = await page.evaluate(() => "ontouchstart" in window)
  if (hasTouch) {
    const tap = () => page.touchscreen.tap(x, y)
    await Promise.all([tap(), page.waitForTimeout(pause).then(tap)])
  } else await page.mouse.dblclick(x, y, { delay: pause / 4 })
  const [first = 0, second = 0] = await times.jsonValue()
  test.skip(second - first > within, "this computer is too busy to tap twice in a row")
}

/** People look before they tap on the same place again. Whatever comes sooner counts as one half of a double tap. */
export const look = (page: Page): Promise<void> => page.waitForTimeout(450)

/** Goes to a question in a list, which then shows its three answers. */
export async function reach(row: Locator): Promise<void> {
  const isOpen = () => row.evaluate((it) => it.matches("[data-current], [data-answered]"))
  if (await isOpen()) return
  // Where every question is one line, the mouse is enough.
  if (await row.evaluate(() => matchMedia("(min-width: 64rem)").matches)) await row.hover()
  else {
    // It can open by itself once it has been scrolled to, and then a tap on its title would go to its own page.
    await row.scrollIntoViewIfNeeded()
    await still(row.page())
    if (!(await isOpen())) await press(row.getByRole("heading").getByRole("link"))
  }
  await expect(row).toHaveAttribute("data-current")
  await still(row.page())
}

/** Answers a question in a list, whichever one you are on. */
export async function choose(row: Locator, name: Answer): Promise<void> {
  await reach(row)
  await press(button(row, name))
}

/** Which questions the list shows: a menu on a phone, and four tabs where there is more room. */
type Shown = "Unanswered" | "All" | "Answered" | "Revisit"
const showMenu = (page: Page) => page.locator("label", { hasText: "Show" }).getByRole("combobox")
const showTabs = (page: Page) => page.getByRole("navigation", { name: "Show" })
/** Which of the two there is can only be told once the page has been drawn. */
async function hasMenu(page: Page): Promise<boolean> {
  await showMenu(page).or(showTabs(page)).filter({ visible: true }).first().waitFor()
  return showMenu(page).isVisible()
}
export async function show(page: Page, what: Shown): Promise<void> {
  if (await hasMenu(page)) await showMenu(page).selectOption(what)
  else await showTabs(page).getByRole("link", { name: what, exact: true }).click()
  // Nobody taps on a question while it is still coming in.
  await still(page)
}
export async function expectShown(page: Page, what: Shown): Promise<void> {
  if (await hasMenu(page)) await expect(showMenu(page)).toHaveValue(what.toLowerCase())
  else await expect(showTabs(page).locator("[aria-current]")).toHaveText(what)
}

/**
 * Waits until the page has come to rest. Once you stop scrolling, the question in front of you opens, but not
 * before everything else has arrived, and that can take a while on a slow machine.
 */
export async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { dataset } = document.documentElement
    const isOnItsWay = ({ playState, effect }: Animation) =>
      playState === "running" && effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY
    let [place, since] = [scrollY, performance.now()]
    while (performance.now() - since < 250) {
      await new Promise(requestAnimationFrame)
      const isMoving = dataset.gliding !== undefined || document.getAnimations().some(isOnItsWay)
      if (scrollY !== place || isMoving) [place, since] = [scrollY, performance.now()]
    }
  })
}

/** Pulls a question aside with a finger, so many pixels to the right or to the left, and lets go of it. */
export async function pull(row: Locator, by: number, { hold = 0 } = {}): Promise<void> {
  const box = (await row.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + 24]
  const at = (dx: number) => [{ identifier: 1, clientX: x + dx, clientY: y }]
  const touch = (type: string, dx: number, touches = at(dx)) =>
    row.dispatchEvent(type, { touches, targetTouches: touches, changedTouches: at(dx) })
  await touch("touchstart", 0)
  for (let step = 1; step <= 10; step++) await touch("touchmove", (by * step) / 10)
  if (hold) await row.page().waitForTimeout(hold)
  await touch("touchend", by, [])
}

let address = ""
let database: postgres.Sql
let people: Somebody[]

/** Somebody with an account here and at Bluesky. (The server looks there once in a while, and hides whoever is gone.) */
export function newAccount(about: Partial<Somebody> = {}): SignedIn {
  const account = signIn(database)
  people.push({ did: account.did, handle: handleOf(account.did), ...about })
  return account
}

/** Signs somebody in, as if they had just come back from Bluesky. Pages that are open do not notice by themselves. */
export async function enter(context: BrowserContext, account = newAccount()): Promise<SignedIn> {
  await account.ready
  const cookies = account.cookie.split("; ").map((each) => each.split("=") as [string, string])
  await context.addCookies(cookies.map(([name, value]) => ({ name, value, url: address })))
  return account
}

/**
 * Lets this browser have answered something when nobody had to sign in: in the storage that the site had then,
 * and on the server. Returns the key that they are kept under there, and the answers.
 */
export async function fromBefore(page: Page, given: Record<string, Choice>) {
  const key = newKey()
  const at = Date.UTC(2026, 5, 1)
  const answers = Object.entries(given)
    .sort()
    .map(([id, choice]): VoteRow => [id, choice, at, 0, false])
  const hash = createHash("sha256").update(key).digest("hex")
  const [user] = await database`insert into users (key_hash) values (${hash}) returning id`
  for (const [id, choice] of answers)
    await database`
      insert into votes (user_id, question_id, choice, answered_at)
      values (${user!.id}, ${id}, ${choice}, ${new Date(at)})`
  await page.evaluate(
    ({ key, answers }) =>
      new Promise<void>((done) => {
        const opening = indexedDB.open("cohere", 1)
        opening.onupgradeneeded = () => {
          for (const store of ["topics", "questions", "stats", "votes", "asked", "meta"])
            opening.result.createObjectStore(store)
        }
        opening.onsuccess = () => {
          const saving = opening.result.transaction(["votes", "meta"], "readwrite")
          saving.objectStore("meta").put(key, "key")
          for (const [questionId, choice, at] of answers)
            saving.objectStore("votes").put({ questionId, choice, at, counted: choice, dirty: false }, questionId)
          saving.oncomplete = () => {
            opening.result.close()
            done()
          }
        }
      }),
    { key, answers },
  )
  return { key, answers }
}

const api = async <T = SyncResponse>(path: string, init: RequestInit = {}): Promise<T> => {
  const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), "content-type": "application/json", ...init.headers }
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
  const { who, cookie, ready } = newAccount()
  const push = async (votes: VoteRow[], questions: Question[]) => {
    await ready
    const body = { epoch: null, since: 0, votesSince: 0, votes, questions } satisfies PushRequest
    return api("push", { method: "POST", headers: { [WHO_HEADER]: who, cookie }, body: JSON.stringify(body) })
  }
  return {
    async answer(...answers: [questionId: string, choice: Choice, care?: Care][]): Promise<void> {
      await push(
        answers.map(([id, choice, care = 0]) => [id, choice, Date.now(), care, false]),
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

/** What the server has from whoever is signed in here: their answers, with what goes along with them. */
export async function saved(page: Page): Promise<VoteRow[]> {
  const cookies = await page.context().cookies()
  const who = decodeURIComponent(cookies.find(({ name }) => name === "cohere_who")!.value)
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ")
  return (await api("sync", { headers: { [WHO_HEADER]: who, cookie } })).votes
}

/** The copy that this browser keeps for whoever is signed in. */
export const nameOfCopy = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const who = document.cookie.match(/cohere_who=([^;]+)/)?.[1] ?? "nobody"
    return `cohere:${decodeURIComponent(who).split("#")[0]}`
  })

/** Wait until the browser has its own copy of the app and of the questions, moments after a first visit. */
export async function installed(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", done, { once: true }))
    }
  })
  const copy = await nameOfCopy(page)
  const savedQuestions = () =>
    page.evaluate(
      (copy) =>
        new Promise<number>((done) => {
          const opening = indexedDB.open(copy)
          opening.onsuccess = () => {
            const counting = opening.result.transaction("questions").objectStore("questions").count()
            counting.onsuccess = () => {
              opening.result.close()
              done(counting.result)
            }
          }
        }),
      copy,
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
