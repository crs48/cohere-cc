import { expect, type Locator, type Page } from "@playwright/test"
import { button, choose, countOf, look, middle, press, pull, reach, rows, still, tally, test } from "./helpers.ts"

// How it feels in a hand that is quick, careless or patient. Each test keeps to a topic of its own here as well.

const current = (page: Page): Locator => page.locator("main .question-row[data-current]")
const answered = (page: Page): Locator => page.locator("main .question-row[data-answered]")
const center = async (target: Locator): Promise<[x: number, y: number]> => {
  const { x, y, width, height } = (await target.boundingBox())!
  return [x + width / 2, y + height / 2]
}
const place = (page: Page): Promise<number> => page.evaluate(() => scrollY)

test.describe("with a finger", () => {
  test.skip(({ isMobile }) => !isMobile, "it takes a phone")

  test("your thumb can stay where it is from the very first answer on", async ({ page }) => {
    await page.goto("/t/healthcare")
    const [x, y] = await center(button(rows(page).first(), "Pass"))
    for (let i = 0; i < 8; i++) {
      await page.touchscreen.tap(x, y)
      await expect(button(rows(page).nth(i), "Pass")).toHaveAttribute("aria-pressed", "true")
      // What came of it is still there to see, above the next question.
      await expect(rows(page).nth(i)).toBeInViewport()
      await still(page)
    }
    await expect(answered(page)).toHaveCount(8)
    await expect(page).toHaveURL("/t/healthcare")
  })

  test("what comes down beside a button still counts for it, and opens no page", async ({ page }) => {
    await page.goto("/t/drugs-alcohol")
    // So many pixels to the right of the button's right edge, or below its lower one.
    for (const [i, [right, down]] of [
      [-30, 10],
      [-30, -54],
      [2, -20],
      [-30, -52],
    ].entries()) {
      const here = rows(page).nth(i)
      const { x, y, width, height } = (await button(here, "Agree").boundingBox())!
      await page.touchscreen.tap(x + width + right!, y + height + down!)
      await expect(button(here, "Agree")).toHaveAttribute("aria-pressed", "true")
      await still(page)
    }
    await expect(page).toHaveURL("/t/drugs-alcohol")
  })

  test("a tap counts where the finger came down, even if another link is nearer", async ({
    page,
    context,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only here can a test say how wide a finger is")
    await page.goto("/t/water")
    const cdp = await context.newCDPSession(page)
    // Among the answers still, but the next question begins only two pixels below.
    for (const [i, name] of (["Disagree", "Pass", "Agree"] as const).entries()) {
      const here = button(rows(page).nth(i), name)
      const { x, y, width, height } = (await here.boundingBox())!
      const touchPoints = [{ x: x + width - 30, y: y + height + 10, radiusX: 16, radiusY: 16 }]
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints })
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await expect(here).toHaveAttribute("aria-pressed", "true")
      await still(page)
    }
    await expect(page).toHaveURL("/t/water")
    await expect(answered(page)).toHaveCount(3)
  })

  test("two swipes in a row are for two questions, even if the second one is early", async ({ page }) => {
    await page.goto("/t/bridging-divides")
    const [first, second] = [rows(page).nth(0), rows(page).nth(1)]
    // The second finger comes a tenth of a second after the first one has gone, however slow this machine is.
    await page.evaluate(() => {
      let gone = 0
      const soon = (event: Event) => gone && Object.defineProperty(event, "timeStamp", { value: gone + 100 })
      addEventListener("touchstart", soon, { capture: true })
      addEventListener("touchend", () => {
        gone = performance.now()
      })
    })
    await pull(first, 140)
    // The first question has not quite made way yet.
    await pull(first, -140)
    await expect(button(first, "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(button(second, "Disagree")).toHaveAttribute("aria-pressed", "true")
    await expect(answered(page)).toHaveCount(2)
  })

  test("after a swipe, the next question takes a tap as soon as you can see it", async ({ page }) => {
    await page.goto("/t/news-truth")
    await press(button(rows(page).nth(0), "Agree"))
    await still(page)
    const [x, y] = await center(button(rows(page).nth(1), "Agree"))
    await pull(rows(page).nth(1), 140)
    await page.waitForTimeout(300)
    await page.touchscreen.tap(x, y)
    await expect(button(rows(page).nth(2), "Agree")).toHaveAttribute("aria-pressed", "true")
    await expect(page).toHaveURL("/t/news-truth")
  })

  test("a press counts for what it came down on, even if the list moves on below it", async ({ page }) => {
    await page.goto("/t/protecting-democracy")
    const first = rows(page).first()
    const [x, y] = await center(button(first, "Disagree"))
    await page.mouse.move(x, y)
    await page.mouse.down()
    // About as much as is left of its way when a finger comes down early.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>(".question-list")!.style.marginTop = "50px"
    })
    await page.mouse.up()
    await expect(button(first, "Disagree")).toHaveAttribute("aria-pressed", "true")
    await expect(page).toHaveURL("/t/protecting-democracy")
  })

  test("once you stop scrolling, a question in front of you opens", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.evaluate(() => scrollBy(0, 1100))
    await still(page)
    await expect(current(page)).toHaveCount(1)
    await expect(rows(page).first()).not.toHaveAttribute("data-current")
    await expect(button(current(page), "Pass")).toBeInViewport({ ratio: 1 })

    // Whoever goes on while it is still opening gets one where they stop as well.
    await page.evaluate(async () => {
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
      for (const by of [900, 700, 800]) {
        scrollBy(0, by)
        await wait(210)
      }
    })
    await still(page)
    await expect(button(current(page), "Pass")).toBeInViewport({ ratio: 1 })
  })

  test("the tab you are on takes you to the beginning of the list, and then to the top", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.evaluate(() => scrollBy(0, 2000))
    await still(page)
    const tab = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Questions" })
    await tab.tap()
    await still(page)
    const toolbar = (await page.locator("#toolbar").boundingBox())!
    expect(Math.abs((await rows(page).first().boundingBox())!.y - toolbar.y - toolbar.height)).toBeLessThan(8)
    await tab.tap()
    await expect.poll(() => place(page)).toBe(0)
  })

  test("in a search, what you search for stays in sight, and so does the way out", async ({ page }) => {
    await page.goto("/")
    const first = await rows(page).first().getAttribute("data-question")
    await page.getByRole("button", { name: "Search", exact: true }).tap()
    const field = page.getByRole("searchbox", { name: "Search questions and topics" })
    await field.fill("country")
    await expect(page.getByRole("status").filter({ hasText: "found" })).toHaveCount(1)
    await page.evaluate(() => scrollBy(0, 1500))
    await still(page)
    await expect(field).toBeInViewport({ ratio: 1 })
    // The words about the order of the list are under it, and do not look out.
    const [bar, header] = [page.locator("#toolbar"), page.locator("main header")]
    const lower = (what: typeof bar) => what.evaluate((element) => Math.round(element.getBoundingClientRect().bottom))
    await expect.poll(async () => (await lower(bar)) - (await lower(header))).toBe(0)
    await page.getByRole("button", { name: "Close search" }).tap()
    await expect(field).toHaveCount(0)
    await expect(page).toHaveURL("/")
    await expect.poll(() => place(page)).toBe(0)
    await expect(rows(page).first()).toHaveAttribute("data-question", first!)
  })

  test("turning the phone keeps the question you are on in front of you", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.evaluate(() => scrollBy(0, 1600))
    await still(page)
    // It takes a moment until the page has noted where you are.
    await page.waitForTimeout(400)
    const [here, before] = [current(page), (await current(page).boundingBox())!.y]
    const { width, height } = page.viewportSize()!
    await page.setViewportSize({ width: height, height: width })
    await expect(here).toBeInViewport({ ratio: 0.5 })
    await page.waitForTimeout(400)
    await page.setViewportSize({ width, height })
    await expect(here).toBeInViewport({ ratio: 0.99 })
    expect(Math.abs((await here.boundingBox())!.y - before)).toBeLessThan(height / 3)
  })

  test("while the keyboard covers the list, a question like yours is above the field", async ({ page }) => {
    await page.goto("/ask")
    await page.evaluate(() => {
      Object.defineProperty(visualViewport!, "height", { configurable: true, get: () => 320 })
      visualViewport!.dispatchEvent(new Event("resize"))
    })
    await page.getByLabel("Your question").fill("The law should limit how fast rent")
    const closest = page.getByRole("link", { name: /^Already here: / })
    await expect(closest).toContainText("rent")
    await closest.tap()
    await expect(page.getByRole("heading", { level: 1 })).toContainText("rent")
  })

  test("you can send your question off while similar ones are shown below it", async ({ page }) => {
    await page.goto("/ask?topic=ai-safety")
    await page.getByLabel("Your question").fill("Every powerful AI should have an off switch, always")
    await expect(page.getByRole("heading", { name: "Already here" })).toBeVisible()
    await still(page)
    await expect(page.getByRole("button", { name: "Send it in" })).toBeInViewport({ ratio: 1 })
  })
})

test("with less motion, the next question is simply there", async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/t/money-politics")
  const thumb = await middle(button(rows(page).first(), "Agree"))
  for (let i = 0; i < 6; i++) {
    // What moves is collected at once, before any of it is over.
    const moving = await button(rows(page).nth(i), "Agree").evaluate((agree: HTMLElement) => {
      agree.click()
      const moves = ["transform", "translate", "scale", "rotate", "clipPath", "top", "left", "width", "height"]
      return document
        .getAnimations()
        .map(({ effect }) => effect as KeyframeEffect)
        .filter((effect) => Number(effect.getComputedTiming().duration) > 1)
        .flatMap((effect) => effect.getKeyframes().flatMap((frame) => Object.keys(frame)))
        .filter((property) => moves.includes(property))
    })
    expect(moving).toEqual([])
    const next = rows(page).nth(i + 1)
    await expect(next).toHaveAttribute("data-current")
    for (const name of ["Agree", "Pass", "Disagree"] as const) {
      await expect(button(next, name)).toBeInViewport({ ratio: 0.99 })
    }
    if (isMobile) expect(Math.abs((await middle(button(next, "Agree"))) - thumb)).toBeLessThan(2)
  }
})

test("whoever listens to the page hears what came of an answer", async ({ page }) => {
  await page.goto("/t/chemicals")
  const first = rows(page).first()
  const spoken = page.locator("p[aria-live=polite]")
  const id = (await first.getAttribute("data-question"))!
  await choose(first, "Agree")
  await expect(spoken).toHaveText("Agreed. You’re the first to answer.")
  await still(page)
  await press(button(first, "Disagree"))
  await expect(spoken).toHaveText("Disagreed. You’re the first to answer.")
  await expect.poll(() => tally(id)).toEqual([0, 0, 1])
  // The same answer once more changes nothing. It is only said again.
  const before = await spoken.textContent()
  await press(button(first, "Disagree"))
  await expect.poll(() => spoken.textContent()).not.toBe(before)
  await expect(spoken).toHaveText("Disagreed. You’re the first to answer.")
  expect(await tally(id)).toEqual([0, 0, 1])
  // Every question's answers are called what they are about.
  await expect(page.getByRole("group", { name: (await first.getByRole("heading").textContent())! })).toBeVisible()
})

test("nothing is left behind of whatever has moved", async ({ page }) => {
  await page.goto("/t/pollution")
  await choose(rows(page).nth(0), "Agree")
  await choose(rows(page).nth(1), "Pass")
  await still(page)
  await reach(rows(page).nth(2))
  await press(rows(page).nth(2).getByRole("heading").getByRole("link"))
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await press(button(page.getByRole("article"), "Disagree"))
  await page.goBack()
  await expect(rows(page).nth(2)).toHaveAttribute("data-answered")
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Topics" }).click()
  await expect(page).toHaveURL("/topics")
  await page.goBack()
  await page.getByRole("link", { name: "New", exact: true }).click()
  await expect(page).toHaveURL("/t/pollution?sort=new")
  const marks = ["[data-gliding]", "[data-pulled]", "[data-rolling]", "[data-filling]", "[data-carried]"]
  const extras = [".beside", ".ghost", ".rest", ".filled", ".copy", ".deep", ".tally"]
  await expect(page.locator([...marks, ...extras].join())).toHaveCount(0)
  // Nor of what would keep the browser busy.
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test("questions that nobody is looking at are not drawn, but keep their height", async ({ page, isMobile }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  // The one that was open closes again while it is far away, and is a little smaller from then on.
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => scrollBy(0, 700))
    await page.waitForTimeout(60)
  }
  await still(page)
  await expect(page.locator(".question-row[data-far]")).not.toHaveCount(0)
  if (isMobile) await expect(current(page)).toBeInViewport()
  const tops = () =>
    rows(page).evaluateAll((all) => all.map((row) => Math.round(row.getBoundingClientRect().top + scrollY)))
  const before = await tops()
  await page.addStyleTag({ content: ".question-row { content-visibility: visible !important }" })
  expect(await tops()).toEqual(before)
})

test("a jump to the end of what is drawn stops there, while more comes after it", async ({ page }) => {
  await page.goto("/?show=all")
  await rows(page).first().waitFor()
  await still(page)
  const drawn = await rows(page).count()
  const last = rows(page).nth(drawn - 1)
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await expect(last).toBeInViewport()
  await expect.poll(() => rows(page).count()).toBeGreaterThan(drawn)
  // It would have gone on for as long as there are questions.
  await page.waitForTimeout(300)
  await expect(last).toBeInViewport()
})

test("in what you are looking for, the letters stand out that you have typed", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "Search" }).click()
  await page.getByRole("searchbox").fill("robot")
  await expect(rows(page).first()).toContainText(/robot/i)
  const marked = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get("in-list") ?? [])].map(({ startContainer, startOffset, endOffset }) =>
        (startContainer as Text).data.slice(startOffset, endOffset).toLowerCase(),
      ),
    )
  await expect.poll(async () => new Set(await marked())).toEqual(new Set(["robot"]))
  await look(page)
  await page.getByRole("button", { name: "Close search" }).click()
  await expect.poll(async () => (await marked()).length).toBe(0)
})

test("a search that finds little is in front of you, however far down you were", async ({ page }) => {
  await page.goto("/")
  await rows(page).first().waitFor()
  await page.evaluate(() => scrollBy(0, 1500))
  await still(page)
  await page.getByRole("button", { name: "Search", exact: true }).click()
  await page.getByRole("searchbox").fill("antibiotics cold flu")
  await expect(rows(page).first()).toContainText("antibiotics")
  const gap = async () =>
    (await rows(page).first().boundingBox())!.y -
    (await page.locator("#toolbar").evaluate((bar) => bar.getBoundingClientRect().bottom))
  await expect.poll(gap).toBeGreaterThanOrEqual(-1)
  await expect.poll(gap).toBeLessThan(60)
})

test("whoever thinks better of it at once gets the numbers for that", async ({ page }) => {
  await page.goto("/q/frontier-tech-1")
  const article = page.getByRole("article")
  await press(button(article, "Agree"))
  await press(button(article, "Disagree"))
  await expect(button(article, "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => tally("frontier-tech-1")).toEqual([0, 0, 1])
  await expect(button(article, "Disagree")).toContainText("100%")
  await expect(button(article, "Agree")).toContainText("0%")
  await expect(page.locator(".copy, [data-rolling]")).toHaveCount(0)
})

test.describe("with a mouse", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("a click that was meant for the words opens the question, though its answers are there now", async ({
    page,
  }) => {
    await page.goto("/")
    const words = rows(page).nth(2).locator(".meta a")
    const [x, y] = await center(words)
    await page.mouse.click(x, y)
    await expect(page).toHaveURL(/\/q\//)
    await expect(page.getByRole("article")).not.toHaveAttribute("data-answered")
  })
})

test.describe("with a keyboard", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("as many keys as there are questions are as many answers", async ({ page }) => {
    const count = countOf("working-life")
    await page.goto("/t/working-life")
    await rows(page).first().waitFor()
    for (let i = 0; i < count; i++) await page.keyboard.press("asd"[i % 3]!)
    for (let i = 0; i < count; i++) {
      const name = (["Agree", "Pass", "Disagree"] as const)[i % 3]!
      await expect(button(rows(page).nth(i), name)).toHaveAttribute("aria-pressed", "true")
    }
    await still(page)
    await expect(rows(page).nth(count - 1)).toBeInViewport({ ratio: 0.99 })
    await expect(page.getByText("You’ve finished")).toBeInViewport()
    // One more key goes on.
    await expect(page.getByRole("link", { name: /^Next: / })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page).not.toHaveURL("/t/working-life")
    await expect(current(page)).toBeInViewport()
    // And whoever comes back to what is finished can go on from there in the same way.
    const next = page.url()
    await page.goBack()
    await expect(page.getByRole("link", { name: /^Next: / })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(next)
  })

  test("the letters on the buttons turn pale while you type, for then they do not answer", async ({ page }) => {
    await page.goto("/t/emergencies")
    const letter = current(page).locator("kbd").first()
    await expect(letter).toHaveCSS("opacity", "1")
    await page.keyboard.press("/")
    await expect(letter).toHaveCSS("opacity", "0.35")
    await page.keyboard.press("Escape")
    await expect(letter).toHaveCSS("opacity", "1")
  })

  test("a key that is held down answers once, but goes on moving", async ({ page }) => {
    await page.goto("/t/oceans")
    await rows(page).first().waitFor()
    for (let i = 0; i < 4; i++) await page.keyboard.down("a")
    await page.keyboard.up("a")
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await expect(answered(page)).toHaveCount(1)
    for (let i = 0; i < 4; i++) await page.keyboard.down("j")
    await page.keyboard.up("j")
    await expect(rows(page).nth(5)).toHaveAttribute("data-current")
    await expect(answered(page)).toHaveCount(1)
  })

  test("after you have scrolled away, the first key only puts you on what you see", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    await page.keyboard.press("j")
    await page.keyboard.press("PageDown")
    await still(page)
    const before = await place(page)
    expect(before).toBeGreaterThan(300)
    await page.keyboard.press("a")
    await expect(current(page)).toBeInViewport({ ratio: 0.99 })
    await expect(rows(page).nth(1)).not.toHaveAttribute("data-current")
    await still(page)
    // If the first one is half out of sight, the list moves just enough to show all of it, and no further.
    expect(Math.abs((await place(page)) - before)).toBeLessThan(
      await current(page).evaluate((row: HTMLElement) => row.offsetHeight),
    )
    await expect(answered(page)).toHaveCount(0)
  })

  test("the Tab key only stops at what can be seen, and leads to the questions quickly", async ({ page }) => {
    await page.goto("/t/safety-net")
    await rows(page).first().waitFor()
    await page.keyboard.press("Tab")
    const skip = page.getByRole("button", { name: "Skip to content" })
    await expect(skip).toBeFocused()
    await expect(skip).toBeInViewport({ ratio: 1 })
    await page.keyboard.press("Enter")
    await expect(rows(page).first().getByRole("heading").getByRole("link")).toBeFocused()
    // It stays on the question it is on, and goes through its answers before it goes on to the next one.
    const hidden = () =>
      page.evaluate(() => {
        for (let at = document.activeElement; at; at = at.parentElement) {
          const { opacity, visibility } = getComputedStyle(at)
          if (opacity === "0" || visibility === "hidden") return document.activeElement!.outerHTML.slice(0, 80)
        }
      })
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press("Tab")
      // The answers come into view as soon as you get to their question.
      await expect.poll(hidden).toBeUndefined()
    }
  })

  test("keys work again the moment the command menu is gone", async ({ page }) => {
    await page.goto("/t/social-media")
    await rows(page).first().waitFor()
    const field = page.getByRole("combobox")
    const open = async () => {
      await page.keyboard.press("ControlOrMeta+k")
      await expect(field).toBeFocused()
    }
    await open()
    await page.keyboard.press("Escape")
    await page.keyboard.press("a")
    await expect(button(rows(page).first(), "Agree")).toHaveAttribute("aria-pressed", "true")
    await open()
    await page.keyboard.type("newest")
    await expect(page.getByRole("option", { selected: true })).toContainText("Newest first")
    await page.keyboard.press("Enter")
    await page.keyboard.press("j")
    await expect(page).toHaveURL("/t/social-media?sort=new")
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await open()
    await page.keyboard.press("Escape")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/\/q\/social-media-\d+$/)
  })

  test("nobody has to wait for the command menu", async ({ page }) => {
    await page.goto("/")
    await rows(page).first().waitFor()
    // All of it at once, before the menu is there.
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("you")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL("/you")
  })

  test("Back puts the keys where they were", async ({ page }) => {
    await page.goto("/t/war-peace")
    await rows(page).first().waitFor()
    for (let i = 0; i < 3; i++) await page.keyboard.press("j")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("main"), "the new page is read out from its beginning").toBeFocused()
    await page.keyboard.press("Escape")
    await expect(rows(page).nth(3).getByRole("heading").getByRole("link")).toBeFocused()
    await expect(rows(page).nth(3)).toHaveAttribute("data-current")
  })

  test("a new tab opens from anywhere on a question's line", async ({ page, context }) => {
    await page.goto("/t/nuclear-weapons")
    const second = rows(page).nth(1)
    const id = (await second.getAttribute("data-question"))!
    const { width, height } = (await second.boundingBox())!
    const opening = context.waitForEvent("page")
    await second.click({ modifiers: ["ControlOrMeta"], position: { x: width * 0.6, y: height / 2 } })
    await expect(await opening).toHaveURL(`/q/${id}`)
    await expect(page).toHaveURL("/t/nuclear-weapons")
  })
})
