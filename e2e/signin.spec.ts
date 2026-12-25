import { type Browser, expect, type Locator, type Page } from "@playwright/test"
import { handleOf, newDid } from "../tests/helpers.ts"
import {
  button,
  choose,
  enter,
  fromBefore,
  growOld,
  idsOf,
  installed,
  look,
  newAccount,
  press,
  pull,
  question,
  reach,
  review,
  rows,
  still,
  tally,
  test,
} from "./helpers.ts"

test.use({ visitor: true })
// In most of these stories people come and go several times, and every time a page has to load.
test.describe.configure({ timeout: 120_000 })
// Nobody can sign in more than 30 times in ten minutes from one address. If a single worker does all of this, that is
// 28 times. So where it does not matter how somebody came in, `enter` is better than the screens.

/** Has an account at Bluesky, once a test says so there, and none here. */
const newcomer = () => {
  const did = newDid()
  return { did, handle: handleOf(did) }
}

/** A device of somebody who knows that a question can be pulled aside. Otherwise one would move to show them. */
async function anotherDevice(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  await context.addInitScript(() => {
    if (location.protocol !== "about:") localStorage.setItem("cohere:swipes", "yes")
  })
  return context.newPage()
}

/** Who is signed in, going by the cookie that the page can read. */
async function who(page: Page): Promise<string> {
  const cookie = (await page.context().cookies()).find(({ name }) => name === "cohere_who")
  return decodeURIComponent(cookie?.value ?? "nobody")
}

/** What comes up when something takes an account. */
const sheet = (page: Page, what: string | RegExp = /^Sign in to /): Locator => page.getByRole("dialog", { name: what })
/** What the site has to say, at the bottom of the screen. */
const message = (page: Page, text: string): Locator => page.getByRole("status").filter({ hasText: text })
const you = (page: Page): Locator => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ })
/** The button that every page has for visitors, and only for them. */
const entrance = (page: Page): Locator => page.getByRole("button", { name: "Sign in", exact: true })

/** Goes from the sheet to Bluesky: with the button that comes first, or with a handle that they type in. */
async function leave(page: Page, handle?: string): Promise<void> {
  await expect(sheet(page)).toBeVisible()
  await look(page)
  if (handle === undefined) return press(sheet(page).getByRole("button", { name: /^Continue (with|as) / }))
  await press(sheet(page).getByRole("button", { name: "Type your handle" }))
  await sheet(page).getByLabel("Your Bluesky handle").fill(handle)
  await page.keyboard.press("Enter")
}
/** What they can press there. */
const authorize = (page: Page, handle: string) => page.getByRole("button", { name: `Authorize as ${handle}` }).click()
const deny = (page: Page): Locator => page.getByRole("button", { name: "Deny access" })

/** Signs in because they want to, with the button that every page has or with another one. */
async function signIn(page: Page, handle: string, way = entrance(page)): Promise<void> {
  await press(way)
  await leave(page, handle)
  await authorize(page, handle)
  await expect(message(page, `Signed in as @${handle}`)).toBeVisible()
}
async function signOut(page: Page): Promise<void> {
  await press(you(page))
  await press(page.getByRole("button", { name: "Sign out", exact: true }))
  await expect(page).toHaveURL("/")
  await expect(entrance(page)).toBeVisible()
  expect(await who(page)).toBe("nobody")
}

/**
 * The server has only this to say to whatever begins like that, so many times or until the page is loaded again.
 * Playwright's own way of doing that fails on an iPhone, where it does not get to see what has gone through a service
 * worker.
 */
const refuse = (page: Page, path: string, status: number, times = Number.POSITIVE_INFINITY) =>
  page.evaluate(
    ({ path, status, times }) => {
      const { fetch } = window
      let left = times
      Object.assign(window, {
        relent: () => {
          left = 0
        },
      })
      window.fetch = async (to, init) =>
        String(to).startsWith(path) && left-- > 0 ? new Response(null, { status }) : fetch(to, init)
    },
    { path, status, times },
  )

/** It has come round, and the page tries again at once. */
const relent = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { relent: () => void }).relent()
    dispatchEvent(new Event("online"))
  })

test("whoever signs in is back where they were, and what they tapped before that counts", async ({ page, bluesky }) => {
  const [ann, bob] = [newcomer(), newcomer()]
  bluesky.people.push(ann, bob)
  const list = "/t/privacy?show=all"
  await page.goto(list)
  // One further down, because the first one is in view in any case.
  const id = (await idsOf(rows(page)))[5]!
  const agree = button(question(page, id), "Agree")
  const [before, ...others] = (await tally(id)) as [number, number, number]
  // From now on this browser has every page already, and no server puts anything into it.
  await installed(page)

  await choose(question(page, id), "Agree")
  await leave(page, ann.handle)
  await authorize(page, ann.handle)
  await expect(page).toHaveURL(list)
  await expect(message(page, `Signed in as @${ann.handle}`)).toBeVisible()
  await expect(agree).toHaveAttribute("aria-pressed", "true")
  await expect(question(page, id)).toBeInViewport({ ratio: 1 })
  await expect.poll(() => tally(id)).toEqual([before + 1, ...others])
  expect(await who(page)).toMatch(new RegExp(`^${ann.did}#\\d+$`))

  // She leaves, and somebody else takes her place, who has said nothing yet.
  await signOut(page)
  await page.goto(list)
  await expect(agree).toHaveAttribute("aria-pressed", "false")
  await press(entrance(page))
  await expect(sheet(page, "Sign in to Cohere")).toContainText(`Continue as @${ann.handle}`)
  await look(page)
  await press(sheet(page).getByRole("button", { name: "Use another account" }))
  await authorize(page, bob.handle)
  await expect(page).toHaveURL(list)
  await expect(message(page, `Signed in as @${bob.handle}`)).toBeVisible()
  await expect(agree).toHaveAttribute("aria-pressed", "false")
  expect(await who(page)).toMatch(new RegExp(`^${bob.did}#\\d+$`))
  expect(await tally(id)).toEqual([before + 1, ...others])
})

test("whoever thinks better of it is back as well, on an old phone too, and has said nothing", async ({
  page,
  bluesky,
}) => {
  await growOld(page)
  const hasSaidNothing = async () => {
    await expect(message(page, "You’re not signed in.")).toBeVisible()
    expect(await who(page)).toBe("nobody")
    // Or it would be said by whoever signs in next.
    expect(await page.evaluate(() => sessionStorage.getItem("cohere:away"))).toBe(null)
  }
  await page.goto("/t/voting?show=all")
  const [id] = (await idsOf(rows(page))) as [string]
  const before = await tally(id)
  await choose(question(page, id), "Disagree")
  await leave(page)
  await deny(page).click()
  await expect(page).toHaveURL("/t/voting?show=all")
  await hasSaidNothing()

  // Unlike a list, this page leaves its address alone, so whatever is in there stays.
  const form = "/ask?text=Should+we+ask+this%3F&topic=voting"
  await page.goto(form)
  const words = page.getByLabel("Your question")
  await expect(words).toHaveValue("Should we ask this?")
  await words.fill("Should we ask this at all?")
  await press(page.getByRole("button", { name: "Send it in" }))
  await look(page)
  await press(sheet(page).getByRole("button", { name: "Create an account" }))
  await deny(page).click()
  expect(bluesky.log).toContain("par hint=null prompt=create")
  await expect(page).toHaveURL(form)
  await hasSaidNothing()
  // What they have written themselves is not in the address, and must not get lost either.
  await expect(words).toHaveValue("Should we ask this at all?")
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue("voting")

  await page.goto("/t/voting?show=all")
  await expect(button(question(page, id), "Disagree")).toHaveAttribute("aria-pressed", "false")
  expect(await tally(id)).toEqual(before)
})

test("what somebody tapped before they gave up is not said by whoever signs in on another tab", async ({
  page,
  context,
  bluesky,
}) => {
  const list = "/t/trust-government?show=all"
  await page.goto(list)
  const [id] = (await idsOf(rows(page))) as [string]
  const before = await tally(id)
  const bob = newcomer()
  bluesky.people.push(bob)
  const other = await context.newPage()
  for (const giveUp of [() => deny(page).click(), () => page.goBack()]) {
    await choose(question(page, id), "Disagree")
    await leave(page)
    await expect(deny(page)).toBeVisible()
    await other.goto("/")
    await signIn(other, bob.handle)
    await expect(other).toHaveURL("/")

    await giveUp()
    await expect(page).toHaveURL(list)
    await expect(rows(page)).not.toHaveCount(0)
    // He is signed in here as well by now, and nothing says that he is not. (It would be gone again after a while.)
    await expect(entrance(page)).toHaveCount(0)
    expect(await message(page, "You’re not signed in.").count()).toBe(0)
    // Whatever he had said would be here again.
    await page.reload()
    await expect(button(question(page, id), "Disagree")).toHaveAttribute("aria-pressed", "false")
    expect(await who(page)).toMatch(new RegExp(`^${bob.did}#`))
    expect(await tally(id)).toEqual(before)

    await signOut(other)
    await expect(entrance(page)).toBeVisible()
  }
})

test("an answer stays with whoever gave it, if somebody else signs in on another tab", async ({
  page,
  context,
  bluesky,
}) => {
  const bob = newcomer()
  bluesky.people.push(bob)
  // He is on his way to Bluesky already when she signs in.
  const other = await context.newPage()
  await other.goto("/")
  await press(entrance(other))
  await leave(other)
  await expect(deny(other)).toBeVisible()

  const ann = await enter(context)
  await page.goto("/t/home-habits?show=all")
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  const [before, ...others] = (await tally(one)) as [number, number, number]
  const untouched = await tally(two)
  await choose(question(page, one), "Agree")
  await expect.poll(() => tally(one)).toEqual([before + 1, ...others])
  await still(page)

  // Her page is still open. The server would tell it, but only when it asks the next time, and whoever taps there
  // before that may be anybody. It counts for nobody, and the page notices.
  await refuse(page, "/api/", 503)
  await authorize(other, bob.handle)
  await expect(message(other, `Signed in as @${bob.handle}`)).toBeVisible()
  await choose(question(page, two), "Disagree")
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await expect(second).toHaveAttribute("aria-pressed", "false")

  // She is back, and the page notices that as well, as soon as somebody looks at it again.
  await signOut(other)
  await signIn(other, handleOf(ann.did))
  await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")))
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  expect(await tally(two)).toEqual(untouched)
})

test("whoever signs out in one window is signed out in the others as well", async ({ page, context }) => {
  const ann = await enter(context)
  const list = "/t/honesty?show=all"
  await page.goto(list)
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await choose(question(page, one), "Agree")
  await expect.poll(() => tally(one)).toEqual([1, 0, 0])
  const other = await context.newPage()
  await other.goto("/")
  await signOut(other)

  // Nobody has touched this one. Whoever comes next must not find her answers there, or add to them.
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await choose(question(page, two), "Disagree")
  await expect(sheet(page, "Sign in to answer")).toBeVisible()
  await look(page)
  await press(sheet(page).getByRole("button", { name: "Close" }))
  await expect(sheet(page)).toHaveCount(0)

  // For herself it takes one tap, because the browser still knows her name.
  await press(entrance(page))
  await expect(sheet(page)).toContainText(`Continue as @${handleOf(ann.did)}`)
  await leave(page)
  await authorize(page, handleOf(ann.did))
  await expect(page).toHaveURL(list)
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  expect(await who(page)).toBe(ann.who)
  expect(await tally(two)).toEqual([0, 0, 0])
})

test("whoever deletes everything on one device is not named on the other one either", async ({
  page,
  browser,
  bluesky,
}) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  const other = await anotherDevice(browser)
  for (const [each, path] of [
    [page, "/people"],
    [other, "/you"],
  ] as const) {
    // These are about whoever looks at them, so they have a button of their own that asks who that is.
    await each.goto(path)
    await signIn(each, ann.handle, each.getByRole("button", { name: "Sign in with Bluesky" }))
    await expect(each).toHaveURL(path)
  }
  await press(other.getByRole("button", { name: "Delete everything" }))
  await look(other)
  await press(other.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }))
  await expect(other).toHaveURL("/")

  await page.reload()
  for (const each of [page, other]) {
    await press(entrance(each))
    await expect(sheet(each).getByRole("button", { name: "Continue with Bluesky" })).toBeVisible()
    await expect(sheet(each)).not.toContainText(ann.handle)
    expect(await who(each)).toBe("nobody")
  }
  await other.context().close()
})

test("what a browser has answered without a name gets one only if somebody says so", async ({
  page,
  browser,
  bluesky,
}) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  const list = "/t/food-drink?show=all"
  await page.goto(list)
  const [one, two, three, four] = (await idsOf(rows(page))) as [string, string, string, string]
  const totals = () => Promise.all([one, two, three, four].map(tally))
  const old = (page: Page) => page.getByRole("heading", { name: "2 answers from before you had an account" })
  const databases = (page: Page) =>
    page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name ?? ""))
  await fromBefore(page, { [one]: 1, [two]: -1 })

  // Whoever signs in now may be somebody else, so they are only told.
  await signIn(page, ann.handle)
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  const counted = [
    [1, 0, 0],
    [0, 0, 1],
    [0, 0, 0],
    [0, 0, 0],
  ]
  expect(await totals()).toEqual(counted)
  await press(message(page, "This browser has answers from before.").getByRole("button", { name: "Look" }))
  await expect(page).toHaveURL("/you")
  await press(page.getByRole("button", { name: "Add them to my account" }))
  await expect(message(page, "Added 2 answers to your account")).toBeVisible()
  await expect(old(page)).toHaveCount(0)
  await page.goto(list)
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "true")
  expect(await databases(page)).not.toContain("cohere")
  // They have been counted all along, and still are only once.
  expect(await totals()).toEqual(counted)

  // On another device they are nobody's, and somebody wants to be rid of them.
  const other = await anotherDevice(browser)
  await other.goto(list)
  await fromBefore(other, { [three]: 0, [four]: 1 })
  await press(you(other))
  await expect(old(other)).toBeVisible()
  for (const [answer, here, there] of [
    ["Keep them", 1, 1],
    ["Delete", 0, 0],
  ] as const) {
    await look(other)
    await press(other.getByRole("button", { name: "Delete them" }))
    const dialog = other.getByRole("alertdialog", { name: "Delete 2 answers?" })
    await look(other)
    await press(dialog.getByRole("button", { name: answer, exact: true }))
    await expect(dialog).toHaveCount(0)
    await expect(old(other)).toHaveCount(here)
    expect((await databases(other)).filter((name) => name === "cohere")).toHaveLength(here)
    expect(await totals()).toEqual([...counted.slice(0, 2), [0, there, 0], [there, 0, 0]])
  }
  await other.context().close()
})

/** Pulls the sheet down with a finger, so many pixels, and holds still for a moment before letting go of it. */
async function pullDown(sheet: Locator, by: number): Promise<void> {
  const box = (await sheet.boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + 24]
  const at = (dy: number) => [{ identifier: 1, clientX: x, clientY: y + dy }]
  const touch = (type: string, dy: number, touches = at(dy)) =>
    sheet.dispatchEvent(type, { touches, targetTouches: touches, changedTouches: at(dy) })
  await touch("touchstart", 0)
  for (let step = 1; step <= 10; step++) await touch("touchmove", (by * step) / 10)
  await sheet.page().waitForTimeout(150)
  await touch("touchend", by, [])
}

test("the first tap of a visitor says what it takes, and whoever closes that has said nothing", async ({
  page,
  isMobile,
}) => {
  await page.goto("/topics")
  await press(page.getByRole("main").getByRole("link", { name: /^Local decisions/ }))
  await expect(page).toHaveURL("/t/local-decisions")
  const id = (await idsOf(rows(page)))[2]!
  const here = question(page, id)
  const words = await here.getByRole("heading").innerText()
  const disagree = button(here, "Disagree")
  const before = await tally(id)
  await reach(here)
  await still(page)
  const depth = () => page.evaluate(() => scrollY)
  const start = await depth()

  const open = async () => {
    await press(disagree)
    await expect(sheet(page, "Sign in to answer")).toBeVisible()
    await expect(sheet(page)).toContainText("You’ll see how you compare with everyone")
    await expect(sheet(page)).toContainText(words)
    await expect(sheet(page)).toContainText("You disagree")
    await look(page)
  }
  const ways: [how: string, close: () => Promise<unknown>][] = [
    ["with the button", () => press(sheet(page).getByRole("button", { name: "Close" }))],
    ["with the Esc key", () => page.keyboard.press("Escape")],
    ["with a tap beside it", () => (isMobile ? page.touchscreen.tap(30, 60) : page.mouse.click(30, 60))],
    ["by going back", () => page.goBack()],
  ]
  if (isMobile) ways.push(["with a finger that pulls it down", () => pullDown(sheet(page), 160)])
  for (const [how, close] of ways) {
    await test.step(how, async () => {
      await open()
      await close()
      await expect(sheet(page)).toHaveCount(0)
      await expect(disagree).toBeFocused()
      await expect(disagree).toHaveAttribute("aria-pressed", "false")
      await expect(page).toHaveURL("/t/local-decisions")
      expect(await depth()).toBe(start)
    })
  }

  // What it says about privacy is worth reading first, and after that the question is still there.
  await open()
  await press(sheet(page).getByRole("link", { name: "Privacy" }))
  await expect(page).toHaveURL("/privacy")
  await page.goBack()
  await expect(page).toHaveURL("/t/local-decisions")
  await expect(sheet(page)).toHaveCount(0)
  await expect(disagree).toBeInViewport()
  await expect(disagree).toHaveAttribute("aria-pressed", "false")
  expect(await tally(id)).toEqual(before)
  // Nothing of all that is left to go back through.
  await page.goBack()
  await expect(page).toHaveURL("/topics")
})

test("a finger that pulls a question aside is asked as well, and the sheet needs more than a touch to go", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "it takes a finger")
  await page.goto("/t/local-decisions")
  const first = rows(page).first()
  await still(page)
  const place = await first.locator(".card").boundingBox()
  await pull(first, 160)
  await expect(sheet(page, "Sign in to answer")).toContainText("You agree")
  await still(page)
  const top = (await sheet(page).boundingBox())!.y
  await pullDown(sheet(page), 60)
  await expect.poll(async () => (await sheet(page).boundingBox())!.y).toBe(top)
  await pullDown(sheet(page), 160)
  await expect(sheet(page)).toHaveCount(0)
  // The question is in its place again, and still waiting.
  await expect.poll(() => first.locator(".card").boundingBox()).toEqual(place)
  await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "false")
})

test("an answer from before signing in takes the place of the one they gave on another device", async ({
  page,
  browser,
}) => {
  const ann = newAccount()
  const handle = handleOf(ann.did)
  const other = await anotherDevice(browser)
  await enter(other.context(), ann)
  await other.goto("/t/ai-jobs?show=all")
  const [, one, two] = (await idsOf(rows(other))) as [string, string, string]
  for (const [id, answer] of [
    [one, "Agree"],
    [two, "Pass"],
  ] as const) {
    await choose(question(other, id), answer)
    await still(other)
  }
  await expect
    .poll(() => Promise.all([tally(one), tally(two)]))
    .toEqual([
      [1, 0, 0],
      [0, 1, 0],
    ])

  // Here nobody knows of that, so both are waiting for an answer.
  await page.goto("/t/ai-jobs")
  await expect(question(page, two)).toBeAttached()
  await choose(question(page, one), "Disagree")
  await leave(page, handle)
  await authorize(page, handle)
  await expect(page).toHaveURL("/t/ai-jobs")
  // The list has only what they have not answered yet, and the one that they have come back for.
  await expect(question(page, two)).toHaveCount(0)
  await expect(button(question(page, one), "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect(question(page, one)).toHaveAttribute("data-current")
  await expect(question(page, one)).toBeInViewport({ ratio: 1 })
  // It counts once, and not twice.
  await expect.poll(() => tally(one)).toEqual([0, 0, 1])
  // The other device asks for that once in a while, and whenever it is opened again.
  await other.reload()
  await expect(button(question(other, one), "Disagree")).toHaveAttribute("aria-pressed", "true")

  // Whoever says the same as before has still said it only once, and finds it there.
  await signOut(page)
  await page.goto("/t/ai-jobs")
  await choose(question(page, two), "Pass")
  await leave(page)
  await authorize(page, handle)
  await expect(message(page, `Signed in as @${handle}`)).toBeVisible()
  await expect(question(page, one)).toHaveCount(0)
  await expect(button(question(page, two), "Pass")).toHaveAttribute("aria-pressed", "true")
  await still(page)
  await expect(button(question(page, two), "Pass")).toHaveAttribute("aria-pressed", "true")
  expect(await tally(two)).toEqual([0, 1, 0])
  await other.context().close()
})

test("a question that somebody writes before they sign in goes out as soon as they are back", async ({
  page,
  bluesky,
}) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  const text = "Social media should tell us how long we have been there"
  await page.goto("/ask?topic=social-media-rules")
  await page.getByLabel("Your question").fill(text)
  await press(page.getByRole("button", { name: "Send it in" }))
  await expect(sheet(page, "Sign in to ask")).toContainText("Everybody can see who asks a question.")
  await expect(sheet(page)).toContainText(text)
  await leave(page, ann.handle)
  await authorize(page, ann.handle)
  await expect(page).toHaveURL(/\/q\/u_\w+$/)
  await expect(page.getByRole("heading", { name: text })).toBeVisible()
  await expect(page.getByText("In review")).toBeVisible()
  // The owners have it, so it has really been sent.
  const id = page.url().split("/q/")[1]!
  const verdict = { action: "publish", body: text, topicId: "social-media-rules" } as const
  expect(await review(id, verdict)).toEqual({ done: "live", already: false })
  await expect(message(page, "Your question is live now.")).toBeVisible()
  // And there is nothing left that could be sent once more.
  await page.goto("/ask?topic=social-media-rules")
  await expect(page.getByLabel("Your question")).toHaveValue("")
})

test("whatever is in the way to Bluesky, the sheet says so, and nothing is lost by trying again", async ({
  page,
  context,
  bluesky,
}) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  await page.goto("/t/wealth-tax?show=all")
  const [id] = (await idsOf(rows(page))) as [string]
  const [before, ...others] = (await tally(id)) as [number, number, number]
  await choose(question(page, id), "Agree")
  const problem = sheet(page).getByRole("alert")
  const go = sheet(page).getByRole("button", { name: "Continue with Bluesky" })
  await look(page)

  await context.setOffline(true)
  await press(go)
  await expect(problem).toHaveText("That didn’t work. Check your connection and try again.")
  await context.setOffline(false)

  bluesky.trouble = (what) => (what.startsWith("par ") ? 503 : undefined)
  await press(go)
  await expect(problem).toHaveText("Bluesky isn’t answering right now. Try again in a moment.")
  bluesky.trouble = null

  await refuse(page, "/api/signin", 429, 1)
  await press(go)
  await expect(problem).toHaveText("That’s a lot of tries in a row. Wait a few minutes, then try again.")

  await press(sheet(page).getByRole("button", { name: "Type your handle" }))
  const handle = sheet(page).getByLabel("Your Bluesky handle")
  await expect(handle).toBeFocused()
  await handle.fill("nobody.test")
  await look(page)
  await press(sheet(page).getByRole("button", { name: "Continue", exact: true }))
  await expect(problem).toHaveText("Bluesky doesn’t know that handle. Is it spelled right?")
  await expect(handle).toHaveAttribute("aria-invalid", "true")
  // It is selected, so whoever simply types on begins again.
  await page.keyboard.type(ann.handle)
  await expect(handle).toHaveValue(ann.handle)
  await page.keyboard.press("Enter")
  await authorize(page, ann.handle)
  await expect(button(question(page, id), "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => tally(id)).toEqual([before + 1, ...others])
})

test("whoever is back without being signed in hears why, and can try again", async ({ page, browser, bluesky }) => {
  const ann = newcomer()
  bluesky.people.push(ann)
  const text = "Anybody should be able to begin again"
  await page.goto("/ask?topic=wealth-tax")
  const words = page.getByLabel("Your question")
  await words.fill(text)
  await press(page.getByRole("button", { name: "Send it in" }))
  await leave(page, ann.handle)
  await expect(deny(page)).toBeVisible()

  // A phone can open Bluesky somewhere else, and there nobody has begun anything.
  const elsewhere = await anotherDevice(browser)
  await elsewhere.goto(page.url())
  await authorize(elsewhere, ann.handle)
  const astray = message(elsewhere, "You began to sign in in another browser. Go back there, or try it here.")
  await expect(astray).toBeVisible()
  expect(await who(elsewhere)).toBe("nobody")
  await press(astray.getByRole("button", { name: "Try again" }))
  await expect(sheet(elsewhere, "Sign in to Cohere")).toBeVisible()
  await leave(elsewhere, ann.handle)
  await authorize(elsewhere, ann.handle)
  await expect(message(elsewhere, `Signed in as @${ann.handle}`)).toBeVisible()
  await elsewhere.context().close()

  // In this one nothing has happened, and whoever goes back finds what they wrote.
  await page.goBack()
  await expect(words).toHaveValue(text)
  await expect(sheet(page)).toHaveCount(0)

  bluesky.trouble = (what) => (what === "token" ? 500 : undefined)
  await press(page.getByRole("button", { name: "Send it in" }))
  await leave(page, ann.handle)
  await authorize(page, ann.handle)
  const failed = message(page, "Signing in didn’t work.")
  await expect(failed).toBeVisible()
  bluesky.trouble = null
  expect(await who(page)).toBe("nobody")
  await expect(words).toHaveValue(text)
  await press(failed.getByRole("button", { name: "Try again" }))
  await leave(page, ann.handle)
  await authorize(page, ann.handle)
  await expect(message(page, `Signed in as @${ann.handle}`)).toBeVisible()
  // Nothing goes out that they have not sent again.
  await expect(words).toHaveValue(text)
  await press(page.getByRole("button", { name: "Send it in" }))
  await expect(page.getByText("In review")).toBeVisible()
})

test("whoever signs out before an answer has been sent hears of it, and can stay or leave anyway", async ({
  page,
  context,
}) => {
  const ann = await enter(context)
  const list = "/t/taxes?show=all"
  await page.goto(list)
  const [one, two, three] = (await idsOf(rows(page))) as [string, string, string]
  const [first, second] = [button(question(page, one), "Agree"), button(question(page, two), "Disagree")]
  await installed(page)
  const unsent = message(
    page,
    "What you said last hasn’t been sent yet. It stays on this device until you sign in here again.",
  )
  const tryToLeave = async (reply: Locator) => {
    await press(you(page))
    await press(page.getByRole("button", { name: "Sign out", exact: true }))
    await expect(reply).toBeVisible()
    expect(await who(page)).toBe(ann.who)
  }

  // Only the server can end a session, because no page can get at that cookie.
  await context.setOffline(true)
  await choose(question(page, one), "Agree")
  await tryToLeave(message(page, "You’re offline. You can sign out once you’re back online."))
  // She stays, and as soon as there is a connection it goes out.
  await page.goBack()
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await context.setOffline(false)
  await expect.poll(() => tally(one)).toEqual([1, 0, 0])

  // This time it is the server that does not take it. Once it does, that is not true any more, and not said either.
  await refuse(page, "/api/push", 503)
  await choose(question(page, three), "Pass")
  await tryToLeave(unsent)
  await relent(page)
  await expect(unsent).toHaveCount(0)
  await expect.poll(() => tally(three)).toEqual([0, 1, 0])

  await page.goBack()
  await refuse(page, "/api/push", 503)
  await choose(question(page, two), "Disagree")
  await tryToLeave(unsent)
  await press(unsent.getByRole("button", { name: "Sign out anyway" }))
  await expect(page).toHaveURL("/")
  await expect(entrance(page)).toBeVisible()
  expect(await who(page)).toBe("nobody")
  await page.goto(list)
  await expect(first).toHaveAttribute("aria-pressed", "false")
  await expect(second).toHaveAttribute("aria-pressed", "false")
  expect(await tally(two)).toEqual([0, 0, 0])

  await signIn(page, handleOf(ann.did))
  await expect(first).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => tally(two)).toEqual([0, 0, 1])
})

test("whoever is signed out by the server is asked to sign in again, and loses nothing", async ({ page, context }) => {
  const ann = await enter(context)
  const list = "/t/healthy-living?show=all"
  await page.goto(list)
  const [one, two] = (await idsOf(rows(page))) as [string, string]
  await installed(page)
  // No session lasts for ever. This one ends while there is no connection, so she can still answer before she hears.
  await context.setOffline(true)
  await choose(question(page, one), "Agree")
  await context.clearCookies({ name: "session" })
  await context.setOffline(false)
  await expect(message(page, "You’re signed out. Sign in again to send 1 answer.")).toBeVisible()
  await still(page)
  await choose(question(page, two), "Disagree")
  await expect(sheet(page, "Sign in to answer")).toContainText("You disagree")
  await leave(page)
  await authorize(page, handleOf(ann.did))
  await expect(page).toHaveURL(list)
  await expect(button(question(page, one), "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(button(question(page, two), "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect
    .poll(() => Promise.all([tally(one), tally(two)]))
    .toEqual([
      [1, 0, 0],
      [0, 0, 1],
    ])
})

for (const [what, width, height, size] of [
  ["on a narrow phone", 360, 640, 100],
  ["zoomed in to 200%", 206, 640, 100],
  // On a screen as low as this, what they want to type into is out of sight at first.
  ["with text at twice the size", 360, 560, 200],
] as const) {
  test(`${what}, everything on the sheet is within reach`, async ({ page }) => {
    const wordy = "Donaudampfschifffahrtsgesellschaft".repeat(5).slice(0, 140)
    await page.setViewportSize({ width, height })
    /** What reaches beyond the sheet or the screen, or can only be seen by scrolling to the side. */
    const tooWide = () =>
      sheet(page).evaluate((sheet) => {
        const wide = [document.documentElement, sheet].filter((it) => it.scrollWidth > it.clientWidth + 1)
        const edges = sheet.getBoundingClientRect()
        const out = [sheet, ...sheet.querySelectorAll("*")].filter((it) => {
          const { left, right, width } = it.getBoundingClientRect()
          return width > 0 && (left < Math.max(0, edges.left) || right > Math.min(innerWidth, edges.right))
        })
        return [...wide, ...out].map((it) => it.outerHTML.slice(0, 80))
      })
    const isAllThere = async (...names: string[]) => {
      await expect.poll(tooWide).toEqual([])
      const buttons = names.map((name) => sheet(page).getByRole("button", { name, exact: true }))
      for (const each of [...buttons, sheet(page).getByRole("link", { name: "Privacy" })]) {
        await each.scrollIntoViewIfNeeded()
        await expect(each).toBeInViewport({ ratio: 1 })
      }
    }
    const handle = "somebody-with-a-very-long-name.example.social"
    for (const [known, names] of [
      ["", ["Continue with Bluesky", "Create an account"]],
      [handle, [`Continue as @${handle}`, "Use another account"]],
    ] as const) {
      await page.addInitScript((known) => localStorage.setItem("cohere:handle", known), known)
      await page.goto("/ask?topic=water")
      await page.addStyleTag({ content: `html { font-size: ${size}% }` })
      await page.getByLabel("Your question").fill(wordy)
      await press(page.getByRole("button", { name: "Send it in" }))
      await expect(sheet(page)).toContainText(wordy)
      await isAllThere("Close", ...names, "Type your handle")
    }
    await look(page)
    await press(sheet(page).getByRole("button", { name: "Type your handle" }))
    await expect(sheet(page).getByLabel("Your Bluesky handle")).toBeInViewport({ ratio: 1 })
    await isAllThere("Close", "Continue", "Back")
  })
}

test("the keyboard alone is enough to sign in and out", async ({ page, isMobile, bluesky }) => {
  test.skip(isMobile, "phones have none")
  const ann = newcomer()
  bluesky.people.push(ann)
  /** Goes there with the Tab key, however often that takes, and presses it. */
  const enterAt = async (target: Locator) => {
    await expect(async () => {
      await page.keyboard.press("Tab")
      await expect(target).toBeFocused({ timeout: 200 })
    }).toPass()
    await page.keyboard.press("Enter")
  }
  const run = async (command: string) => {
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type(command)
    await expect(page.getByRole("option", { selected: true })).toContainText(command)
    await page.keyboard.press("Enter")
  }
  await page.goto("/t/water?show=all")
  const [, id] = (await idsOf(rows(page))) as [string, string]
  const [before, ...others] = (await tally(id)) as [number, number, number]
  await still(page)
  await page.keyboard.press("j")
  const here = question(page, id).getByRole("heading").getByRole("link")
  await expect(here).toBeFocused()
  // Whatever comes up, whoever closes it again is still on the same question.
  for (const key of ["ControlOrMeta+k", "a"]) {
    await page.keyboard.press(key)
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(here).toBeFocused()
  }

  // With Shift it says how much they care as well, and that is not lost on the way either.
  await page.keyboard.press("Shift+A")
  await expect(sheet(page, "Sign in to answer")).toContainText("You agree, and you care a lot")
  await enterAt(sheet(page).getByRole("button", { name: "Type your handle" }))
  await page.keyboard.type(ann.handle)
  await page.keyboard.press("Enter")
  const yes = page.getByRole("button", { name: `Authorize as ${ann.handle}` })
  await enterAt(yes)
  await expect(page).toHaveURL("/t/water?show=all")
  await expect(button(question(page, id), "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(question(page, id).getByRole("button", { name: "How much you care: a lot" })).toBeAttached()
  await expect.poll(() => tally(id)).toEqual([before + 1, ...others])

  await run("Sign out")
  await expect(page).toHaveURL("/")
  await expect(entrance(page)).toBeVisible()
  expect(await who(page)).toBe("nobody")
  await run("Sign in with Bluesky")
  await enterAt(sheet(page, "Sign in to Cohere").getByRole("button", { name: `Continue as @${ann.handle}` }))
  await enterAt(yes)
  await expect(message(page, `Signed in as @${ann.handle}`)).toBeVisible()
})
