import { expect, type Locator, type Page } from "@playwright/test"
import { button, idsOf, look, press, question, reach, rows, saved, still, test, twice } from "./helpers.ts"

// Sitting with a question: a small circle beside its answers can be pulled out, and the further it comes, the longer
// that will be. It gets smaller while the time goes by, with a gong at both ends. Each test keeps to a topic of its own.

const ANY = expect.any(Number)
const sign = (within: Locator | Page): Locator => within.getByRole("button", { name: "Sit with it" })
const view = (page: Page): Locator => page.getByRole("dialog")
const circle = (page: Page): Locator => view(page).getByRole("slider", { name: "How long" })
const inView = (page: Page, name: string): Locator => view(page).getByRole("button", { name, exact: true })
const expectTime = (page: Page, time: string) => expect(circle(page)).toHaveAttribute("aria-valuetext", time)
const wordsOf = async (row: Locator): Promise<string> => (await row.getByRole("heading").textContent())!
/**
 * While somebody sits, whatever nobody has touched for a while goes away, and then the first tap only brings it back. A
 * busy computer can take that long from one step to the next.
 */
async function pressAwake(page: Page, name: string): Promise<void> {
  await page.evaluate(() => dispatchEvent(new WheelEvent("wheel")))
  await press(inView(page, name))
}
/** Both buttons are in the same place, one after the other. */
async function sitDown(page: Page): Promise<void> {
  await press(inView(page, "Begin"))
  await look(page)
}

/** Writes down every gong, since no test can hear one. */
async function listen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const [gongs, known] = [[] as { in: number; isOff: boolean }[], new Map<OscillatorNode, { isOff: boolean }>()]
    Object.assign(window, { gongs })
    const { start, stop } = OscillatorNode.prototype
    OscillatorNode.prototype.start = function (at = 0) {
      // It has many tones. The lowest one stands for all of them, which is really two, and this is the lower one.
      // On a slow computer, "now" may have been a moment ago, and that would be a zero with a minus.
      if (this.frequency.value < 208) gongs.push({ in: Math.round(at - this.context.currentTime) || 0, isOff: false })
      start.call(this, at)
    }
    OscillatorNode.prototype.stop = function (at) {
      // Each of them knows its end from the start. If that changes, it has been called off, or taken away.
      if (this.frequency.value < 208) {
        const mine = known.get(this)
        if (mine) mine.isOff = true
        else known.set(this, gongs.at(-1)!)
      }
      stop.call(this, at)
    }
  })
}
/** It is on time by the clock on the wall, but the loudspeaker may need a moment until it is there. */
const about = (seconds: number) => expect.closeTo(seconds, -1)
/** In how many seconds each of them was to come when it was asked for, without the ones that have been called off. */
const gongs = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const { gongs } = window as unknown as { gongs: { in: number; isOff: boolean }[] }
    return gongs.filter(({ isOff }) => !isOff).map((gong) => gong.in)
  })

/** Takes hold of something with a finger, if there is one, and with the mouse everywhere else. */
async function hold(target: Locator) {
  const page = target.page()
  const [x, y, hasTouch] = await target.evaluate((it) => {
    const { x, y, width, height } = it.getBoundingClientRect()
    return [x + width / 2, y + height / 2, "ontouchstart" in window] as const
  })
  if (!hasTouch) {
    await page.mouse.move(x, y)
    await page.mouse.down()
    const to = (dx: number, dy: number) => page.mouse.move(x + dx, y + dy, { steps: 6 })
    return { to, letGo: () => page.mouse.up() }
  }
  let send: (type: "Start" | "Move" | "End", x: number, y: number) => Promise<unknown>
  if (page.context().browser()!.browserType().name() === "chromium") {
    const session = await page.context().newCDPSession(page)
    send = (type, x, y) =>
      session.send("Input.dispatchTouchEvent", {
        type: `touch${type}`,
        touchPoints: type === "End" ? [] : [{ x, y }],
      })
  } else {
    const names = { Start: "pointerdown", Move: "pointermove", End: "pointerup" }
    // By the time the finger lets go, nobody would find it by its name any more.
    const element = (await target.elementHandle())!
    send = async (type, clientX, clientY) => {
      const touches = [{ identifier: 1, clientX, clientY }]
      const pointer = { pointerId: 7, pointerType: "touch", isPrimary: true, button: 0, clientX, clientY }
      await element.dispatchEvent(names[type], { ...pointer, bubbles: true })
      const init = { touches: type === "End" ? [] : touches, targetTouches: touches, changedTouches: touches }
      await element.dispatchEvent(`touch${type.toLowerCase()}`, init)
    }
  }
  let at = [x, y] as [number, number]
  await send("Start", ...at)
  return {
    async to(dx: number, dy: number) {
      const [fromX, fromY] = at
      at = [x + dx, y + dy]
      for (let step = 1; step <= 6; step++)
        await send("Move", fromX + ((at[0] - fromX) * step) / 6, fromY + ((at[1] - fromY) * step) / 6)
    },
    letGo: () => send("End", ...at),
  }
}

test("the further the circle is pulled out, the longer you sit with that question", async ({ page }) => {
  await listen(page)
  await page.goto("/t/modern-life")
  const first = rows(page).first()
  await expect(first).toHaveAttribute("data-current")
  // Only the question you are on has one.
  await expect(sign(page)).toHaveCount(1)
  const words = await wordsOf(first)
  const time = page.locator(".how-long")

  const hand = await hold(sign(first).locator(".seed"))
  await hand.to(-12, 20)
  await expect(time).toHaveAttribute("aria-hidden", "true")
  await expect(time).toHaveCSS("opacity", "0")
  await hand.to(-20, 40)
  await expect(time).toHaveText("1 minute")
  await expect(time).toHaveCSS("opacity", "1")
  await hand.to(-60, 104)
  await expect(time).toHaveText("6 minutes")
  await expect(time).toBeInViewport({ ratio: 1 })
  // It does not get any longer than that, and it can still become shorter again.
  await hand.to(-200, 300)
  await expect(time).toHaveText("30 minutes")
  await hand.to(-60, 104)
  await expect(time).toHaveText("6 minutes")
  expect(await gongs(page)).toEqual([])
  await hand.letGo()

  await expect(view(page)).toHaveAccessibleName(words)
  await expect(view(page)).toContainText("6 minutes left")
  await expect(view(page).getByRole("status")).toHaveText("6 minutes from now")
  await expectTime(page, "6 minutes")
  expect(await gongs(page)).toEqual([0, about(360)])
  await expect(page).toHaveURL("/t/modern-life")
  // The next time it begins with what was enough this time.
  await pressAwake(page, "Close")
  await expect(view(page)).toHaveCount(0)
  expect(await gongs(page)).toEqual([])
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await expect(first).toHaveAttribute("data-current")
  await expect(first).not.toHaveAttribute("data-answered")
  await press(sign(first))
  await expectTime(page, "6 minutes")
})

test("whoever has let go of the circle can tap on something else at once", async ({ page }) => {
  await page.goto("/t/modern-life")
  const first = rows(page).first()
  await press(sign(first))
  // Where it will be again. Later on there is no time to look for it.
  const { x, y, width, height } = (await inView(page, "Close").boundingBox())!
  const at = [x + width / 2, y + height / 2] as const
  const hasTouch = await page.evaluate(() => "ontouchstart" in window)
  await press(inView(page, "Close"))
  await expect(view(page)).toHaveCount(0)
  await look(page)

  const hand = await hold(sign(first).locator(".seed"))
  await hand.to(-60, 104)
  await hand.letGo()
  await (hasTouch ? page.touchscreen.tap(...at) : page.mouse.click(...at))
  await expect(view(page)).toHaveCount(0)
  await expect(first).toHaveAttribute("data-current")
  await expect(first).not.toHaveAttribute("data-answered")
})

test("letting go too soon changes nothing, and neither does Esc on the way", async ({ page, isMobile }) => {
  await listen(page)
  await page.goto("/t/loneliness")
  const first = rows(page).first()
  const seed = sign(first).locator(".seed")
  const isBack = async () => {
    await expect(page.locator(".pebble")).toHaveCount(0)
    await expect(seed).toHaveCSS("opacity", "1")
    await expect(view(page)).toHaveCount(0)
    await expect(first).not.toHaveAttribute("data-answered")
  }
  let hand = await hold(seed)
  await hand.to(-60, 60)
  await expect(page.locator(".how-long")).toHaveText("4 minutes")
  await hand.to(-14, 14)
  await hand.letGo()
  await isBack()

  if (!isMobile) {
    hand = await hold(seed)
    await hand.to(-60, 60)
    await page.keyboard.press("Escape")
    await isBack()
    // The mouse is above an answer by now, and that does not make it one.
    const box = (await button(first, "Disagree").boundingBox())!
    await page.mouse.move(box.x + 10, box.y + 10)
    await hand.letGo()
    await isBack()
    await expect(page).toHaveURL("/t/loneliness")
  }
  expect(await gongs(page)).toEqual([])
  // A finger that has trembled a little still meant to tap.
  hand = await hold(seed)
  await hand.to(-8, 7)
  await hand.letGo()
  await expect(inView(page, "Begin")).toBeVisible()
})

test("a tap on it asks for how long, and nothing begins before that", async ({ page, isMobile }) => {
  await listen(page)
  await page.goto("/")
  await rows(page).first().waitFor()
  await page.goto("/t/tech-wisdom")
  const first = rows(page).first()
  const words = await wordsOf(first)
  await press(sign(first))
  await expect(view(page)).toHaveAccessibleName(words)
  await expectTime(page, "3 minutes")
  await expect(view(page).getByText("3 minutes", { exact: true })).toBeVisible()
  expect(await gongs(page)).toEqual([])

  // The circle in the middle can be pulled as well.
  await page.waitForTimeout(500)
  const hand = await hold(circle(page))
  await hand.to(30, 30)
  await expect(view(page).getByText("6 minutes", { exact: true })).toBeVisible()
  await hand.to(-160, 160)
  await expect(view(page).getByText("30 minutes", { exact: true })).toBeVisible()
  await hand.to(5, 5)
  await hand.letGo()
  await expect(view(page)).toHaveAttribute("data-stage", "during")
  await expect(inView(page, "Begin")).toBeHidden()
  await pressAwake(page, "Close")
  await expect(view(page)).toHaveCount(0)

  // The browser's own way back closes it too, and only that.
  await look(page)
  await press(sign(first))
  await expect(view(page)).toHaveCount(1)
  await page.goBack()
  await expect(view(page)).toHaveCount(0)
  await expect(page).toHaveURL("/t/tech-wisdom")
  if (!isMobile) await expect(sign(first)).toBeFocused()
  await page.goBack()
  await expect(page).toHaveURL("/")
})

test("when the time is over you can go on, or answer", async ({ page }) => {
  await listen(page)
  await page.addInitScript(() => {
    const awake = { isOn: false }
    Object.assign(window, { awake })
    const request = async () => {
      awake.isOn = true
      const release = async () => {
        awake.isOn = false
      }
      return { release }
    }
    Object.defineProperty(navigator, "wakeLock", { value: { request } })
  })
  const isAwake = () => page.evaluate(() => (window as unknown as { awake: { isOn: boolean } }).awake.isOn)
  await page.clock.install()
  await page.goto("/t/power")
  await page.clock.resume()
  const [first, second] = [rows(page).nth(0), rows(page).nth(1)]
  const [id] = (await idsOf(first)) as [string]
  await press(sign(first))
  await press(inView(page, "Begin"))
  await expect(view(page)).toContainText("3 minutes left")
  await expect.poll(isAwake).toBe(true)
  await expect(inView(page, "Agree")).toBeHidden()
  await page.clock.runFor(60_000)
  await expect(view(page)).toContainText("2 minutes left")
  await page.clock.runFor(75_000)
  await expect(view(page)).toContainText("50 seconds left")
  expect(await gongs(page)).toEqual([0, about(180)])

  await page.clock.runFor(50_000)
  await expect(view(page).getByRole("status")).toHaveText("The time is over.")
  await expect.poll(() => gongs(page)).toEqual([0, 0])
  await expect.poll(isAwake).toBe(false)
  await expect(inView(page, "I’m ready")).toBeHidden()
  await press(inView(page, "3 more minutes"))
  await expect(view(page)).toContainText("3 minutes left")
  await page.clock.fastForward(181_000)
  await look(page)
  await press(inView(page, "Disagree"))

  // Now it is an answer like any other, and the list goes on.
  await expect(view(page)).toHaveCount(0)
  await expect(first).toHaveAttribute("data-answered")
  await expect(button(first, "Disagree")).toHaveAttribute("aria-pressed", "true")
  await expect(second).toHaveAttribute("data-current")
  await expect(sign(page)).toHaveCount(1)
  await expect.poll(() => saved(page)).toEqual([[id, -1, ANY, 0, false]])
  // The last gong has faded with it, and none is still to come. Two have long died away by themselves.
  expect(await gongs(page)).toEqual([0, 0])
  await expect(page).toHaveURL("/t/power")
})

test("whoever is ready sooner does not have to wait, and a second tap in the same place is no answer", async ({
  page,
}) => {
  await listen(page)
  await page.goto("/t/friendship")
  const first = rows(page).first()
  await press(sign(first))
  await press(inView(page, "Begin"))
  await expect(inView(page, "I’m ready")).toBeVisible()
  await look(page)
  const box = (await inView(page, "I’m ready").boundingBox())!
  await twice(page, box.x + box.width / 2, box.y + box.height / 2, { pause: 160, within: 380 })
  await expect(view(page)).toHaveAttribute("data-stage", "after")
  await expect(inView(page, "Pass")).toBeVisible()
  expect(await gongs(page)).toEqual([0])
  await look(page)
  await press(inView(page, "Pass"))
  await expect(view(page)).toHaveCount(0)
  await expect(button(first, "Pass")).toHaveAttribute("aria-pressed", "true")
})

test("nothing but the question is left after a while, and the first tap only brings the rest back", async ({
  page,
  isMobile,
}) => {
  await page.clock.install()
  await page.goto("/t/purpose")
  await page.clock.resume()
  await press(sign(rows(page).first()))
  await press(inView(page, "Begin"))
  await expect(view(page)).toHaveAttribute("data-stage", "during")
  await expect(view(page)).not.toHaveAttribute("data-idle")
  const box = (await inView(page, "I’m ready").boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  const tap = () => (isMobile ? page.touchscreen.tap(x, y) : page.mouse.click(x, y))
  await page.clock.runFor(4_000)
  await expect(view(page)).toHaveAttribute("data-idle")
  await tap()
  await expect(view(page)).not.toHaveAttribute("data-idle")
  await expect(view(page)).toHaveAttribute("data-stage", "during")
  await look(page)
  // For as long as it can still be seen on its way out, it can still be pressed.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000)
  await page.evaluate(() => dispatchEvent(new WheelEvent("wheel")))
  await expect(view(page)).not.toHaveAttribute("data-idle")
  while ((await view(page).getAttribute("data-idle")) === null) await page.clock.runFor(100)
  await tap()
  await expect(view(page)).toHaveAttribute("data-stage", "after")
  // There is something to do now, so all of it stays.
  await page.clock.runFor(10_000)
  await expect(view(page)).not.toHaveAttribute("data-idle")
})

test("without the gong it is quiet from beginning to end, and stays so", async ({ page }) => {
  await listen(page)
  await page.clock.install()
  await page.goto("/t/banks-debt")
  await page.clock.resume()
  await press(sign(rows(page).first()))
  const bell = inView(page, "Gong")
  await expect(bell).toHaveAttribute("aria-pressed", "true")
  await press(bell)
  await expect(bell).toHaveAttribute("aria-pressed", "false")
  await press(inView(page, "Begin"))
  await page.clock.fastForward(181_000)
  await expect(view(page)).toHaveAttribute("data-stage", "after")
  expect(await gongs(page)).toEqual([])

  await page.reload()
  await press(sign(rows(page).first()))
  await expect(bell).toHaveAttribute("aria-pressed", "false")
  // Whoever turns it on hears what it is like.
  await press(bell)
  expect(await gongs(page)).toEqual([0])
  await press(bell)
  expect(await gongs(page)).toEqual([])
})

test("on its own page a question offers it for as long as you have not taken a side", async ({ page }) => {
  const id = "family-2"
  await page.goto(`/q/${id}`)
  const article = page.getByRole("article")
  const words = await wordsOf(article)
  await press(sign(article))
  await expect(view(page)).toHaveAccessibleName(words)
  await sitDown(page)
  await pressAwake(page, "I’m ready")
  await look(page)
  await press(inView(page, "Pass"))
  await expect(view(page)).toHaveCount(0)
  await expect(button(article, "Pass")).toHaveAttribute("aria-pressed", "true")
  await look(page)
  await press(sign(article))
  await sitDown(page)
  await pressAwake(page, "I’m ready")
  // What you have said so far is marked.
  await expect(inView(page, "Pass")).toHaveAttribute("aria-pressed", "true")
  await look(page)
  await press(inView(page, "Agree"))
  await expect(button(article, "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(sign(article)).toHaveCount(0)
  await expect.poll(() => saved(page)).toEqual([[id, 1, ANY, 0, false]])
  await expect(page).toHaveURL(`/q/${id}`)
})

test.describe("a new version", () => {
  // With the copy that the browser keeps of the app, Safari does not let a test answer for the server.
  test.use({ serviceWorkers: "block" })

  test("of the site waits until you are done, and what you have said by then is not lost", async ({ page }) => {
    await page.goto("/t/short-term")
    const first = rows(page).first()
    const [id] = (await idsOf(first)) as [string]
    await press(sign(first))
    await sitDown(page)
    await page.evaluate(() => Object.assign(window, { isSame: true }))
    const isSame = () => page.evaluate(() => "isSame" in window)
    await page.route("**/api/sync*", (route) => route.fulfill({ status: 409 }), { times: 1 })
    const told = page.waitForResponse((response) => response.status() === 409)
    await page.evaluate(() => dispatchEvent(new Event("online")))
    await told
    await page.waitForTimeout(1_000)
    expect(await isSame()).toBe(true)
    await expect(view(page)).toContainText("3 minutes left")
    await pressAwake(page, "I’m ready")
    await look(page)
    await press(inView(page, "Agree"))
    await expect.poll(() => isSame().catch(() => true)).toBe(false)
    await expect(rows(page).first()).toBeVisible()
    await expect(question(page, id)).toHaveCount(0)
    await expect.poll(() => saved(page)).toEqual([[id, 1, ANY, 0, false]])
  })
})

test("on a small phone with a long question, all of it is on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 })
  await page.goto("/q/social-media-rules-3")
  await press(sign(page))
  const isWhole = () =>
    view(page).evaluate((it) => it.scrollHeight <= it.clientHeight && it.scrollWidth <= it.clientWidth)
  expect(await isWhole()).toBe(true)
  await expect(view(page).getByRole("heading")).toBeInViewport({ ratio: 1 })
  await sitDown(page)
  await expect(inView(page, "I’m ready")).toBeInViewport({ ratio: 1 })
  await pressAwake(page, "I’m ready")
  for (const name of ["Agree", "Pass", "Disagree", "3 more minutes"])
    await expect(inView(page, name)).toBeInViewport({ ratio: 1 })
  expect(await isWhole()).toBe(true)
})

test.describe("with a keyboard", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("M opens it, the arrows change the time, and only at the end A, S and D answer", async ({ page }) => {
    await page.goto("/t/animals?show=all")
    const [first, second, third] = [0, 1, 2].map((n) => rows(page).nth(n)) as [Locator, Locator, Locator]
    await first.waitFor()
    await page.keyboard.press("j")
    await expect(second).toHaveAttribute("data-current")
    const words = await wordsOf(second)
    await page.keyboard.press("m")
    await expect(view(page)).toHaveAccessibleName(words)
    await expect(circle(page)).toBeFocused()
    await page.keyboard.press("ArrowUp")
    await expectTime(page, "4 minutes")
    await page.keyboard.press("End")
    await expectTime(page, "30 minutes")
    await page.keyboard.press("ArrowRight")
    await expectTime(page, "30 minutes")
    await page.keyboard.press("Home")
    await expectTime(page, "1 minute")
    // Nothing else is there for now.
    for (const key of ["a", "j", "z", "Backspace", "?", "ControlOrMeta+k"]) await page.keyboard.press(key)
    await expect(view(page)).toHaveCount(1)
    await expect(view(page)).toHaveAttribute("data-stage", "before")
    await page.keyboard.press("Enter")
    await expect(view(page)).toContainText("1 minute left")
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("d")
    await expectTime(page, "1 minute")
    await page.keyboard.press("Tab")
    await expect(inView(page, "I’m ready")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(circle(page)).toBeFocused()
    await page.keyboard.press("Shift+D")
    await expect(view(page)).toHaveCount(0)
    await expect(button(second, "Disagree")).toHaveAttribute("aria-pressed", "true")
    await expect(second.getByRole("button", { name: "How much you care: a lot" })).toBeVisible()
    await expect(third).toHaveAttribute("data-current")
    await expect(first).not.toHaveAttribute("data-answered")
  })

  test("Esc leaves everything as it was, also what you were searching for", async ({ page }) => {
    await page.goto("/t/schools")
    await rows(page).first().waitFor()
    await page.keyboard.press("/")
    const field = page.getByRole("searchbox")
    await expect(field).toBeFocused()
    await page.keyboard.type("school")
    await expect(rows(page).first()).toHaveAttribute("data-current")
    await page.keyboard.press("Enter")
    await expect(rows(page).first().getByRole("heading").getByRole("link")).toBeFocused()
    const found = await idsOf(rows(page))
    await page.keyboard.press("m")
    await expect(view(page)).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(view(page)).toHaveCount(0)
    await expect(field).toHaveValue("school")
    expect(await idsOf(rows(page))).toEqual(found)
    await page.keyboard.press("j")
    await expect(rows(page).nth(1)).toHaveAttribute("data-current")
    await page.keyboard.press("a")
    await expect(rows(page).nth(1)).toHaveAttribute("data-answered")
  })

  test("the command menu has it too", async ({ page }) => {
    await page.goto("/q/family-3")
    await page.getByRole("article").waitFor()
    await page.keyboard.press("ControlOrMeta+k")
    await page.getByRole("combobox").fill("meditate")
    await page.keyboard.press("Enter")
    await expect(circle(page)).toBeFocused()
    await expect(view(page)).toHaveCount(1)
    await page.keyboard.press("Enter")
    await expect(view(page)).toContainText("3 minutes left")
    await page.keyboard.press("Escape")
    await expect(view(page)).toHaveCount(0)
    await expect(page).toHaveURL("/q/family-3")
  })
})

test.describe("signed out", () => {
  test.use({ visitor: true })

  test("anybody can sit with a question, and signs in when they answer", async ({ page }) => {
    await page.goto("/t/honesty")
    const first = rows(page).first()
    await press(sign(first))
    await sitDown(page)
    await pressAwake(page, "I’m ready")
    await look(page)
    await press(inView(page, "Agree"))
    const sheet = page.getByRole("dialog", { name: "Sign in to answer" })
    await expect(sheet).toContainText("You agree")
    await expect(view(page)).toHaveCount(1)
    await look(page)
    await press(sheet.getByRole("button", { name: "Close" }))
    await expect(view(page)).toHaveCount(0)
    await expect(first).not.toHaveAttribute("data-answered")
    await expect(page).toHaveURL("/t/honesty")
  })
})

test("with less motion it is all the same", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.goto("/t/wildlife?show=all")
  const first = rows(page).first()
  await reach(first)
  const hand = await hold(sign(first).locator(".seed"))
  await hand.to(-40, 60)
  await expect(page.locator(".how-long")).toHaveText("3 minutes")
  await hand.letGo()
  await expect(view(page)).toContainText("3 minutes left")
  await look(page)
  await pressAwake(page, "I’m ready")
  await look(page)
  await press(inView(page, "Agree"))
  await expect(view(page)).toHaveCount(0)
  await expect(question(page, (await idsOf(first))[0]!)).toHaveAttribute("data-answered")
  await still(page)
})
