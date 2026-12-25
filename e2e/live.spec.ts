import { expect } from "@playwright/test"
import { idsOf, installed, question, rows, test } from "./helpers.ts"

/**
 * A visit to the live site. Nobody signs in, because that takes a real account on Bluesky, so
 * nothing is answered and nothing is left behind.
 * Start it on GitHub under Actions, Live, or from here:
 *
 *   LIVE_URL=https://cohere-cc.up.railway.app npm run e2e
 */

// A topic for each device, because they run at the same time.
const TOPICS: Record<string, string> = { iphone: "friendship", android: "space", desktop: "aging" }

test("a visitor can read everything, with a connection and without", async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const topic = `/t/${TOPICS[testInfo.project.name]}`

  await test.step("a first visit shows questions", async () => {
    await page.goto("/", { waitUntil: "commit" })
    await expect(rows(page).first()).toBeVisible()
  })

  await page.goto(topic)
  const [first] = (await idsOf(rows(page))) as [string]
  await test.step("a question has a page of its own", async () => {
    const text = (await question(page, first).getByRole("heading").textContent())!
    await page.goto(`/q/${first}`)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(text)
  })

  await installed(page)
  await page.context().setOffline(true)
  await test.step("without a connection it opens all the same", async () => {
    await page.goto(topic)
    await expect(question(page, first)).toBeVisible()
    await expect(page.getByText("Offline", { exact: true })).toBeVisible()
  })
  await page.context().setOffline(false)
  await test.step("and it notices when there is one again", async () => {
    await expect(page.getByText("Offline", { exact: true })).toBeHidden({ timeout: 20_000 })
  })

  // This is as far as it goes without an account. Bluesky has looked at who we say we are by then.
  await test.step("Bluesky lets people sign in here", async () => {
    // Its page is enough. What that page loads and does is none of our business.
    await page.route("https://bsky.social/@atproto/**", (route) => route.abort())
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Continue with Bluesky" }).click()
    await expect(page).toHaveURL(/^https:\/\/bsky\.social\/oauth\/authorize\?/, { timeout: 20_000 })
  })
})
