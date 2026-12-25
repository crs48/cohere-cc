import { expect, type Locator, type Page } from "@playwright/test"
import { button, idsOf, look, question, REVIEW_KEY, review, rows, somebody, tally, test } from "./helpers.ts"

// What people ask waits for an owner. Each test keeps to a topic of its own here as well.

/** Goes through the form, and stays on the page of the new question. */
async function ask(page: Page, text: string, topic: string): Promise<string> {
  await page.goto(`/ask?topic=${topic}`)
  await expect(page.getByText("We read every question before others get to see it.")).toBeVisible()
  await page.getByLabel("Your question").fill(text)
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(page.getByText("In review")).toBeVisible()
  return page.url().split("/q/")[1]!
}

/** The owners' page, on a device that has never seen the key. */
async function open(page: Page): Promise<void> {
  await page.goto("/review")
  await page.getByLabel("Key").fill(REVIEW_KEY)
  await page.getByRole("button", { name: "Open" }).click()
  await expect(title(page)).toHaveText("Questions to review")
}

const title = (page: Page): Locator => page.getByRole("heading", { level: 1 })
const card = (page: Page, text: string): Locator => page.getByRole("form", { name: text })
const message = (page: Page, text: string): Locator => page.getByRole("status").filter({ hasText: text })

/** Says yes to what cannot be undone, but reads it first. A click right away may only be the second half of the last. */
async function confirm(page: Page, name: string): Promise<void> {
  const yes = page.getByRole("alertdialog").getByRole("button", { name })
  await expect(yes).toBeVisible()
  await look(page)
  await yes.click()
}

test("a question waits until an owner has read it, and may get better words", async ({ page, browser }, testInfo) => {
  const { name } = testInfo.project
  const text = `a phone (${name}) has to last for ten years!!`
  const better = `A ${name} phone should last ten years.`
  const id = await ask(page, text, "home-habits")
  await expect(page.getByText("Only you can see this question for now.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Share this question" })).toHaveCount(0)
  const mine = page.getByRole("article")
  await button(mine, "Agree").click()
  await expect(button(mine, "Agree")).toHaveAttribute("aria-pressed", "true")

  const other = await browser.newPage()
  await other.goto(`/q/${id}`)
  await expect(title(other)).toHaveText("This question isn’t here")

  const owner = await browser.newPage()
  await open(owner)
  const field = card(owner, text).getByLabel("Question")
  await field.fill(better.padEnd(150, "?"))
  await expect(card(owner, text)).toContainText("10 characters too many")
  await card(owner, text).getByRole("button", { name: "Publish" }).click()
  await expect(card(owner, text).getByRole("alert")).toHaveText("A question can have at most 140 characters.")
  await field.fill(better)
  await card(owner, text).getByLabel("Topic").selectOption({ label: "Hot takes" })
  // Two taps are no more than one.
  await card(owner, text).getByRole("button", { name: "Publish" }).dblclick()
  await expect(message(owner, "It’s live.")).toBeVisible()
  await expect(card(owner, text)).toHaveCount(0)

  await expect(message(page, "We changed the words a little. What do you say to it now?")).toBeVisible()
  await expect(title(page)).toHaveText(better)
  await expect(page.getByRole("button", { name: "Share this question" })).toBeVisible()
  await expect(title(other)).toHaveText(better)
  await expect(other.getByRole("article")).toContainText("Hot takes")
  // That was about the words from before, and nobody gets to see it next to these.
  await expect(button(mine, "Agree")).toHaveAttribute("aria-pressed", "false")
  await expect(other.getByRole("article")).not.toContainText("answer")
  await button(mine, "Agree").click()
  await expect(other.getByRole("article")).toContainText("1 answer")

  await message(owner, "It’s live.").getByRole("button", { name: "See it" }).click()
  await expect(title(owner)).toHaveText(better)
})

test("a question like one that is there already is joined with it", async ({ page, browser }, testInfo) => {
  const there = "ai-governance-2"
  const text = `${testInfo.project.name}: strict AI rules will hold back a country`
  const before = await tally(there)
  await ask(page, text, "ai-governance")
  await button(page.getByRole("article"), "Agree").click()

  const owner = await browser.newPage()
  await open(owner)
  const same = card(owner, text).getByRole("listitem").filter({ hasText: "Strict AI rules hold a country back." })
  const dialog = owner.getByRole("alertdialog")
  await same.getByRole("button", { name: "Same as this" }).click()
  await expect(dialog).toContainText(text)
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toHaveCount(0)
  await same.getByRole("button", { name: "Same as this" }).click()
  await confirm(owner, "Join them")
  await expect(message(owner, "Joined.")).toBeVisible()
  await expect(card(owner, text)).toHaveCount(0)

  await expect(page).toHaveURL(new RegExp(`/q/${there}$`))
  await expect(message(page, "so we joined the two. What do you say to that one?")).toBeVisible()
  await expect(title(page)).toHaveText("Strict AI rules hold a country back.")
  await expect(button(page.getByRole("article"), "Agree")).toHaveAttribute("aria-pressed", "false")
  expect(await tally(there)).toEqual(before)
  await button(page.getByRole("article"), "Agree").click()
  await expect.poll(() => tally(there)).toEqual([before[0]! + 1, before[1], before[2]])
})

test("a question that is declined comes back to its writer", async ({ page, browser }, testInfo) => {
  const text = `${testInfo.project.name} is the best of them all, buy one today`
  await ask(page, text, "banks-debt")
  const owner = await browser.newPage()
  await open(owner)
  await card(owner, text).getByRole("button", { name: "Decline" }).click()
  await confirm(owner, "Decline it")
  await expect(message(owner, "Declined.")).toBeVisible()
  await expect(card(owner, text)).toHaveCount(0)

  await expect(message(page, "Your question wasn’t approved.")).toBeVisible()
  await expect(page.getByLabel("Your question")).toHaveValue(text)
})

test("the owners' page is only for those who have the key", async ({ page }, testInfo) => {
  const link = page.getByRole("link", { name: /^Questions to review/ })
  await page.goto("/you")
  await expect(title(page)).toHaveText("You")
  await expect(link).toHaveCount(0)

  const text = `Banks near ${testInfo.project.name} should open on Sundays`
  const id = await somebody().suggest(text, "business")
  await page.goto("/review")
  await page.getByLabel("Key").fill("something else that is long enough")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("alert")).toHaveText("That isn’t the right key.")
  await expect(card(page, text)).toHaveCount(0)
  await page.getByLabel("Key").fill(REVIEW_KEY)
  await page.keyboard.press("Enter")
  await expect(card(page, text)).toBeVisible()

  // It has to be typed only once.
  await page.goto("/you")
  await link.click()
  await expect(card(page, text)).toBeVisible()
  await page.getByRole("button", { name: "Forget the key on this device" }).click()
  await expect(page.getByLabel("Key")).toBeVisible()
  await page.reload()
  await expect(page.getByLabel("Key")).toBeVisible()
  await expect(card(page, text)).toHaveCount(0)
  await review(id, { action: "decline" })
})

test("two owners at once do not get in each other's way", async ({ page, browser }, testInfo) => {
  const texts = ["lift", "stairs"].map((what) => `Every ${testInfo.project.name} should come with a ${what}`)
  const [first, second] = texts as [string, string]
  const other = await browser.newPage()
  await open(page)
  await open(other)
  // What is asked in the meantime shows up by itself.
  await somebody().suggest(first, "growth")
  await somebody().suggest(second, "growth")
  for (const owner of [page, other]) for (const text of texts) await expect(card(owner, text)).toBeVisible()

  await card(page, first).getByRole("button", { name: "Publish" }).click()
  await expect(card(page, first)).toHaveCount(0)
  // On the other screen nothing moves. Whoever decides about it as well hears that it is done.
  await expect(other.getByRole("form").filter({ hasText: "Same as this" })).not.toHaveCount(0)
  await expect(card(other, first)).toBeVisible()
  await card(other, first).getByRole("button", { name: "Decline" }).click()
  await confirm(other, "Decline it")
  await expect(message(other, "That one is live already.")).toBeVisible()
  await expect(card(other, first)).toHaveCount(0)

  // The same words as one that is live by now can only be joined with it.
  await card(other, second).getByLabel("Question").fill(first.toUpperCase())
  await card(other, second).getByRole("button", { name: "Publish" }).click()
  await expect(card(other, second).getByRole("alert")).toContainText("There is one with exactly these words already.")
  await card(other, second).getByRole("listitem").filter({ hasText: first }).getByRole("button").click()
  await confirm(other, "Join them")
  await expect(message(other, "Joined.")).toBeVisible()
})

for (const [what, width, size] of [
  ["on a narrow phone", 360, 100],
  ["zoomed in to 200%", 206, 100],
  ["with text at twice the size", 360, 200],
] as const) {
  test(`${what}, an owner can reach everything`, async ({ page }, testInfo) => {
    const start = `${testInfo.project.name} ${width} ${size}: Strict AI rules hold a country back.`
    const text = `${start} ${"Donaudampfschifffahrtsgesellschaft".repeat(4)}`.slice(0, 140)
    const id = await somebody().suggest(text, "ai-governance")
    await page.setViewportSize({ width, height: 640 })
    await open(page)
    await page.addStyleTag({ content: `html { font-size: ${size}% }` })
    const tooWide = () =>
      page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll("form, form *:not(.sr-only), [role=alertdialog]")]
          .filter((element) => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0)
          .map((element) => element.outerHTML.slice(0, 80)),
      )
    await expect(card(page, text).getByRole("button", { name: "Same as this" }).first()).toBeVisible()
    await expect.poll(tooWide).toEqual([])
    for (const [opens, decides] of [
      ["Same as this", "Join them"],
      ["Decline", "Decline it"],
    ] as const) {
      await look(page)
      await card(page, text).getByRole("button", { name: opens }).first().click()
      const dialog = page.getByRole("alertdialog")
      for (const name of [decides, "Cancel"]) {
        await dialog.getByRole("button", { name }).scrollIntoViewIfNeeded()
        await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 })
      }
      await expect.poll(tooWide).toEqual([])
      await dialog.getByRole("button", { name: "Cancel" }).click()
      await expect(dialog).toHaveCount(0)
    }
    await review(id, { action: "decline" })
  })
}

test("what visitors have asked is a list of its own", async ({ page }, testInfo) => {
  const text = `Every ${testInfo.project.name} should come with instructions that people can read`
  const id = await somebody().ask(text, "travel")
  await page.goto("/topics")
  await page.getByRole("link", { name: /^Asked by visitors/ }).click()
  await expect(page).toHaveURL("/?from=visitors")
  await expect(question(page, id)).toBeVisible()
  for (const each of await idsOf(rows(page))) expect(each).toMatch(/^u_/)
  await page.getByRole("link", { name: "Trending" }).click()
  await expect(page).toHaveURL("/?from=visitors&sort=trending")
  await expect(question(page, id)).toBeVisible()
  await page.getByRole("link", { name: "Show the others, too" }).click()
  await expect(page).toHaveURL("/?sort=trending")
  await expect.poll(async () => (await idsOf(rows(page))).some((each) => !each.startsWith("u_"))).toBe(true)
})

test("the keyboard is enough to go through them", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have none")
  const texts = ["one", "two", "three"].map((each) => `Nobody needs more than ${each} of these`)
  for (const text of texts) await somebody().suggest(text, "manners")
  await open(page)
  const [first, second, third] = texts.map((text) => card(page, text)) as [Locator, Locator, Locator]
  await expect(third).toBeVisible()

  // Enter alone does nothing in the text, so that nobody publishes something by accident.
  await first.getByLabel("Question").focus()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.type(`${texts[0]}, ever.`)
  await page.keyboard.press("Enter")
  await expect(first.getByLabel("Question")).toHaveValue(`${texts[0]}, ever.`)
  await page.keyboard.press("Control+Enter")
  await expect(message(page, "It’s live.")).toBeVisible()
  await expect(first).toHaveCount(0)

  // Then it goes on with the next one.
  await expect(second).toBeFocused()
  // On the way to the text is whoever asked it.
  await page.keyboard.press("Tab")
  await page.keyboard.press("Tab")
  await expect(second.getByLabel("Question")).toBeFocused()
  await second.getByRole("button", { name: "Decline" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("alertdialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(second.getByRole("button", { name: "Decline" })).toBeFocused()
  await page.keyboard.press("Enter")
  await page.getByRole("button", { name: "Decline it" }).focus()
  await page.keyboard.press("Enter")
  await expect(message(page, "Declined.")).toBeVisible()
  await expect(third).toBeFocused()
})
