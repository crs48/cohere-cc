import { join } from "node:path"
import { type BrowserContext, expect, type JSHandle, type Page } from "@playwright/test"
import { build, type Rolldown } from "vite"
import { PROTOCOL, PROTOCOL_HEADER, WHO_HEADER } from "../shared/protocol.ts"
import { handleOf, newDid } from "../tests/helpers.ts"
import { button, choose, enter, fromBefore, growOld, idsOf, installed, question, rows, tally, test } from "./helpers.ts"

type SignIn = typeof import("../src/lib/signin.ts")
type Client = typeof import("../src/sync/client.ts")

test.use({ visitor: true })

/**
 * Brings a part of the site into a page. What no screen uses yet is not in the files that get built, so there
 * is nothing to press either. To the page, this is like another tab. Once the screens are there, it can go.
 */
async function bring<T>(page: Page, file: string): Promise<JSHandle<T>> {
  const root = join(import.meta.dirname, "..")
  const made = await build({
    root,
    // Without the project's own, which would put files of the site where the server is looking for them.
    configFile: false,
    logLevel: "warn",
    resolve: { alias: { "@": join(root, "src") } },
    define: { "process.env.NODE_ENV": '"production"' },
    build: { write: false, lib: { entry: join(root, file), name: "part", formats: ["iife"] } },
  })
  const [{ output }] = made as [Rolldown.RolldownOutput]
  return page.evaluateHandle(`${output[0].code}\npart`) as Promise<JSHandle<T>>
}

/** Leaves for Bluesky. */
async function leave(page: Page, how: Parameters<SignIn["signIn"]>[0] = {}): Promise<void> {
  const signin = await bring<SignIn>(page, "src/lib/signin.ts")
  // It is busy until the page is gone, and then there is nobody left to hear from it.
  await signin.evaluate((signin, how) => void signin.signIn(how), how)
}
const authorize = (page: Page, handle: string) => page.getByRole("button", { name: `Authorize as ${handle}` }).click()

/** Signs out, in a window of its own that stays open. All the others hear of it. */
async function signOut(context: BrowserContext): Promise<void> {
  const page = await context.newPage()
  await page.goto("/topics")
  const signin = await bring<SignIn>(page, "src/lib/signin.ts")
  const client = await bring<Client>(page, "src/sync/client.ts")
  await signin.evaluate((signin, { engine }) => void signin.signOut(engine), client)
  await expect.poll(() => who(page)).toBe("nobody")
}

/** Has an account at Bluesky, once a test says so there, and none here. */
const newcomer = () => {
  const did = newDid()
  return { did, handle: handleOf(did) }
}

/** Who is signed in, going by the cookie that the page can read. */
async function who(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(({ name }) => name === "cohere_who")
  return decodeURIComponent(cookie?.value ?? "nobody")
}

test("whoever signs in is back where they were, and what they tapped before that counts", async ({
  page,
  context,
  bluesky,
}) => {
  const [ann, bob] = [newcomer(), newcomer()]
  bluesky.people.push(ann, bob)
  await page.goto("/t/privacy?show=all")
  const [id] = (await idsOf(rows(page))) as [string]
  const agree = button(question(page, id), "Agree")
  const [before, ...others] = (await tally(id)) as [number, number, number]
  // From now on this browser has every page already, and no server puts anything into it.
  await installed(page)

  await leave(page, { handle: ann.handle, answer: { id, choice: 1 } })
  await authorize(page, ann.handle)
  await expect(page).toHaveURL("/t/privacy?show=all")
  await expect(agree).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => tally(id)).toEqual([before + 1, ...others])
  expect(await who(page)).toMatch(new RegExp(`^${ann.did}#\\d+$`))
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cohere:handle"))).toBe(ann.handle)

  // She leaves, and somebody else takes her place, who has said nothing yet.
  await signOut(context)
  await expect(agree).toHaveAttribute("aria-pressed", "false")
  await leave(page)
  await authorize(page, bob.handle)
  await expect(page).toHaveURL("/t/privacy?show=all")
  await expect(agree).toHaveAttribute("aria-pressed", "false")
  expect(await who(page)).toMatch(new RegExp(`^${bob.did}#\\d+$`))
  expect(await tally(id)).toEqual([before + 1, ...others])
})

test("whoever thinks better of it is back as well, on an old phone too, and has said nothing", async ({ page }) => {
  await growOld(page)
  await page.goto("/t/voting?show=all")
  const [id] = (await idsOf(rows(page))) as [string]
  const before = await tally(id)
  // Unlike a list, this page leaves its address alone, so whatever is in there stays.
  const form = "/ask?text=Should+we+ask+this%3F&topic=voting"
  await page.goto(form)
  await leave(page, { answer: { id, choice: -1 } })
  await page.getByRole("button", { name: "Deny access" }).click()
  await expect(page).toHaveURL(form)
  await expect(page.getByLabel("Your question")).toHaveValue("Should we ask this?")
  expect(await who(page)).toBe("nobody")
  expect(await page.evaluate(() => sessionStorage.getItem("cohere:waiting"))).toBe(null)
  await page.goto("/t/voting?show=all")
  await expect(button(question(page, id), "Disagree")).toHaveAttribute("aria-pressed", "false")
  expect(await tally(id)).toEqual(before)
})

test("what somebody tapped before they gave up is not said by whoever signs in on another tab", async ({
  page,
  context,
  bluesky,
}) => {
  await page.goto("/t/voting?show=all")
  const [id] = (await idsOf(rows(page))) as [string]
  const before = await tally(id)
  const other = await context.newPage()
  const deny = page.getByRole("button", { name: "Deny access" })
  for (const giveUp of [() => deny.click(), () => page.goBack()]) {
    await leave(page, { answer: { id, choice: -1 } })
    await expect(deny).toBeVisible()

    const bob = newcomer()
    bluesky.people.push(bob)
    await other.goto("/")
    await leave(other, { handle: bob.handle })
    await authorize(other, bob.handle)
    await expect(other).toHaveURL("/")

    await giveUp()
    await expect(page).toHaveURL("/t/voting?show=all")
    await expect(rows(page)).not.toHaveCount(0)
    // Whatever he had said would be here again.
    await page.reload()
    await expect(button(question(page, id), "Disagree")).toHaveAttribute("aria-pressed", "false")
    expect(await who(page)).toMatch(new RegExp(`^${bob.did}#`))
    expect(await tally(id)).toEqual(before)
  }
})

test("an answer stays with whoever gave it, if somebody else signs in on another tab", async ({ page, context }) => {
  const ann = await enter(context)
  await page.goto("/t/home-habits?show=all")
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await choose(question(page, one), "Agree")
  await expect.poll(() => tally(one)).toEqual([1, 0, 0])

  // Her page is still open, and whoever taps there now may be anybody. It counts for nobody, and the page notices.
  await enter(context)
  await choose(question(page, two), "Disagree")
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await expect(second).toHaveAttribute("aria-pressed", "false")

  // She is back, and the page notices that as well, as soon as somebody looks at it again.
  await enter(context, ann)
  await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")))
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  expect(await tally(two)).toEqual([0, 0, 0])
})

test("whoever signs out in one window is signed out in the others as well", async ({ page, context }) => {
  const ann = await enter(context)
  await page.goto("/t/honesty?show=all")
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await choose(question(page, one), "Agree")
  await expect.poll(() => tally(one)).toEqual([1, 0, 0])
  await signOut(context)
  // Nobody has touched this one. Whoever comes next must not find her answers there, or add to them.
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await choose(question(page, two), "Disagree")

  await leave(page, { handle: handleOf(ann.did) })
  await authorize(page, handleOf(ann.did))
  await expect(page).toHaveURL("/t/honesty?show=all")
  expect(await who(page)).toBe(ann.who)
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  expect(await tally(two)).toEqual([0, 0, 0])
})

test("whoever deletes everything on one device is not named on the other one either", async ({
  page,
  browser,
  baseURL,
  bluesky,
}) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  const phone = await browser.newContext({ baseURL: baseURL! })
  const other = await phone.newPage()
  for (const each of [page, other]) {
    await each.goto("/")
    await leave(each, { handle: ann.handle })
    await authorize(each, ann.handle)
    await expect(each).toHaveURL("/")
  }
  const handle = () => page.evaluate(() => localStorage.getItem("cohere:handle"))
  await expect.poll(handle).toBe(ann.handle)
  const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [WHO_HEADER]: await who(other) }
  expect((await phone.request.delete("/api/me", { headers })).status()).toBe(200)
  await phone.close()

  await page.reload()
  await expect.poll(() => who(page)).toBe("nobody")
  await expect.poll(handle).toBe(null)
})

test("what a browser has answered without a name gets one only if somebody says so", async ({ page, context }) => {
  await page.goto("/t/food-drink?show=all")
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  const old = await fromBefore(page, { [one]: 1, [two]: -1 })
  await enter(context)
  await page.reload()
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await expect(first).toBeVisible()
  const client = await bring<Client>(page, "src/sync/client.ts")
  expect(await client.evaluate(({ before }) => before())).toEqual(old)
  await expect(first).toHaveAttribute("aria-pressed", "false")
  expect([await tally(one), await tally(two)]).toEqual([
    [1, 0, 0],
    [0, 0, 1],
  ])

  await client.evaluate(({ adopt }) => adopt())
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "true")
  expect(await client.evaluate(({ before }) => before())).toBe(null)
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name))).not.toContain("cohere")
  await expect
    .poll(async () => [await tally(one), await tally(two)])
    .toEqual([
      [1, 0, 0],
      [0, 0, 1],
    ])
})
