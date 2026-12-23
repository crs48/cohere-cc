import { expect } from "@playwright/test"
import { button, installed, middle, question, row, rows, somebody, tally, test } from "./helpers.ts"

// Each test keeps to a topic of its own, because several of them share a server.

test("answering shows how everybody else answered, right where you tapped", async ({ page }) => {
  for (const choice of [1, 1, 0] as const) await somebody().answer(["ai-safety-1", choice])
  await page.goto("/t/ai-safety")
  const first = question(page, "ai-safety-1")
  await expect(first).toContainText("3 answers")
  await expect(first).not.toContainText("%")
  const before = await first.boundingBox()

  await button(first, "Disagree").click()
  await expect(button(first, "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect(first).toContainText("4 answers")
  await expect(first.getByRole("button")).toHaveText(["25% Disagree", "25% Pass", "50% Agree"])
  expect((await first.boundingBox())!.height).toBe(before!.height)
})

test("the next question comes to your thumb", async ({ page }) => {
  await page.goto("/t/ai-jobs")
  await rows(page).first().waitFor()
  let thumb = await middle(button(rows(page).first(), "Agree"))
  for (let i = 0; i < 4; i++) {
    await button(rows(page).nth(i), "Agree").click()
    await expect(page.locator("html[data-gliding]")).toHaveCount(0)
    const next = await middle(button(rows(page).nth(i + 1), "Agree"))
    // The first question sits below the page's header. From then on everything lines up.
    if (i > 0) expect(Math.abs(next - thumb)).toBeLessThan(2)
    thumb = next
  }
})

test("a second tap by accident does not answer the question that slides in", async ({ page }) => {
  await page.goto("/t/ai-creativity")
  const agree = button(rows(page).first(), "Agree")
  const box = (await agree.boundingBox())!
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 20 })
  await page.waitForTimeout(400)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(1)
})

test("you can change your mind", async ({ page }) => {
  await page.goto("/t/ai-companions")
  const first = rows(page).first()
  const id = (await first.getByRole("link").last().getAttribute("href"))!.split("/").pop()!
  await button(first, "Agree").click()
  await expect.poll(() => tally(id)).toEqual([1, 0, 0])
  await expect(first).toContainText("You’re the first")
  await button(first, "Pass").click()
  await expect(first.getByRole("button")).toHaveText(["0% Disagree", "100% Pass", "0% Agree"])
  await expect.poll(() => tally(id)).toEqual([0, 1, 0])
})

test("your answers are still there after a reload, and the list moves on without them", async ({ page }) => {
  await page.goto("/t/climate-action")
  const text = (await rows(page).first().getByRole("heading").textContent())!
  await button(rows(page).first(), "Agree").click()
  await expect(row(page, text)).toContainText("100% Agree")

  await page.reload()
  await expect(rows(page).first()).toBeVisible()
  await expect(row(page, text)).toHaveCount(0)
  await page.getByLabel("Show").selectOption("Answered")
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, text)).toContainText("100% Agree")
  await page.getByLabel("Show").selectOption("All")
  await expect(rows(page)).toHaveCount(8)
})

test("other people's answers arrive while you watch", async ({ page }) => {
  await page.goto("/q/energy-1")
  const answers = page.getByRole("group", { name: "Your answer" }).first()
  await button(answers, "Agree").click()
  await expect(page.getByRole("table")).toContainText("100%")
  await somebody().answer(["energy-1", -1])
  await expect(page.getByRole("table")).toContainText("50%")
  await expect(page.getByText("2 answers").first()).toBeVisible()
})

test("the list is there before the browser has asked the server for anything", async ({ page }) => {
  await page.route("**/api/**", () => {})
  await page.goto("/t/kids-screens")
  await expect(rows(page).first()).toBeVisible()
  await button(rows(page).first(), "Pass").click()
  await expect(rows(page).first()).toContainText("% Pass")
})

test("without a connection you can open it, answer, and have it sent later", async ({ page, context }) => {
  await page.goto("/t/food-farming")
  await installed(page)
  await context.setOffline(true)
  await page.goto("/t/food-farming")
  await expect(rows(page)).toHaveCount(8)
  const first = rows(page).first()
  const id = (await first.getByRole("link").last().getAttribute("href"))!.split("/").pop()!
  await button(first, "Disagree").click()
  await expect(first).toContainText("100% Disagree")
  await expect(page.getByText("Offline.")).toBeVisible()
  await page.reload()
  await expect(rows(page)).toHaveCount(7)

  await context.setOffline(false)
  await expect.poll(() => tally(id), { timeout: 15_000 }).toEqual([0, 0, 1])
  await expect(page.getByText("Offline.")).toBeHidden()
})

test("sorting", async ({ page }) => {
  const someone = somebody()
  await someone.answer(["wildlife-3", 1], ["wildlife-5", 1])
  await somebody().answer(["wildlife-5", -1])
  await page.goto("/t/wildlife")
  await expect(question(page, "wildlife-5")).toContainText("2 answers")
  await page.getByRole("link", { name: "Popular" }).click()
  const order = () => rows(page).getByRole("heading").allTextContents()
  const link = (n: number) => rows(page).nth(n).getByRole("heading").getByRole("link")
  await expect(link(0)).toHaveAttribute("href", "/q/wildlife-5")
  await expect(link(1)).toHaveAttribute("href", "/q/wildlife-3")

  await page.getByRole("link", { name: "New", exact: true }).click()
  await expect(page).toHaveURL(/sort=new/)
  await page.getByRole("link", { name: "Shuffle" }).click()
  await expect(page).toHaveURL(/sort=shuffle/)
  const seen = new Set<string>()
  for (let i = 0; i < 5; i++) {
    seen.add((await order()).join())
    await page.getByRole("link", { name: "Shuffle" }).click()
  }
  expect(seen.size).toBeGreaterThan(1)
  await page.getByRole("link", { name: "Popular" }).click()
  await expect(page).toHaveURL(/\/t\/wildlife$/)
  await expect(link(0)).toHaveAttribute("href", "/q/wildlife-5")
})

test("at the end of a topic there is a next one", async ({ page }) => {
  await page.goto("/t/space")
  for (let i = 0; i < 8; i++) {
    await button(rows(page).nth(i), "Pass").click()
    await expect(page.locator("html[data-gliding]")).toHaveCount(0)
  }
  await expect(page.getByText("8 of 8 answered")).toBeAttached()
  await expect(page.getByText("That’s all of Space")).toBeInViewport()
  await page.getByRole("link", { name: /^Next: / }).click()
  await expect(rows(page)).toHaveCount(8)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
})

test("topics lead to subtopics, breadcrumbs lead back", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("navigation", { name: "Topics" }).getByRole("link", { name: "Artificial intelligence" }).click()
  await expect(page).toHaveURL("/t/ai")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Artificial intelligence")
  await page.getByRole("navigation", { name: "Topics" }).getByRole("link", { name: "AI governance" }).click()
  await expect(page).toHaveURL("/t/ai-governance")
  await expect(page).toHaveTitle("AI governance · Cohere")
  await expect(rows(page)).toHaveCount(8)
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "All topics" }).click()
  await expect(page).toHaveURL("/")
})

test("going back takes you to where you were", async ({ page }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  await rows(page).nth(11).scrollIntoViewIfNeeded()
  await expect(rows(page).nth(20)).toBeAttached()
  await rows(page).nth(20).scrollIntoViewIfNeeded()
  const target = rows(page).nth(20).getByRole("heading").getByRole("link")
  const text = (await target.textContent())!
  const y = await middle(target)
  await target.click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.goBack()
  await expect(row(page, text)).toBeVisible()
  expect(Math.abs((await middle(row(page, text).getByRole("heading").getByRole("link"))) - y)).toBeLessThan(3)
})

test("search, and ask what is not there yet", async ({ page, browser }, testInfo) => {
  await page.goto("/")
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await expect(field).toBeFocused()
  await field.fill("climate energy")
  await expect(rows(page).first()).toContainText("Energy")
  const mine = `Trains should always have a quiet ${testInfo.project.name} car`
  await field.fill(mine)
  await expect(rows(page)).toHaveCount(0)
  await page.getByRole("link", { name: "Ask it yourself" }).click()

  await expect(page.getByLabel("Your question")).toHaveValue(mine)
  await page.getByRole("button", { name: "Ask everyone" }).click()
  await expect(page.getByText("Pick a topic for it.")).toBeVisible()
  await page.getByLabel("Topic").selectOption({ label: "Getting around" })
  await page.getByRole("button", { name: "Ask everyone" }).click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(page.getByText("Sending…")).toBeHidden()

  const other = await browser.newPage()
  await other.goto(page.url())
  await expect(other.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(other).toHaveTitle(`${mine} · Cohere`)
  await other.close()
})

test("a half-written question survives a look at another one", async ({ page }) => {
  await page.goto("/ask")
  await page.getByLabel("Your question").fill("Every powerful AI should have an off switch, always")
  await page.getByLabel("Topic").selectOption({ label: "AI safety" })
  await page.getByRole("link", { name: /off switch that a person controls/ }).click()
  await expect(page).toHaveURL(/\/q\/ai-safety-1$/)
  await page.goBack()
  await expect(page.getByLabel("Your question")).toHaveValue("Every powerful AI should have an off switch, always")
  await expect(page.getByLabel("Topic")).toHaveValue("ai-safety")
})

test("a new version takes over when nobody is looking, and loses nothing", async ({ page }) => {
  await page.goto("/ask")
  await installed(page)
  await page.getByLabel("Your question").fill("Half a thought about")
  await page.evaluate(async () => {
    document.documentElement.dataset.version = "old"
    const takeover = new Promise((done) => navigator.serviceWorker.addEventListener("controllerchange", done))
    // To the browser this is another service worker, just like the one of the next version.
    await navigator.serviceWorker.register("/sw.js?next")
    await takeover
  })
  await expect(page.locator("html[data-version=old]")).toBeAttached()

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true })
    document.dispatchEvent(new Event("visibilitychange"))
  })
  await expect(page.locator("html[data-version=old]")).toHaveCount(0)
  await expect(page.getByLabel("Your question")).toHaveValue("Half a thought about")
})

test("the address is right, however quickly you switch", async ({ page }) => {
  await page.goto("/t/housing")
  await page.getByRole("link", { name: "New", exact: true }).click()
  await page.waitForTimeout(600)
  await expect(page).toHaveURL("/t/housing?sort=new")

  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("searchbox").fill("rent")
  await expect(rows(page).first()).toContainText(/rent/i)
  await page.getByRole("link", { name: "Popular" }).click()
  await page.waitForTimeout(600)
  await expect(page).toHaveURL("/t/housing?q=rent")
})

test("a page that is too old for the server gets the new version, but does not keep trying", async ({ page }) => {
  let pages = 0
  page.on("load", () => pages++)
  await page.route("**/api/sync*", (route) => route.fulfill({ status: 409 }))
  await page.goto("/")
  await expect.poll(() => pages).toBe(2)
  await expect(rows(page).first()).toBeVisible()
  await page.waitForTimeout(3_000)
  expect(pages).toBe(2)
})

test("a question somebody asked before is pointed out", async ({ page }) => {
  await page.goto("/ask")
  await page.getByLabel("Your question").fill("strict ai rules hold a country back")
  await expect(page.getByRole("alert")).toHaveText("Somebody has already asked that.")
  await page.getByRole("link", { name: "Strict AI rules hold a country back." }).click()
  await expect(page).toHaveURL(/\/q\/ai-governance-2$/)
})

test("new questions are announced, not pushed in under your finger", async ({ page, browser }, testInfo) => {
  await page.goto("/t/housing?sort=new")
  await expect(rows(page)).not.toHaveCount(0)
  const count = await rows(page).count()
  const other = await browser.newPage()
  await other.goto("/ask?topic=housing")
  const text = `Every ${testInfo.project.name} street needs a bench or two`
  await other.getByLabel("Your question").fill(text)
  await other.getByRole("button", { name: "Ask everyone" }).click()
  const announcement = page.getByRole("button", { name: /new questions?$/ })
  await expect(announcement).toBeVisible()
  await expect(rows(page)).toHaveCount(count)
  await announcement.click()
  await expect(row(page, text)).toBeVisible()
  await other.close()
})

test("how you compare, and deleting it all", async ({ page }) => {
  const people = Array.from({ length: 6 }, somebody)
  const topic = "free-speech"
  await page.goto(`/t/${topic}`)
  const ids = await rows(page)
    .getByRole("heading")
    .getByRole("link")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")!.split("/").pop()!))
  await Promise.all(people.map((person) => person.answer(...ids.slice(0, 4).map((id) => [id, 1] as [string, 1]))))
  for (const id of ids.slice(0, 4)) {
    await expect(question(page, id)).toContainText("6 answers")
    await button(question(page, id), id === ids[0] ? "Disagree" : "Agree").click()
    await expect(page.locator("html[data-gliding]")).toHaveCount(0)
  }
  const you = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ })
  await you.click()
  await expect(page.getByText("75%", { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Where you stand apart" })).toBeVisible()
  await expect(rows(page)).toHaveCount(1)

  await page.getByRole("button", { name: "Delete all my answers" }).click()
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page).toHaveURL("/")
  await you.click()
  await expect(page.getByRole("link", { name: "Start answering" })).toBeVisible()
  expect(await tally(ids[0]!)).toEqual([6, 0, 0])
})

test("two tabs keep up with each other", async ({ page, context }) => {
  await page.goto("/t/voting?show=all")
  const other = await context.newPage()
  await other.goto("/t/voting?show=all")
  const text = (await rows(page).first().getByRole("heading").textContent())!
  await button(row(page, text), "Agree").click()
  await expect(button(row(other, text), "Agree")).toHaveAttribute("aria-pressed", "true")
})

test("an address that leads nowhere", async ({ page }) => {
  const missing = await page.goto("/nowhere")
  expect(missing!.status()).toBe(404)
  await expect(page.getByRole("heading", { name: "There’s nothing at this address" })).toBeVisible()
  await page.goto("/q/not-a-question")
  await expect(page.getByRole("heading", { name: "This question isn’t here" })).toBeVisible()
  await page.goto("/t/not-a-topic")
  await expect(page.getByText("This topic isn’t here")).toBeVisible()
})

test.describe("with a keyboard", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("letters answer, J and K move", async ({ page }) => {
    await page.goto("/t/privacy")
    await rows(page).first().waitFor()
    await page.keyboard.press("a")
    await expect(button(rows(page).nth(0), "Agree")).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("s")
    await expect(button(rows(page).nth(1), "Pass")).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("j")
    await page.keyboard.press("d")
    await expect(button(rows(page).nth(3), "Disagree")).toHaveAttribute("aria-pressed", "true")
    await expect(page.locator(".answers[data-answered]")).toHaveCount(3)
    await page.keyboard.press("/")
    await expect(page.getByRole("searchbox")).toBeFocused()
    await page.keyboard.type("dad")
    await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
  })
})
