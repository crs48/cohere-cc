import { expect, type Locator, type Route } from "@playwright/test"
import {
  button,
  countOf,
  growOld,
  idsOf,
  installed,
  middle,
  question,
  review,
  row,
  rows,
  somebody,
  tally,
  test,
  translate,
} from "./helpers.ts"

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

test("a first visit in the middle of an update still ends well", async ({ page }) => {
  // The page is from the old version, and the server with its script is gone.
  const old = async (route: Route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace(/\/assets\/index-[\w-]+\.js/g, "/assets/index-old.js")
    await route.fulfill({ response, body })
  }
  await page.route("/", old, { times: 1 })
  await page.goto("/")
  await expect(rows(page).first()).toBeVisible()
})

test("a page that breaks off in the middle of the questions gets them another way", async ({ page }) => {
  const broken = async (route: Route) => {
    const response = await route.fetch()
    const text = await response.text()
    const start = text.indexOf('id="snapshot"')
    expect(start).toBeGreaterThan(0)
    await route.fulfill({ response, body: text.slice(0, start + (text.length - start) / 2) })
  }
  await page.route("/", broken, { times: 1 })
  await page.goto("/")
  await expect(rows(page).first()).toBeVisible()
})

for (const size of [100, 200]) {
  test(`the next question comes to your thumb, with text at ${size}%`, async ({ page }) => {
    if (size > 100) await page.setViewportSize({ width: 390, height: 1000 })
    await page.goto("/t/relationships")
    await page.addStyleTag({ content: `html { font-size: ${size}% }` })
    await rows(page).first().waitFor()
    let thumb = 0
    for (let i = 0; i < 15; i++) {
      await button(rows(page).nth(i), "Agree").click()
      await expect(page.locator("html[data-gliding]")).toHaveCount(0)
      // The first question sits below the page's header. From then on everything lines up, and stays that way.
      const next = await middle(button(rows(page).nth(i + 1), "Agree"))
      if (i === 0) thumb = next
      expect(Math.abs(next - thumb)).toBeLessThan(2)
    }
  })
}

test("a second tap by accident does not answer the question that slides in", async ({ page }) => {
  await page.goto("/t/ai-creativity")
  const agree = button(rows(page).first(), "Agree")
  const box = (await agree.boundingBox())!
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2, { delay: 20 })
  await page.waitForTimeout(400)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(1)
})

test("going somewhere else right after an answer takes you to the top of it", async ({ page }) => {
  await page.goto("/t/business")
  await button(rows(page).nth(3), "Agree").click()
  await page
    .getByRole("link", { name: "Topics", exact: true })
    .first()
    .evaluate((link: HTMLElement) => link.click())
  await expect(page).toHaveURL("/topics")
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test("a second tap by accident does not open the question that slides in", async ({ page }) => {
  await page.goto("/t/ai-creativity")
  await rows(page).first().waitFor()
  // Stop the clock halfway.
  await page.evaluate(() => {
    document.documentElement.dataset.gliding = ""
  })
  for (const link of await rows(page).first().getByRole("link").all()) {
    const { x, y, height } = (await link.boundingBox())!
    await page.mouse.click(x + 10, y + height / 2)
  }
  await expect(page).toHaveURL(/\/t\/ai-creativity$/)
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
  await expect(rows(page)).toHaveCount(countOf("climate-action"))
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
  await expect(rows(page)).toHaveCount(countOf("food-farming"))
  const first = rows(page).first()
  const id = (await first.getByRole("link").last().getAttribute("href"))!.split("/").pop()!
  await button(first, "Disagree").click()
  await expect(first).toContainText("100% Disagree")
  await expect(page.getByText("Offline.")).toBeVisible()
  await page.reload()
  await expect(rows(page)).toHaveCount(countOf("food-farming") - 1)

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
  const count = countOf("space")
  for (let i = 0; i < count; i++) {
    await button(rows(page).nth(i), "Pass").click()
    await expect(page.locator("html[data-gliding]")).toHaveCount(0)
  }
  await expect(page.getByText(`${count} of ${count} answered`)).toBeAttached()
  await expect(page.getByText("That’s all of Space")).toBeInViewport()
  const next = page.getByRole("link", { name: /^Next: / })
  const id = (await next.getAttribute("href"))!.split("/").pop()!
  await next.click()
  await expect(rows(page)).toHaveCount(countOf(id))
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
  await expect(rows(page)).toHaveCount(countOf("ai-governance"))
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
  // It looks everywhere, wherever you start.
  await page.goto("/t/ai-safety")
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await expect(field).toBeFocused()
  await field.fill("climate energy")
  await expect(rows(page).first()).toContainText("Energy")
  await expect(page.getByRole("status").filter({ hasText: /^\d+ questions found$/ })).toBeAttached()
  const mine = `Trains should always have a quiet ${testInfo.project.name} car`
  await field.fill(mine)
  await expect(rows(page)).toHaveCount(0)
  await page.getByRole("link", { name: "Ask it yourself" }).click()

  await expect(page.getByLabel("Your question")).toHaveValue(mine)
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(page.getByText("Pick a topic for it.")).toBeVisible()
  await page.getByLabel("Topic").selectOption({ label: "Getting around" })
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(page.getByText("Waiting for approval")).toBeVisible()
  await review(page.url().split("/q/")[1]!, { action: "publish", body: mine, topicId: "getting-around" })

  const other = await browser.newPage()
  await other.goto(page.url())
  await expect(other.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(other).toHaveTitle(`${mine} · Cohere`)
  await other.close()
})

test("a search is over when you go somewhere else, and there again when you come back", async ({ page }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  const everything = await idsOf(rows(page))
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await field.fill("animals")
  await expect(page.getByRole("status").filter({ hasText: /questions found$/ })).toBeAttached()
  await rows(page).nth(5).scrollIntoViewIfNeeded()
  const found = await idsOf(rows(page))
  expect(found).not.toEqual(everything)
  const place = await page.evaluate(() => scrollY)

  await page.getByRole("link", { name: "Questions", exact: true }).filter({ visible: true }).click()
  await expect(field).toHaveCount(0)
  await expect(page).toHaveURL("/")
  // Among the first dozen, because somebody else may have asked something in the meantime.
  expect(await idsOf(rows(page))).toEqual(expect.arrayContaining(everything.slice(0, 6)))
  await expect(rows(page).first()).toBeInViewport()

  await page.goBack()
  await expect(field).toHaveValue("animals")
  await expect(page).toHaveURL("/?q=animals")
  expect((await idsOf(rows(page))).slice(0, 6)).toEqual(found.slice(0, 6))
  expect(await page.evaluate(() => scrollY)).toBe(place)
})

test("you can open what you find the moment you see it, and come back to your search", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await field.fill("robots")
  const result = rows(page).filter({ hasText: /robot/i }).first().getByRole("heading").getByRole("link")
  await result.evaluate((link: HTMLElement) => link.click())
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/robot/i)
  await page.goBack()
  await expect(field).toHaveValue("robots")
  await expect(rows(page).first()).toContainText(/robot/i)
})

test("a search stays as you typed it, whatever you choose around it and however you leave", async ({ page }) => {
  await page.goto("/you")
  await page.getByRole("link", { name: "Questions", exact: true }).filter({ visible: true }).click()
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  const show = page.getByLabel("Show")
  // Some choose first and type afterwards.
  await show.selectOption("Answered")
  await expect(page).toHaveURL("/?show=answered")
  await page.getByRole("link", { name: "New", exact: true }).click()
  await expect(page).toHaveURL("/?sort=new&show=answered")
  await expect(field).toHaveValue("")
  await show.selectOption("Unanswered")

  // Phones put a space after every word they suggest.
  await field.pressSequentially("free ")
  await page.getByRole("link", { name: "Popular" }).click()
  await field.click()
  await field.pressSequentially("speech")
  await expect(field).toHaveValue("free speech")
  await expect(rows(page).first()).toContainText(/speech/i)

  // What you have chosen holds for the next word as well, even if you have to think about it.
  await field.fill("")
  await expect(page).toHaveURL("/?show=unanswered")
  await field.fill("robots")
  await expect(rows(page).first()).toContainText(/robot/i)
  await expect(show).toHaveValue("unanswered")

  // Back before the address bar has caught up.
  await field.fill("school")
  await page.evaluate(() => history.back())
  await expect(page).toHaveURL("/you")
  await page.goForward()
  await expect(field).toHaveValue("school")
  await expect(page).toHaveURL("/?show=unanswered&q=school")
  await expect(rows(page).first()).toContainText(/school/i)
})

test("a search says when nothing fits exactly, and what the filter hides", async ({ page }) => {
  await page.goto("/?show=all")
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await field.fill("robots astronauts")
  const close = page.getByText("No question has all of these words.")
  await expect(close).toBeVisible()
  await expect(rows(page).first()).toContainText(/robot/i)
  await field.fill("robots")
  await expect(close).toBeHidden()
  await expect(rows(page).first()).toContainText(/robot/i)

  const show = page.getByLabel("Show")
  await show.selectOption("Answered")
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByText("You haven’t answered any questions about “robots”")).toBeVisible()
  await page.getByRole("link", { name: /^See \d+ questions?$/ }).click()
  await expect(rows(page).first()).toContainText(/robot/i)
  await expect(page.getByRole("main"), "the keyboard goes on from the top").toBeFocused()
  await expect(show).toHaveValue("all")
  await expect(page).toHaveURL("/?q=robots")

  // Whoever chose to see all of them still does when the search is over.
  await show.selectOption("All")
  await page.getByRole("button", { name: "Close search" }).click()
  await expect(show).toHaveValue("all")
  await expect(page).toHaveURL("/?show=all")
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

test("a question that is turned down comes back to its writer", async ({ page, context }, testInfo) => {
  const text = `Every ${testInfo.project.name} should come with a spare battery`
  await page.goto("/ask?topic=culture")
  await page.getByLabel("Your question").fill(text)
  await context.setOffline(true)
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  await somebody().ask(text.toUpperCase(), "culture")
  await context.setOffline(false)
  await expect(page.getByLabel("Your question")).toHaveValue(text)
  await expect(page.getByLabel("Topic")).toHaveValue("culture")
  await expect(page.getByRole("status").filter({ hasText: "Somebody has already asked that." })).toBeVisible()
})

test("several that are turned down come back one by one", async ({ page, context }, testInfo) => {
  const { name } = testInfo.project
  const texts = ["tram", "ferry"].map(
    (what) => `The ${name} ${what} should be free for everybody, at any time, all year`,
  )
  await page.goto("/")
  await expect(rows(page).first()).toBeVisible()
  await context.setOffline(true)
  for (const text of texts) {
    await page.getByRole("link", { name: "Ask a question" }).filter({ visible: true }).click()
    await page.getByLabel("Your question").fill(text)
    await page.getByLabel("Topic").selectOption("culture")
    await page.getByRole("button", { name: "Send it in" }).click()
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  }
  await page.getByRole("link", { name: "Questions", exact: true }).filter({ visible: true }).click()
  for (const text of texts) await somebody().ask(text.toUpperCase(), "culture")
  await context.setOffline(false)

  const message = page.getByRole("status").filter({ hasText: "Somebody has already asked that." })
  await expect(message).toContainText(texts[0]!)
  const { x, width } = (await message.locator("div").boundingBox())!
  expect(x).toBeGreaterThanOrEqual(0)
  expect(x + width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.reload()
  await expect(message).toContainText(texts[0]!)
  await message.getByRole("button", { name: "Dismiss" }).click()
  await expect(message).toContainText(texts[1]!)
  await message.getByRole("button", { name: "Edit" }).click()
  await expect(page.getByLabel("Your question")).toHaveValue(texts[1]!)
  await expect(message).toBeHidden()
})

test("whatever people write, the page stays as wide as the screen", async ({ page }, testInfo) => {
  const { name } = testInfo.project
  const long = [
    `${name}: ${"Donaudampfschifffahrt".repeat(6)}`.slice(0, 140),
    `${name}: ${"我们应该每天都吃早饭吗".repeat(12)}`.slice(0, 140),
    `${name}: Z${"\u0337\u0353\u030d\u0361".repeat(3)} ${"a\u0337\u0353\u030d\u0361".repeat(25)}`,
  ]
  const ids = await Promise.all(long.map((text) => somebody().ask(text, "hot-takes")))
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  for (const id of ids) {
    await page.goto(`/q/${id}`)
    await expect(page.getByRole("button", { name: "Share this question" })).toBeVisible()
    expect(await overflow()).toBeLessThanOrEqual(0)
  }
  await page.goto("/t/hot-takes?sort=new")
  for (const id of ids) await expect(question(page, id)).toBeAttached()
  expect(await overflow()).toBeLessThanOrEqual(0)
})

for (const [what, width, size] of [
  ["zoomed in to 200%", 206, 100],
  ["with text at twice the size", 390, 200],
] as const) {
  test(`${what}, everything is still there and within reach`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 })
    const tooWide = () =>
      page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll("header a, .answers, .answer")]
          .filter((element) => element.scrollWidth > element.clientWidth + 1)
          .map((element) => element.outerHTML.slice(0, 80)),
      )
    for (const path of ["/t/democracy", "/q/justice-1", "/topics", "/you", "/ask", "/"]) {
      await page.goto(path)
      await page.addStyleTag({ content: `html { font-size: ${size}% }` })
      const last = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ })
      await expect(last).toBeInViewport({ ratio: 0.9 })
      // Buttons take a moment to grow along with their text.
      await expect.poll(tooWide, path).toEqual([])
    }
    await button(rows(page).first(), "Disagree").click()
    await expect(rows(page).first()).toContainText("%")
    await expect.poll(tooWide).toEqual([])
  })
}

test("new questions are announced, not pushed in under your finger", async ({ page, browser }, testInfo) => {
  await page.goto("/t/housing")
  const before = await idsOf(rows(page))
  const other = await browser.newPage()
  await other.goto("/ask?topic=housing")
  const text = `Every ${testInfo.project.name} street needs a bench or two`
  await other.getByLabel("Your question").fill(text)
  await other.getByRole("button", { name: "Send it in" }).click()
  await expect(other.getByText("Waiting for approval")).toBeVisible()
  await review(other.url().split("/q/")[1]!, { action: "publish", body: text, topicId: "housing" })
  const announcement = page.getByRole("button", { name: /new questions?$/ })
  await expect(announcement).toBeVisible()
  expect(await idsOf(rows(page))).toEqual(before)
  await announcement.click()
  await expect(rows(page).first()).toContainText(text)
  await other.close()
})

test("how you compare, and deleting it all", async ({ page, context }) => {
  const people = Array.from({ length: 6 }, somebody)
  const topic = "free-speech"
  await page.goto(`/t/${topic}`)
  const ids = await idsOf(rows(page))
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
  await context.setOffline(true)
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page.getByRole("alertdialog").getByRole("alert")).toHaveText(/^That didn’t work/)
  await context.setOffline(false)
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page).toHaveURL("/")
  await you.click()
  await expect(page.getByRole("link", { name: "Start answering" })).toBeVisible()
  expect(await tally(ids[0]!)).toEqual([6, 0, 0])

  await page.goBack()
  await page.goBack()
  await expect(page.getByRole("link", { name: "Start answering" })).toBeVisible()
})

test("a page that opens before the questions are there fills in all the same", async ({ page }) => {
  await page.goto("/t/getting-around?show=all")
  const id = (await idsOf(rows(page)))[0]!
  await Promise.all(Array.from({ length: 6 }, () => somebody().answer([id, 1])))
  await button(question(page, id), "Disagree").click()
  await expect.poll(() => tally(id)).toEqual([6, 0, 1])
  await installed(page)

  // The browser still has the app, but nothing to put in it.
  await page.addInitScript(() => void indexedDB.deleteDatabase("cohere"))
  await page.goto("/ask?topic=culture")
  await expect(page.getByLabel("Topic")).toHaveValue("culture")
  await page.goto("/you")
  await expect(page.getByRole("heading", { name: "Where you stand apart" })).toBeVisible()
  await expect(question(page, id)).toBeVisible()
})

test("if everything is deleted and only the reply gets lost, every tab finds out", async ({ page, context }) => {
  await page.goto("/t/privacy?show=all")
  const id = (await idsOf(rows(page)))[0]!
  const other = await context.newPage()
  await other.goto("/t/privacy?show=all")
  const before = await tally(id)
  await button(question(page, id), "Agree").click()
  const elsewhere = button(question(other, id), "Agree")
  await expect(elsewhere).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => tally(id)).toEqual([before[0]! + 1, before[1], before[2]])

  await page.evaluate(() => {
    const { fetch } = window
    window.fetch = async (path, init) => {
      const response = await fetch(path, init)
      if (init?.method === "DELETE") throw new TypeError("The connection was lost")
      return response
    }
  })
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ }).click()
  await page.getByRole("button", { name: "Delete all my answers" }).click()
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page.getByRole("link", { name: "Start answering" })).toBeVisible()
  await expect(elsewhere).toHaveAttribute("aria-pressed", "false")
  expect(await tally(id)).toEqual(before)

  await elsewhere.click()
  await expect.poll(() => tally(id)).toEqual([before[0]! + 1, before[1], before[2]])
})

test("two tabs keep up with each other", async ({ page, context }) => {
  await page.goto("/t/voting?show=all")
  const other = await context.newPage()
  await other.goto("/t/voting?show=all")
  const text = (await rows(page).first().getByRole("heading").textContent())!
  await button(row(page, text), "Agree").click()
  await expect(button(row(other, text), "Agree")).toHaveAttribute("aria-pressed", "true")
})

test("an old phone can do it all as well", async ({ page }) => {
  await growOld(page)
  await page.goto("/t/travel")
  const id = (await idsOf(rows(page)))[0]!
  await button(question(page, id), "Agree").click()
  await expect.poll(() => tally(id)).toEqual([1, 0, 0])
  await page.getByRole("link", { name: "New", exact: true }).click()
  await expect(page).toHaveURL("/t/travel?sort=new")
  await page.getByLabel("Show").selectOption({ label: "Answered" })
  await expect(page).toHaveURL("/t/travel?sort=new&show=answered")
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("searchbox").fill("xylophones")
  await page.getByRole("link", { name: "Ask it yourself" }).click()
  await expect(page.getByLabel("Your question")).toHaveValue("xylophones")
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ }).click()
  const readable = (element: Locator) =>
    element.evaluate((it) => getComputedStyle(it).color !== getComputedStyle(it).backgroundColor)
  const [first, second] = ["Delete all my answers", "Delete"].map((name) =>
    page.getByRole("button", { name, exact: true }),
  ) as [Locator, Locator]
  expect(await readable(first)).toBe(true)
  await first.click()
  expect(await readable(second)).toBe(true)
  await second.click()
  await expect.poll(() => tally(id)).toEqual([0, 0, 0])
})

test("in a page that the browser translates, everything still works and stays up to date", async ({ page }) => {
  await translate(page)
  await page.goto("/t/manners")
  const [id] = (await idsOf(rows(page))) as [string]
  const first = question(page, id)
  await button(first, "Agree").click()
  await expect(button(first, "Agree")).toHaveText("100% Agree")
  await button(first, "Disagree").click()
  await expect(button(first, "Disagree")).toHaveText("100% Disagree")
  await somebody().answer([id, 1])
  await expect(button(first, "Agree")).toHaveText("50% Agree")

  const you = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ })
  await expect(you).toHaveText("You · 1")
  await button(rows(page).nth(1), "Pass").click()
  await expect(you).toHaveText("You · 2")
  await expect(page.getByText("2 of 8 answered")).toBeVisible()

  await page.goto(`/q/${id}`)
  await expect(page.getByRole("row", { name: /^agree/ })).toHaveText("agree150%")
  await somebody().answer([id, 1], [id, 1])
  await expect(page.getByRole("row", { name: /^agree/ })).toHaveText("agree267%")
})

test.describe("when something else has changed the page", () => {
  test.use({ expected: /NotFoundError|not a child of this node|object can not be found/ })

  test("it is drawn afresh, and nothing is lost", async ({ page }) => {
    await page.goto("/t/neighbors")
    const [id] = (await idsOf(rows(page))) as [string]
    const first = question(page, id)
    await button(first, "Disagree").evaluate((element) => element.remove())
    await button(first, "Agree").click()
    await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(button(first, "Disagree")).toBeVisible()
  })

  test("you are still where you were, in the search you were in", async ({ page }) => {
    await page.goto("/")
    await page.getByRole("button", { name: "Search" }).click()
    await page.getByRole("searchbox").fill("school")
    await expect(rows(page).first()).toContainText(/school/i)
    await rows(page).nth(8).scrollIntoViewIfNeeded()
    const [id] = (await idsOf(rows(page).nth(8))) as [string]
    const here = question(page, id)
    const before = await middle(here)
    await button(here, "Disagree").evaluate((element) => element.remove())
    await button(here, "Agree").click()
    await expect(button(here, "Disagree")).toBeVisible()
    await expect(button(here, "Agree")).toHaveAttribute("aria-pressed", "true")
    expect(Math.abs((await middle(here)) - before)).toBeLessThan(2)
    await expect(page.getByRole("searchbox")).toHaveValue("school")
  })

  test("what you type still goes into the search, not to the questions", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.getByRole("button", { name: "Search" }).click()
    // They would make way for the results with the first letter, but they are gone already.
    await page.getByRole("navigation", { name: "Topics" }).evaluate((topics) => topics.parentElement!.remove())
    await page.keyboard.type("sad songs", { delay: 30 })
    await expect(page.getByRole("searchbox")).toHaveValue("sad songs")
    await page.goto("/?show=answered")
    await expect(page.getByText("Nothing here yet")).toBeVisible()
  })
})

test("whoever finds something wrong with a question can write to the owner", async ({ page, context }) => {
  await page.goto("/q/schools-1")
  const link = page.getByRole("link", { name: "owner@example.com" })
  await expect(link).toHaveAttribute("href", /^mailto:owner@example\.com\?.*%2Fq%2Fschools-1/)
  // The next time, it is there before the server has said anything.
  await installed(page)
  await context.setOffline(true)
  await page.reload()
  await expect(link).toBeVisible()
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
    // The mouse and the keys can take turns, even while the page is still moving.
    await button(rows(page).nth(2), "Agree").evaluate((agree: HTMLElement) => agree.click())
    await expect(page.locator("html[data-gliding]")).toHaveCount(0)
    const toolbar = (await page.locator("[data-toolbar]").boundingBox())!
    const next = (await rows(page).nth(4).boundingBox())!
    expect(next.y, "none of the next question is hidden").toBeGreaterThan(toolbar.y + toolbar.height - 1)
    await page.keyboard.press("d")
    for (const [i, answer] of (["Agree", "Pass", "Agree", "Disagree", "Disagree"] as const).entries()) {
      await expect(button(rows(page).nth(i), answer)).toHaveAttribute("aria-pressed", "true")
    }
    await expect(page.locator(".answers[data-answered]")).toHaveCount(5)
    await page.keyboard.press("/")
    await expect(page.getByRole("searchbox")).toBeFocused()
    await page.keyboard.type("dad")
    await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(page.getByRole("button", { name: "Search" })).toBeFocused()
  })

  test("the keys go through the list in order when nothing glides", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await page.goto("/t/migration")
    await rows(page).first().waitFor()
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(i % 2 ? "d" : "a")
      await expect(button(rows(page).nth(i), i % 2 ? "Disagree" : "Agree")).toHaveAttribute("aria-pressed", "true")
      if (i < 7) await expect(rows(page).nth(i + 1)).toBeInViewport({ ratio: 0.99 })
    }
    await expect(page.locator("[aria-pressed=true]")).toHaveCount(8)
  })
})
