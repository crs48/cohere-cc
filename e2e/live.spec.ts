import { expect, type Page } from "@playwright/test"
import { button, idsOf, installed, question, rows, tally, test } from "./helpers.ts"

/**
 * Two people use the live site, and every answer they give is deleted again.
 * Start it on GitHub under Actions, Live, or from here:
 *
 *   LIVE_URL=https://cohere-cc.up.railway.app npm run e2e
 */

// A topic for each device, because they run at the same time.
const TOPICS: Record<string, string> = { iphone: "friendship", android: "space", desktop: "aging" }

test("two people use the site and leave nothing behind", async ({ page, browser }, testInfo) => {
  test.setTimeout(90_000)
  const topic = `/t/${TOPICS[testInfo.project.name]}`
  const other = await browser.newPage()
  const before = new Map<string, number[]>()
  /** What these two have added to each question, on top of what other people have answered. */
  const added = () =>
    Promise.all(
      [...before].map(async ([id, counts]) => (await tally(id)).map((count, i) => count - counts[i]!).join(" ")),
    )
  const answer = async (who: Page, id: string, name: "Agree" | "Pass" | "Disagree") => {
    await button(question(who, id), name).click()
    await expect(button(question(who, id), name)).toHaveAttribute("aria-pressed", "true")
    await expect(who.locator("html[data-gliding]")).toHaveCount(0)
  }

  try {
    await test.step("a first visit shows questions", async () => {
      await page.goto("/", { waitUntil: "commit" })
      await expect(rows(page).first()).toBeVisible()
    })

    await page.goto(topic)
    await other.goto(topic)
    const [first, second, third, last] = (await idsOf(rows(page))) as [string, string, string, string]
    for (const id of [first, second, third, last]) before.set(id, await tally(id))

    await test.step("three answers reach the server", async () => {
      await answer(page, first, "Agree")
      await answer(page, second, "Disagree")
      await answer(page, third, "Pass")
      await expect.poll(added).toEqual(["1 0 0", "0 0 1", "0 1 0", "0 0 0"])
    })

    await test.step("somebody else's answer arrives by itself", async () => {
      const alone = await question(page, first).innerText()
      await answer(other, first, "Disagree")
      await expect(question(page, first)).not.toHaveText(alone, { useInnerText: true })
    })

    await test.step("after a reload the answers are still there", async () => {
      await page.reload()
      await expect(question(page, last)).toBeVisible()
      await expect(question(page, first)).toHaveCount(0)
      await page.goto(`${topic}?show=answered`)
      await expect(rows(page)).toHaveCount(3)
    })

    await installed(page)
    await page.context().setOffline(true)
    await test.step("without a connection it opens and takes an answer", async () => {
      await page.goto(topic)
      await answer(page, last, "Agree")
      await expect(page.getByText("Offline.")).toBeVisible()
    })
    await page.context().setOffline(false)
    await test.step("the answer is sent once there is a connection", async () => {
      await expect.poll(added, { timeout: 20_000 }).toEqual(["1 0 1", "0 0 1", "0 1 0", "1 0 0"])
    })

    await test.step("deleting all answers", async () => {
      await page.goto("/you")
      await page.getByRole("button", { name: "Delete all my answers" }).click()
      await page.getByRole("button", { name: "Delete", exact: true }).click()
      await expect(page).toHaveURL("/")
      await expect.poll(added).toEqual(["0 0 1", "0 0 0", "0 0 0", "0 0 0"])
    })
  } finally {
    // Whatever went wrong, no test answers stay on the site, nor are any sent later.
    for (const each of [page, other]) {
      await each.goto("about:blank")
      await each.context().setOffline(false)
      await each.request.delete("/api/me", { headers: { "x-cohere-protocol": "1" } })
    }
    expect.soft(await added()).toEqual([...before].map(() => "0 0 0"))
  }
})
