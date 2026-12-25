import { expect, type Locator, type Route } from "@playwright/test"
import {
  button,
  choose,
  countOf,
  enter,
  expectShown,
  growOld,
  idsOf,
  installed,
  middle,
  nameOfCopy,
  press,
  pull,
  question,
  reach,
  review,
  row,
  rows,
  saved,
  show,
  somebody,
  still,
  tally,
  test,
  translate,
  twice,
} from "./helpers.ts"

// Each test keeps to a topic of its own, because several of them share a server.

test("answering shows how everybody else answered, right where you tapped", async ({ page }) => {
  for (const choice of [1, 1, 0] as const) await somebody().answer(["ai-safety-1", choice])
  await page.goto("/t/ai-safety")
  const first = question(page, "ai-safety-1")
  await expect(first).toContainText("3 answers")
  await expect(first).not.toContainText("%")

  await press(button(first, "Disagree"))
  await expect(button(first, "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect(first).toContainText("4 answers")
  // From left to right in the order of the keys: A, S, D.
  await expect(first.locator(".answer")).toHaveText(["50% Agree", "25% Pass", "25% Disagree"])
})

test("only the question you are on shows its answers, and a tap on another one takes you there", async ({
  page,
  isMobile,
}) => {
  await page.goto("/t/parenting")
  const [first, second, third] = [0, 1, 2].map((n) => rows(page).nth(n)) as [Locator, Locator, Locator]
  const shows = (row: Locator, answers: "0" | "1") => expect(row.getByRole("group")).toHaveCSS("opacity", answers)
  await shows(first, "1")
  await shows(second, "0")

  await reach(third)
  await shows(third, "1")
  await shows(first, "0")
  await expect(page).toHaveURL("/t/parenting")
  await press(button(third, "Agree"))
  // Then it goes on with the one after it, not with the ones above.
  await shows(rows(page).nth(3), "1")
  await expect(page.locator(".answers[data-answered]")).toHaveCount(1)

  // On the question that you are on already, the same tap opens its page.
  await still(page)
  const link = rows(page).nth(3).getByRole("heading").getByRole("link")
  const text = (await link.textContent())!
  await press(link)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  if (!isMobile) await expect(page).toHaveTitle(`${text} · Cohere`)
})

test("a question can be pulled aside: to the right to agree, to the left to disagree", async ({ page, isMobile }) => {
  test.skip(!isMobile, "it takes a finger")
  await page.goto("/t/friendship")
  const [first, second] = [rows(page).nth(0), rows(page).nth(1)]
  // Not far enough, and not fast either.
  await pull(first, 50, { hold: 150 })
  await still(page)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
  await pull(first, 140)
  await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
  await still(page)
  await pull(second, -140)
  await expect(button(second, "Disagree")).toHaveAttribute("aria-pressed", "true")
  await still(page)
  // It is also a way to change your mind, and then the list stays where it is.
  await pull(second, 140)
  await expect(button(second, "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(page.locator(".answers[data-answered]")).toHaveCount(2)
  // Nothing of it is left on the page, and none of it was a tap.
  await expect(page.locator(".beside, [data-pulled]")).toHaveCount(0)
  await expect(page).toHaveURL("/t/friendship")
})

test.describe("on the very first visit", () => {
  test.use({ newcomer: true })

  test("the first question shows that it can be pulled aside, but only once", async ({ page, isMobile }) => {
    await page.goto("/t/friendship")
    const hint = (side: string) => page.locator(`.question-row:first-child .beside[data-side=${side}]`)
    if (!isMobile) {
      await page.waitForTimeout(2_500)
      await expect(page.locator(".beside")).toHaveCount(0)
      return
    }
    await expect(hint("agree")).toBeAttached()
    await expect(hint("disagree")).toBeAttached()
    await expect(page.locator(".beside, [data-pulled]")).toHaveCount(0)
    await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
    await page.reload()
    await rows(page).first().waitFor()
    await page.waitForTimeout(2_500)
    await expect(page.locator(".beside")).toHaveCount(0)
  })

  for (const target of ["a button", "the word beside it"]) {
    test(`while it shows that, a tap on ${target} never gives an answer nobody saw there`, async ({
      page,
      isMobile,
    }) => {
      test.skip(!isMobile, "only a finger can pull it")
      await page.goto("/t/compete-cooperate")
      const first = rows(page).first()
      const pass = button(first, "Pass")
      const middle = page.viewportSize()!.width / 2
      // It leans over so far that this button is where another one has its place.
      const aside = async () => {
        const { x, width } = (await pass.boundingBox())!
        return Math.abs(x + width / 2 - middle)
      }
      await expect.poll(aside, { intervals: [16], timeout: 10_000 }).toBeGreaterThan(70)
      const seen = target === "a button" ? pass : first.locator(".beside:visible").first()
      const { x, y, width, height } = (await seen.boundingBox())!
      await page.touchscreen.tap(Math.min(middle * 2 - 8, Math.max(8, x + width / 2)), y + height / 2)
      await page.waitForTimeout(700)
      await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "false")
      await expect(button(first, "Disagree")).toHaveAttribute("aria-pressed", "false")
      await expect(page).toHaveURL("/t/compete-cooperate")
    })
  }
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
    test.slow()
    if (size > 100) await page.setViewportSize({ width: 390, height: 1000 })
    await page.goto("/t/relationships")
    await page.addStyleTag({ content: `html { font-size: ${size}% }` })
    await rows(page).first().waitFor()
    const places: number[] = []
    for (let i = 0; i < 15; i++) {
      await press(button(rows(page).nth(i), "Agree"))
      await still(page)
      places.push(await middle(button(rows(page).nth(i + 1), "Agree")))
    }
    // The first ones are high up on the page, and you go down with them. From then on your thumb can stay where it is.
    const thumb = places.at(-1)!
    const start = places.findIndex((place) => Math.abs(place - thumb) < 2)
    expect(start).toBeLessThan(5)
    for (const place of places.slice(start)) expect(Math.abs(place - thumb)).toBeLessThan(2)
  })
}

test("a second tap by accident does not answer the question that slides in", async ({ page }) => {
  await page.goto("/t/ai-creativity")
  const box = (await button(rows(page).first(), "Agree").boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await twice(page, x, y, { pause: 80, within: 240 })
  await page.waitForTimeout(400)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(1)
})

test("going somewhere else right after an answer takes you to the top of it", async ({ page }) => {
  await page.goto("/t/business")
  await choose(rows(page).nth(3), "Agree")
  await page
    .getByRole("link", { name: "Topics", exact: true })
    .first()
    .evaluate((link: HTMLElement) => link.click())
  await expect(page).toHaveURL("/topics")
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test("a second tap out of habit does nothing on the page that has come up", async ({ page, isMobile }) => {
  await page.goto("/t/ai-creativity")
  const tapTwice = async (target: Locator) => {
    const box = (await target.boundingBox())!
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await twice(page, x, y, { pause: 150, within: 550 })
    await page.waitForTimeout(150)
  }
  await tapTwice(rows(page).first().getByRole("heading").getByRole("link"))
  await expect(page).toHaveURL(/\/q\//)
  await expect(page.getByRole("article")).not.toHaveAttribute("data-answered")
  if (!isMobile) return
  // Where the way back was, there is one to the very beginning now.
  await page.waitForTimeout(700)
  await tapTwice(page.getByRole("button", { name: "Back" }))
  await expect(page).toHaveURL(/\/t\/ai-creativity$/)
  await expect(page.locator(".answers[data-answered]")).toHaveCount(0)
})

test("you can change your mind", async ({ page }) => {
  await page.goto("/t/ai-companions")
  const first = rows(page).first()
  const id = (await first.getByRole("link").last().getAttribute("href"))!.split("/").pop()!
  await press(button(first, "Agree"))
  await expect.poll(() => tally(id)).toEqual([1, 0, 0])
  await expect(first).toContainText("You’re the first")
  await press(button(first, "Pass"))
  await expect(first.locator(".answer")).toHaveText(["0% Agree", "100% Pass", "0% Disagree"])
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
  await show(page, "Answered")
  await expect(rows(page)).toHaveCount(1)
  await expect(row(page, text)).toContainText("100% Agree")
  await show(page, "All")
  await expect(rows(page)).toHaveCount(countOf("climate-action"))
})

test("other people's answers arrive while you watch", async ({ page }) => {
  await page.goto("/q/energy-1")
  const here = page.getByRole("article")
  await button(here, "Agree").click()
  await expect(here.locator(".answer")).toHaveText([
    "100% Agree 1 answer",
    "0% Pass 0 answers",
    "0% Disagree 0 answers",
  ])
  await somebody().answer(["energy-1", -1])
  await expect(button(here, "Agree")).toHaveText("50% Agree 1 answer")
  await expect(button(here, "Disagree")).toHaveText("50% Disagree 1 answer")
  await expect(here).toContainText("2 answers")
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
  await expect(page.getByText(`${count} of ${count} answered`)).toHaveCount(2)
  await expect(page.getByText("You’ve finished Space")).toBeInViewport()
  // One that is taken back is no longer there to be counted.
  await page.keyboard.press("Backspace")
  await expect(page.getByText("That’s all of Space")).toBeVisible()
  await expect(page.getByText(`${count - 1} of ${count} answered`)).toHaveCount(2)
  await page.keyboard.press("s")
  await expect(page.getByText("You’ve finished Space")).toBeInViewport()
  await still(page)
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
  // Nobody has read this page any sooner. Another tap at the same place would only be the second half of the first one.
  await page.waitForTimeout(650)
  await page.getByRole("navigation", { name: "Topics" }).getByRole("link", { name: "AI governance" }).click()
  await expect(page).toHaveURL("/t/ai-governance")
  await expect(page).toHaveTitle("AI governance · Cohere")
  await expect(rows(page)).toHaveCount(countOf("ai-governance"))
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" }).filter({ visible: true })
  await crumbs.getByRole("link", { name: "Artificial intelligence" }).click()
  await expect(page).toHaveURL("/t/ai")
  // Where there is room for it, all topics are beside the list anyway.
  const all = crumbs.getByRole("link", { name: "All topics" })
  const questions = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Questions" })
  await ((await all.isVisible()) ? all : questions).click()
  await expect(page).toHaveURL("/")
})

test("going back takes you to where you were", async ({ page }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  await rows(page).nth(11).scrollIntoViewIfNeeded()
  await expect(rows(page).nth(20)).toBeAttached()
  await rows(page).nth(20).scrollIntoViewIfNeeded()
  await still(page)
  await reach(rows(page).nth(20))
  const target = rows(page).nth(20).getByRole("heading").getByRole("link")
  const text = (await target.textContent())!
  const y = await middle(target)
  await press(target)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.goBack()
  await expect(row(page, text)).toBeVisible()
  // The words fly back to where they came from.
  const again = row(page, text).getByRole("heading").getByRole("link")
  await expect.poll(async () => Math.abs((await middle(again)) - y)).toBeLessThan(1)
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
  await page.getByLabel("Topic", { exact: true }).selectOption({ label: "Getting around" })
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(page.getByText("In review")).toBeVisible()
  await review(page.url().split("/q/")[1]!, { action: "publish", body: mine, topicId: "getting-around" })

  const other = await browser.newPage()
  await other.goto(page.url())
  await expect(other.getByRole("heading", { level: 1 })).toHaveText(mine)
  await expect(other).toHaveTitle(`${mine} · Cohere`)
  await other.close()
})

test("a search is over when you go somewhere else, and there again when you come back", async ({ page, isMobile }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  const everything = await idsOf(rows(page))
  await page.getByRole("button", { name: "Search" }).click()
  const field = page.getByRole("searchbox")
  await field.fill("animals")
  await expect(page.getByRole("status").filter({ hasText: /questions found$/ })).toBeAttached()
  await rows(page).nth(5).scrollIntoViewIfNeeded()
  await still(page)
  const found = await idsOf(rows(page))
  expect(found).not.toEqual(everything)
  const place = await page.evaluate(() => scrollY)

  await page.getByRole("link", { name: "Questions", exact: true }).filter({ visible: true }).click()
  await expect(field).toHaveCount(0)
  await expect(page).toHaveURL("/")
  // Among the first dozen, because somebody else may have asked something in the meantime.
  expect(await idsOf(rows(page))).toEqual(expect.arrayContaining(everything.slice(0, 6)))
  await expect(rows(page).first()).toBeInViewport()
  const scrolled = expect.poll(() => page.evaluate(() => scrollY))
  // The page goes all the way up, whatever the browser would rather hold on to.
  if (isMobile) await scrolled.toBe(0)

  await page.goBack()
  await expect(field).toHaveValue("animals")
  await expect(page).toHaveURL("/?q=animals")
  expect((await idsOf(rows(page))).slice(0, 6)).toEqual(found.slice(0, 6))
  await scrolled.toBe(place)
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
  // Some choose first and type afterwards.
  await show(page, "Answered")
  await expect(page).toHaveURL("/?show=answered")
  await page.getByRole("link", { name: "New", exact: true }).click()
  await expect(page).toHaveURL("/?sort=new&show=answered")
  await expect(field).toHaveValue("")
  await show(page, "Unanswered")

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
  await expectShown(page, "Unanswered")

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

  await show(page, "Answered")
  await expect(rows(page)).toHaveCount(0)
  await expect(page.getByText("You haven’t answered any questions about “robots”")).toBeVisible()
  await page.getByRole("link", { name: /^See \d+ questions?$/ }).click()
  await expect(rows(page).first()).toContainText(/robot/i)
  await expect(page.getByRole("main"), "the keyboard goes on from the top").toBeFocused()
  await expectShown(page, "All")
  await expect(page).toHaveURL("/?q=robots")

  // Whoever chose to see all of them still does when the search is over.
  await show(page, "All")
  await page.getByRole("button", { name: "Close search" }).click()
  await expectShown(page, "All")
  await expect(page).toHaveURL("/?show=all")
})

test("a half-written question survives a look at another one", async ({ page }) => {
  await page.goto("/ask")
  await page.getByLabel("Your question").fill("Every powerful AI should have an off switch, always")
  await page.getByLabel("Topic", { exact: true }).selectOption({ label: "AI safety" })
  // Like everywhere else, it can be answered right there. Its page is one more tap away.
  const similar = question(page, "ai-safety-1")
  await reach(similar)
  await press(similar.getByRole("heading").getByRole("link"))
  await expect(page).toHaveURL(/\/q\/ai-safety-1$/)
  await page.goBack()
  await expect(page.getByLabel("Your question")).toHaveValue("Every powerful AI should have an off switch, always")
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue("ai-safety")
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
  const same = question(page, "ai-governance-2")
  await expect(same).toContainText("Strict AI rules hold a country back.")
  await choose(same, "Agree")
  await expect(button(same, "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect.poll(async () => (await tally("ai-governance-2"))[0]).toBeGreaterThan(0)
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
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue("culture")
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
    await page.getByLabel("Topic", { exact: true }).selectOption("culture")
    await page.getByRole("button", { name: "Send it in" }).click()
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  }
  await page.getByRole("link", { name: "Questions", exact: true }).filter({ visible: true }).click()
  for (const text of texts) await somebody().ask(text.toUpperCase(), "culture")
  await context.setOffline(false)

  const message = page.getByRole("status").filter({ hasText: "Somebody has already asked that." })
  await expect(message).toContainText(texts[0]!)
  const { x, width } = (await message.locator("div").filter({ hasText: texts[0]! }).boundingBox())!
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
      page.evaluate(() => {
        const say = (element: Element) => element.outerHTML.slice(0, 80)
        const wide = [document.documentElement, ...document.querySelectorAll("header a")].filter(
          (element) => element.scrollWidth > element.clientWidth + 1,
        )
        // A button also takes what comes down a little beside it, so what counts is what can be seen.
        const out = [...document.querySelectorAll(".answer > *")].filter((part) => {
          const [inner, outer] = [part.getBoundingClientRect(), part.parentElement!.getBoundingClientRect()]
          return inner.width > 0 && (inner.left < outer.left - 1 || inner.right > outer.right + 1)
        })
        const off = [...document.querySelectorAll(".answer, .sign")].filter((button) => {
          const { left, right } = button.getBoundingClientRect()
          return left < 0 || right > innerWidth
        })
        return [...wide, ...out, ...off].map(say)
      })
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

test("only the part of the site that you are in is marked", async ({ page }) => {
  const marked = page.getByRole("navigation", { name: "Main" }).locator("[aria-current]")
  await page.goto("/topics")
  await expect(marked).toHaveText("Topics")
  // The page for asking is none of these parts.
  await page.goto("/ask")
  await expect(page.getByLabel("Your question")).toBeVisible()
  await expect(marked).toHaveCount(0)
})

test("new questions are announced, not pushed in under your finger", async ({ page, browser, isMobile }, testInfo) => {
  await page.goto("/t/housing")
  const before = await idsOf(rows(page))
  const other = await browser.newPage()
  await enter(other.context())
  await other.goto("/ask?topic=housing")
  const text = `Every ${testInfo.project.name} street needs a bench or two`
  await other.getByLabel("Your question").fill(text)
  await other.getByRole("button", { name: "Send it in" }).click()
  await expect(other.getByText("In review")).toBeVisible()
  await review(other.url().split("/q/")[1]!, { action: "publish", body: text, topicId: "housing" })
  // Where there is no room for a button beside the others, it is a dot on "New".
  const announcement = isMobile
    ? page.getByRole("navigation", { name: "Sort" }).getByRole("link", { name: /^New ?, \d+ new questions?$/ })
    : page.getByRole("button", { name: /new questions?$/ })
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
    await choose(question(page, id), id === ids[0] ? "Disagree" : "Agree")
    await still(page)
  }
  const you = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ })
  await you.click()
  await expect(page.getByText("75%", { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Where you stand apart" })).toBeVisible()
  await expect(rows(page)).toHaveCount(1)

  await page.getByRole("button", { name: "Delete everything" }).click()
  await context.setOffline(true)
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page.getByRole("alertdialog").getByRole("alert")).toHaveText(/^That didn’t work/)
  await context.setOffline(false)
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page).toHaveURL("/")
  await you.click()
  // There is nothing left of them here, not even who they are.
  await expect(page.getByText("See where you stand", { exact: true })).toBeVisible()
  expect(await tally(ids[0]!)).toEqual([6, 0, 0])

  await page.goBack()
  await page.goBack()
  await expect(page.getByText("See where you stand", { exact: true })).toBeVisible()
})

test("a page that opens before the questions are there fills in all the same", async ({ page }) => {
  await page.goto("/t/getting-around?show=all")
  const id = (await idsOf(rows(page)))[0]!
  await Promise.all(Array.from({ length: 6 }, () => somebody().answer([id, 1])))
  await button(question(page, id), "Disagree").click()
  await expect.poll(() => tally(id)).toEqual([6, 0, 1])
  await installed(page)

  // The browser still has the app, but nothing to put in it.
  await page.addInitScript((copy) => void indexedDB.deleteDatabase(copy), await nameOfCopy(page))
  await page.goto("/ask?topic=culture")
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue("culture")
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
  await page.getByRole("button", { name: "Delete everything" }).click()
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(page.getByText("See where you stand", { exact: true })).toBeVisible()
  await expect(elsewhere).toHaveAttribute("aria-pressed", "false")
  expect(await tally(id)).toEqual(before)

  // Nobody is signed in now, so both of them can only look until somebody is.
  await enter(context)
  await other.reload()
  await choose(question(other, id), "Agree")
  await expect.poll(() => tally(id)).toEqual([before[0]! + 1, before[1], before[2]])
})

test("whoever wants to can have the list stay where it is", async ({ page }) => {
  await page.goto("/you")
  await page.getByRole("switch", { name: "Move on after each answer" }).click()
  await page.goto("/t/mental-health")
  await rows(page).first().waitFor()
  // As many as fit on a phone, above the tabs.
  for (let i = 0; i < 2; i++) {
    const { y } = (await rows(page).nth(i).boundingBox())!
    await choose(rows(page).nth(i), "Agree")
    await still(page)
    expect(Math.abs((await rows(page).nth(i).boundingBox())!.y - y)).toBeLessThan(2)
    // You see what came of it, and the next one waits until you go there.
    await expect(rows(page).nth(i)).toHaveAttribute("data-answered")
    await expect(rows(page).nth(i + 1)).not.toHaveAttribute("data-current")
  }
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
  await show(page, "Answered")
  await expect(page).toHaveURL("/t/travel?sort=new&show=answered")
  await expect(rows(page)).toHaveCount(1)
  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("searchbox").fill("xylophones")
  await page.getByRole("link", { name: "Ask it yourself" }).click()
  await expect(page.getByLabel("Your question")).toHaveValue("xylophones")
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^You/ }).click()
  const readable = (element: Locator) =>
    element.evaluate((it) => getComputedStyle(it).color !== getComputedStyle(it).backgroundColor)
  const [first, second] = ["Delete everything", "Delete"].map((name) =>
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
  await expect(you).toHaveAccessibleName("You · 1")
  await choose(rows(page).nth(1), "Pass")
  await expect(you).toHaveAccessibleName("You · 2")
  await expect(page.getByText("2 of 8 answered").filter({ visible: true })).toBeVisible()

  await page.goto(`/q/${id}`)
  const here = page.getByRole("article")
  await expect(button(here, "Agree")).toHaveText("50% Agree 1 answer")
  await somebody().answer([id, 1])
  await expect(button(here, "Agree")).toHaveText("67% Agree 2 answers")
  await expect(here).toContainText("3 answers")
})

test.describe("when something else has changed the page", () => {
  test.use({ expected: /NotFoundError|not a child of this node|object can not be found/ })

  test("it is drawn afresh, and nothing is lost", async ({ page }) => {
    await page.goto("/t/neighbors")
    const [id] = (await idsOf(rows(page))) as [string]
    const first = question(page, id)
    await button(first, "Disagree")
      .getByText("Disagree")
      .evaluate((word) => word.remove())
    await press(button(first, "Agree"))
    await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(button(first, "Disagree")).toBeVisible()
  })

  test("you are still where you were, in the search you were in", async ({ page }) => {
    await page.goto("/")
    await page.getByRole("button", { name: "Search" }).click()
    await page.getByRole("searchbox").fill("school")
    await expect(rows(page).first()).toContainText(/school/i)
    await rows(page).nth(8).scrollIntoViewIfNeeded()
    await still(page)
    const [id] = (await idsOf(rows(page).nth(8))) as [string]
    const here = question(page, id)
    await reach(here)
    const before = (await here.boundingBox())!.y
    await button(here, "Disagree")
      .getByText("Disagree")
      .evaluate((word) => word.remove())
    await press(button(here, "Agree"))
    await expect(button(here, "Disagree")).toBeVisible()
    await expect(button(here, "Agree")).toHaveAttribute("aria-pressed", "true")
    expect(Math.abs((await here.boundingBox())!.y - before)).toBeLessThan(2)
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
    const toolbar = (await page.locator("#toolbar").boundingBox())!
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
    // The keys go on where they were before.
    await expect(rows(page).nth(5)).toHaveAttribute("data-current")
    await expect(rows(page).nth(5).getByRole("heading").getByRole("link")).toBeFocused()
  })

  test("Enter goes to the first hit, even if that is not there yet", async ({ page }) => {
    await page.goto("/t/faith")
    await rows(page).first().waitFor()
    await page.keyboard.press("/")
    const field = page.getByRole("searchbox")
    await expect(field).toBeFocused()
    // Both in the same moment. Nobody types that fast, but some computers are that slow.
    await field.evaluate((field) => {
      document.execCommand("insertText", false, "school")
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    })
    const first = rows(page).first()
    await expect(first).toContainText(/school/i)
    await expect(first).toHaveAttribute("data-current")
    await expect(first.getByRole("heading").getByRole("link")).toBeFocused()
    await expect(field).toHaveValue("school")
    await page.keyboard.press("a")
    await expect(first).toHaveAttribute("data-answered")
  })

  test("Z goes back to your last answer, and there you can change it", async ({ page }) => {
    await page.goto("/t/faith")
    await rows(page).first().waitFor()
    await page.keyboard.press("a")
    await page.keyboard.press("d")
    await expect(rows(page).nth(2)).toHaveAttribute("data-current")
    await page.keyboard.press("z")
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await page.keyboard.press("s")
    await expect(button(rows(page).nth(1), "Pass")).toHaveAttribute("aria-pressed", "true")
    // You stay on it: somebody who changes an answer wants to see what came of it.
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await expect(page.locator(".answers[data-answered]")).toHaveCount(2)
  })

  test("Backspace takes back your last answer, and you are on that question to answer it again", async ({ page }) => {
    await page.goto("/t/right-wrong?show=all")
    const [first, second, third, fourth] = [0, 1, 2, 3].map((n) => rows(page).nth(n)) as [
      Locator,
      Locator,
      Locator,
      Locator,
    ]
    const ids = await idsOf(rows(page))
    const isOpen = async (row: Locator) => {
      await expect(row).toHaveAttribute("data-current")
      await expect(row).not.toHaveAttribute("data-answered")
      await expect(row.getByRole("heading").getByRole("link")).toBeFocused()
      // What came of it is on its way out for a moment.
      await still(page)
      for (const name of ["Agree", "Pass", "Disagree"] as const) await expect(button(row, name)).toBeInViewport()
    }
    await page.keyboard.press("a")
    await page.keyboard.press("d")
    await expect(third).toHaveAttribute("data-current")
    await page.keyboard.press("Backspace")
    await isOpen(second)
    await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
    // Another answer is like a first one: the list goes on.
    await page.keyboard.press("s")
    await expect(button(second, "Pass")).toHaveAttribute("aria-pressed", "true")
    await expect(third).toHaveAttribute("data-current")

    // As quickly as anybody can type, and nothing gets lost or stuck.
    for (const key of ["d", "Backspace", "s", "Backspace", "a"]) await page.keyboard.press(key)
    await still(page)
    await expect(button(third, "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(fourth).toHaveAttribute("data-current")
    // Whoever holds it down still takes back only one.
    for (let i = 0; i < 4; i++) await page.keyboard.down("Backspace")
    await page.keyboard.up("Backspace")
    await isOpen(third)
    await still(page)
    await expect(page.locator(".answers[data-answered]")).toHaveCount(2)

    // It does not matter how they have answered.
    await button(third, "Disagree").click()
    await expect(third).toHaveAttribute("data-answered")
    await still(page)
    await page.keyboard.press("Backspace")
    await isOpen(third)

    // Where you type, it is about what you have typed.
    await page.keyboard.press("/")
    await expect(page.getByRole("searchbox")).toBeFocused()
    await page.keyboard.type("lies")
    await page.keyboard.press("Backspace")
    await expect(page.getByRole("searchbox")).toHaveValue("lie")
    await page.keyboard.press("Escape")
    await expect(page.getByRole("searchbox")).toHaveCount(0)
    const said = async () => (await saved(page)).filter((vote) => vote[1] !== null).map((vote) => vote.slice(0, 2))
    const both = [
      [ids[0], 1],
      [ids[1], 0],
    ]
    await expect.poll(said).toEqual(expect.arrayContaining(both))
    await expect.poll(async () => (await said()).length).toBe(2)

    // One after the other, until there is none left from this visit.
    await page.keyboard.press("Backspace")
    await isOpen(second)
    await page.keyboard.press("Backspace")
    await isOpen(first)
    await page.keyboard.press("Backspace")
    await isOpen(first)
    await expect(page).toHaveURL("/t/right-wrong?show=all")
    await expect.poll(said).toEqual([])
  })

  test("Enter opens a question, and Escape takes you back to it", async ({ page }) => {
    await page.goto("/t/loneliness")
    await rows(page).first().waitFor()
    for (let i = 0; i < 5; i++) await page.keyboard.press("j")
    const here = rows(page).nth(5)
    await expect(here).toHaveAttribute("data-current")
    const text = (await here.getByRole("heading").textContent())!
    await still(page)
    const place = (await here.boundingBox())!.y
    await page.keyboard.press("Enter")
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
    await page.keyboard.press("a")
    await expect(button(page.getByRole("article"), "Agree")).toHaveAttribute("aria-pressed", "true")
    await page.keyboard.press("Escape")
    await expect(page).toHaveURL("/t/loneliness")
    // It is where it was, with what came of it, and the list has gone on to the next one.
    await expect(here).toContainText("100% Agree")
    await expect(rows(page).nth(6)).toHaveAttribute("data-current")
    await still(page)
    expect(Math.abs((await here.boundingBox())!.y - place)).toBeLessThan(2)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(text)
    // Whoever has not answered is on the same question again.
    await page.keyboard.press("Escape")
    await expect(rows(page).nth(6)).toHaveAttribute("data-current")
  })

  test("G and a letter goes anywhere, and the topics are a list like any other", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.keyboard.press("g")
    await page.keyboard.press("t")
    await expect(page).toHaveURL("/topics")
    const current = page.locator("[data-row]:has(.pill)")
    await page.keyboard.press("j")
    await page.keyboard.press("j")
    const to = (await current.getAttribute("href"))!
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(to)
    await page.keyboard.press("g")
    await page.keyboard.press("y")
    await expect(page).toHaveURL("/you")
    await page.keyboard.press("g")
    await page.keyboard.press("q")
    await expect(page).toHaveURL("/")
    // On its own, the second letter is just that letter.
    await page.keyboard.press("y")
    await expect(page).toHaveURL("/")
  })

  test("the command menu finds topics, questions and things to do", async ({ page }) => {
    await page.goto("/t/birth-rates")
    await rows(page).first().waitFor()
    await page.keyboard.press("ControlOrMeta+k")
    const field = page.getByRole("combobox", { name: "Search questions, topics and people" })
    const current = page.getByRole("option", { selected: true })
    await expect(field).toBeFocused()
    // What there is to do with the question you are on comes first, and before that something that does no harm.
    await expect(current).toContainText("Open this question")
    for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown")
    await expect(current).toContainText("Agree")
    await page.keyboard.press("Enter")
    await expect(field).toHaveCount(0)
    await expect(button(rows(page).first(), "Agree")).toHaveAttribute("aria-pressed", "true")

    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("antib")
    await expect(current).toHaveText(/^Antibiotics/)
    await page.keyboard.press("ArrowDown")
    await expect(current).not.toHaveText(/^Antibiotics/)
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL("/t/antibiotics")
    // The keys go on with the first question there.
    await expect(field).toHaveCount(0)
    await page.keyboard.press("d")
    await expect(button(rows(page).first(), "Disagree")).toHaveAttribute("aria-pressed", "true")

    // Letters belong to the menu as long as it is there, and what does not exist can be asked.
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("sax")
    await expect(current).toHaveText("Ask “sax”")
    await expect(page.locator(".answers[data-answered]")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(field).toHaveCount(0)
    await expect(page).toHaveURL("/t/antibiotics")
  })

  test("the list of shortcuts stays open while you try them out", async ({ page }) => {
    await page.goto("/t/boys-men")
    await rows(page).first().waitFor()
    await page.keyboard.press("?")
    const list = page.getByRole("dialog", { name: "Keyboard shortcuts" })
    await expect(list).toBeVisible()
    await page.keyboard.press("j")
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await page.keyboard.press("a")
    await expect(button(rows(page).nth(1), "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(list).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(list).toHaveCount(0)
  })

  test("another order begins at the top, wherever you were", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await rows(page).nth(18).scrollIntoViewIfNeeded()
    await page.mouse.wheel(0, 900)
    await still(page)
    await page.getByRole("link", { name: "Trending" }).click()
    await expect(page).toHaveURL("/?sort=trending")
    await still(page)
    const toolbar = (await page.locator("#toolbar").boundingBox())!
    const first = (await rows(page).first().boundingBox())!
    expect(Math.abs(first.y - toolbar.y - toolbar.height)).toBeLessThan(8)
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
