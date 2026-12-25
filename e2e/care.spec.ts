import { expect, type Locator, type Page } from "@playwright/test"
import {
  button,
  choose,
  enter,
  idsOf,
  installed,
  look,
  press,
  question,
  rows,
  saved,
  show,
  somebody,
  still,
  test,
} from "./helpers.ts"

// What else there is to say about an answer: how much you care, and that you want to come back to it. Each test keeps
// to a topic of its own here as well.

/** Its name also says how much that is. */
const caring = (within: Locator): Locator => within.getByRole("button", { name: /^How much you care: / })
const revisiting = (within: Locator): Locator => within.getByRole("button", { name: "Revisit later" })
const signs = (within: Locator): Locator => within.locator(".sign:not([data-sign=sit])")
const expectCare = (within: Locator, much: "a lot" | "a little" | "normal") =>
  expect(caring(within)).toHaveAccessibleName(`How much you care: ${much}`)
const expectRevisit = (within: Locator, wanted: boolean) =>
  expect(revisiting(within)).toHaveAttribute("aria-pressed", String(wanted))
const ANY = expect.any(Number)

/** A page that has just been opened still asks for this and that by itself. Waits until it has not for a second. */
async function quiet(page: Page): Promise<void> {
  let last = Date.now()
  const note = () => {
    last = Date.now()
  }
  page.on("request", note)
  page.on("requestfinished", note)
  await expect.poll(() => Date.now() - last > 1_000, { timeout: 15_000 }).toBe(true)
  page.off("request", note)
  page.off("requestfinished", note)
}

test("an answer still takes one tap, and what else there is to say comes after it", async ({ page, isMobile }) => {
  await page.goto("/t/commitment")
  const [first, second] = [rows(page).nth(0), rows(page).nth(1)]
  await expect(first).toHaveAttribute("data-current")
  await expect(signs(page.locator("main"))).toHaveCount(0)
  await press(button(first, "Agree"))
  await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("data-current")
  await expectCare(first, "normal")
  await expectRevisit(first, false)
  await still(page)

  // Nothing moves for them, neither when they come nor when they are used.
  const places = () => rows(page).evaluateAll((all) => all.map((row) => row.getBoundingClientRect().top))
  const before = await places()
  await press(caring(first))
  await expect(page.getByText("You care a lot", { exact: true })).toBeInViewport({ ratio: 1 })
  await expect(page.locator("p[aria-live=polite]")).toHaveText("You care a lot.")
  await expectCare(first, "a lot")
  await press(revisiting(first))
  await expect(page.getByText("Saved under Revisit", { exact: true })).toBeInViewport({ ratio: 1 })
  await expectRevisit(first, true)
  expect(await places()).toEqual(before)
  await expect(page).toHaveURL("/t/commitment")
  // And your thumb is still on the next question. (A mouse is where it is.)
  if (isMobile) await expect(second).toHaveAttribute("data-current")
})

test("you care a lot first, then a little, then as usual, and still do tomorrow", async ({ page }) => {
  await page.goto("/t/hope")
  const first = rows(page).first()
  const [id] = (await idsOf(first)) as [string]
  await choose(first, "Disagree")
  await still(page)
  for (const much of ["a lot", "a little", "normal", "a lot"] as const) {
    await press(caring(first))
    await expectCare(first, much)
  }
  await expect.poll(() => saved(page)).toEqual([[id, -1, ANY, 1, false]])

  await page.goto("/t/hope?show=answered")
  await expectCare(question(page, id), "a lot")
  // On its own page it says so in words.
  await page.goto(`/q/${id}`)
  const article = page.getByRole("article")
  await expect(article.getByRole("button", { name: "A lot" })).toHaveAttribute("aria-pressed", "true")
  await press(article.getByRole("button", { name: "A little" }))
  await expect(article.getByRole("button", { name: "A little" })).toHaveAttribute("aria-pressed", "true")
  await expect(article.getByRole("button", { name: "A lot" })).toHaveAttribute("aria-pressed", "false")
  await page.goBack()
  await expectCare(question(page, id), "a little")
  await expect.poll(() => saved(page)).toEqual([[id, -1, ANY, -1, false]])
})

test("what you want to revisit is a list of its own", async ({ page }) => {
  await page.goto("/t/purpose")
  await show(page, "Revisit")
  await expect(page.getByText("Nothing to revisit")).toBeVisible()
  await show(page, "Unanswered")
  const [one, two, three] = (await idsOf(rows(page))) as [string, string, string]
  for (const id of [one, two, three]) {
    await choose(question(page, id), "Pass")
    await still(page)
  }
  for (const id of [one, three]) {
    await press(revisiting(question(page, id)))
    await expectRevisit(question(page, id), true)
  }
  await show(page, "Revisit")
  await expect(rows(page)).toHaveCount(2)
  expect((await idsOf(rows(page))).sort()).toEqual([one, three].sort())

  // What you have dealt with does not jump away under your finger, but it is gone the next time.
  await look(page)
  await press(revisiting(question(page, one)))
  await expectRevisit(question(page, one), false)
  await expect(rows(page)).toHaveCount(2)
  await page.goto("/you")
  await press(page.getByRole("link", { name: "1 question to revisit" }))
  await expect(page).toHaveURL("/?show=revisit")
  await expect(rows(page)).toHaveCount(1)
  await expectRevisit(question(page, three), true)
})

test("both work without a connection, in every tab, and are sent later", async ({ page, context }) => {
  await page.goto("/t/family")
  await installed(page)
  const other = await context.newPage()
  await other.goto("/t/family?show=revisit")
  await expect(other.getByText("Nothing to revisit")).toBeVisible()
  await context.setOffline(true)

  const first = rows(page).first()
  const [id] = (await idsOf(first)) as [string]
  await page.bringToFront()
  await choose(first, "Agree")
  await still(page)
  await press(caring(first))
  await press(revisiting(first))
  await expectRevisit(first, true)
  // The list on the other tab was empty, so it does not have to be put together again by hand.
  await expect(rows(other)).toHaveCount(1)
  await expectCare(question(other, id), "a lot")

  await page.goto("/t/family?show=revisit")
  await expectCare(question(page, id), "a lot")
  await expectRevisit(question(page, id), true)
  await context.setOffline(false)
  await expect.poll(() => saved(page), { timeout: 15_000 }).toEqual([[id, 1, ANY, 1, true]])
})

test("whoever has been signed out is asked to sign in, and what they said before that is kept", async ({
  page,
  context,
}) => {
  const ann = await enter(context)
  await page.goto("/t/short-term?show=all")
  const first = rows(page).first()
  const [id] = (await idsOf(first)) as [string]
  await choose(first, "Agree")
  await expect.poll(() => saved(page)).toEqual([[id, 1, ANY, 0, false]])
  await still(page)
  await quiet(page)
  // No session lasts for ever. The page only hears of it when it has something to send.
  await context.clearCookies({ name: "session" })
  await press(caring(first))
  await expect(page.getByRole("status").filter({ hasText: "Sign in again to send 1 answer." })).toBeVisible()
  await press(revisiting(first))
  const sheet = page.getByRole("dialog", { name: "Sign in to Cohere" })
  await expect(sheet).toBeVisible()
  await look(page)
  await press(sheet.getByRole("button", { name: "Close" }))
  await expect(sheet).toHaveCount(0)
  await expectCare(first, "a lot")
  await expectRevisit(first, false)

  await enter(context, ann)
  await page.reload()
  await expectCare(question(page, id), "a lot")
  await expect.poll(() => saved(page)).toEqual([[id, 1, ANY, 1, false]])
})

test("whoever passes has nothing to care about, and what is taken back leaves nothing behind", async ({ page }) => {
  const id = "future-generations-1"
  await page.goto(`/q/${id}`)
  const article = page.getByRole("article")
  await expect(revisiting(article)).toHaveCount(0)
  await press(button(article, "Pass"))
  await expect(revisiting(article)).toBeVisible()
  await expect(article.getByText("How much do you care?")).toHaveCount(0)
  await press(revisiting(article))
  await expectRevisit(article, true)
  // Whoever has thought about it takes a side after all. They still want to come back to it.
  await press(button(article, "Agree"))
  await expect(article.getByText("How much do you care?")).toBeVisible()
  await expectRevisit(article, true)
  await press(article.getByRole("button", { name: "A lot" }))
  await expect.poll(() => saved(page)).toEqual([[id, 1, ANY, 1, true]])

  await press(article.getByRole("button", { name: "Take back my answer" }))
  await expect(revisiting(article)).toHaveCount(0)
  await expect.poll(() => saved(page)).toEqual([[id, null, ANY, 0, false]])
  await look(page)
  await press(button(article, "Agree"))
  await expect(article.getByRole("button", { name: "Normal" })).toHaveAttribute("aria-pressed", "true")
  await expectRevisit(article, false)
})

test("how many others care a lot is only said of enough people, and only roughly", async ({ page }) => {
  const id = "right-wrong-1"
  // Four of nine are 44%. With one more who does not, it is two in five.
  await Promise.all(Array.from({ length: 9 }, (_, i) => somebody().answer([id, 1, i < 4 ? 1 : 0])))
  await page.goto(`/q/${id}`)
  const article = page.getByRole("article")
  await press(button(article, "Disagree"))
  await expect(button(article, "Agree")).toHaveText("90% Agree 9 answers")
  await expect(article.getByText(/care a lot/)).toHaveCount(0)
  await somebody().answer([id, 1])
  await expect(article.getByText("40% of those who agree care a lot.")).toBeVisible()
})

test.describe("on the narrowest phones", () => {
  test.skip(({ isMobile }) => !isMobile, "it takes a phone")
  test.use({ viewport: { width: 360, height: 640 } })

  test("both signs are in reach of a thumb, beside whatever the topic is called", async ({ page }) => {
    // "Generations to come" and "The state of the world" are among the longest names there are.
    for (const topic of ["future-generations", "state-of-the-world"]) {
      await page.goto(`/t/${topic}`)
      const first = rows(page).first()
      await choose(first, "Agree")
      await still(page)
      const [care, revisit, words, bar] = await Promise.all(
        [caring(first), revisiting(first), first.locator(".meta"), first.locator(".answers")].map(
          async (part) => (await part.boundingBox())!,
        ),
      )
      for (const each of [care!, revisit!]) {
        expect(each.width).toBeGreaterThanOrEqual(40)
        expect(each.height).toBeGreaterThanOrEqual(44)
        expect(each.x + each.width).toBeLessThanOrEqual(360)
      }
      expect(care!.x + care!.width).toBeLessThanOrEqual(revisit!.x)
      // The words end before the signs do begin, and the signs themselves are above the result.
      const end = await first.locator(".meta").evaluate((meta) => {
        const range = document.createRange()
        range.selectNodeContents(meta)
        return Math.max(
          ...[...range.getClientRects()].map((each) => Math.min(each.right, meta.getBoundingClientRect().right)),
        )
      })
      expect(end).toBeLessThanOrEqual(care!.x + 12)
      expect(words!.y + words!.height).toBeLessThanOrEqual(bar!.y + 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
    }
  })
})

test.describe("with a keyboard", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("W and R say more about your last answer, and Shift says it right away", async ({ page }) => {
    await page.goto("/t/conflict")
    const [first, second, third] = [0, 1, 2].map((i) => rows(page).nth(i)) as [Locator, Locator, Locator]
    await expect(first).toHaveAttribute("data-current")
    // As long as there is no answer, there is nothing more to say.
    await page.keyboard.press("w")
    await page.keyboard.press("r")
    await expect(signs(page.locator("main"))).toHaveCount(0)

    await page.keyboard.press("a")
    await page.keyboard.press("w")
    await page.keyboard.press("r")
    await expectCare(first, "a lot")
    await expectRevisit(first, true)
    await expect(second).toHaveAttribute("data-current")
    await page.keyboard.press("Shift+D")
    await expect(button(second, "Disagree")).toHaveAttribute("aria-pressed", "true")
    await expectCare(second, "a lot")
    await page.keyboard.press("Shift+S")
    await expect(button(third, "Pass")).toHaveAttribute("aria-pressed", "true")
    await expectRevisit(third, true)
    await expect(caring(third)).toHaveCount(0)

    // On a question that is answered, they are about that one.
    await page.keyboard.press("k")
    await page.keyboard.press("k")
    await expect(second).toHaveAttribute("data-current")
    await page.keyboard.press("w")
    await expectCare(second, "a little")
    await expectCare(first, "a lot")
  })

  test("what you have not used only shows where you are, and you can still reach it", async ({ page }) => {
    await page.goto("/t/thinking-together")
    await rows(page).first().waitFor()
    for (const key of "ass") await page.keyboard.press(key)
    await still(page)
    const seen = (row: Locator) => revisiting(row).evaluate((sign) => getComputedStyle(sign).opacity === "1")
    const [first, second, third] = [0, 1, 2].map((i) => rows(page).nth(i)) as [Locator, Locator, Locator]
    // The mouse is not on any of them.
    await expect.poll(() => Promise.all([first, second, third].map(seen))).toEqual([false, false, true])
    await first.hover()
    await expect.poll(() => seen(first)).toBe(true)
    await revisiting(first).click()
    await second.hover()
    await expect.poll(() => Promise.all([first, second].map(seen))).toEqual([true, true])
  })

  test("the command menu says it as well", async ({ page }) => {
    await page.goto("/q/profit-planet-1")
    const article = page.getByRole("article")
    await article.waitFor()
    await page.keyboard.press("a")
    await expect(button(article, "Agree")).toHaveAttribute("aria-pressed", "true")
    const menu = page.getByRole("dialog")
    const field = page.getByRole("combobox")
    for (const [text, what] of [
      ["care a little", "I care a little about this"],
      ["revisit", "Revisit this later"],
    ] as const) {
      await page.keyboard.press("ControlOrMeta+k")
      await field.fill(text)
      await expect(menu.getByRole("option", { name: what })).toBeVisible()
      await menu.getByRole("option", { name: what }).click()
      await expect(menu).toHaveCount(0)
    }
    await expect(article.getByRole("button", { name: "A little" })).toHaveAttribute("aria-pressed", "true")
    await expectRevisit(article, true)
  })
})
