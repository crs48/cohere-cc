import { expect, type Page } from "@playwright/test"
import { PROTOCOL, PROTOCOL_HEADER } from "../shared/protocol.ts"
import { newDid } from "../tests/helpers.ts"
import { choose, idsOf, installed, rows, tally, test } from "./helpers.ts"

test.use({ visitor: true })

/** Leaves for Bluesky, the way a button on the page does it. */
const leave = (page: Page) =>
  page.evaluate(
    async (headers) => {
      const body = JSON.stringify({ back: location.pathname, agreed: "test" })
      const response = await fetch("/api/signin", { method: "POST", headers, body })
      location.assign(((await response.json()) as { url: string }).url)
    },
    { [PROTOCOL_HEADER]: String(PROTOCOL), "content-type": "application/json" },
  )
/** Who is signed in, going by the cookie that the page can read. */
const who = async (page: Page) => (await page.context().cookies()).find(({ name }) => name === "cohere_who")?.value

test("somebody comes from Bluesky, and what they answer is theirs", async ({ page, site, bluesky }) => {
  const did = newDid()
  bluesky.people.push({ did, handle: `${did.slice(-8)}.test` })
  await page.goto("/topics")
  await installed(page)

  await leave(page)
  await page.getByRole("button", { name: "Deny access" }).click()
  await expect(page).toHaveURL(`${site}/topics?signin=cancelled`)
  expect(await who(page)).toBeUndefined()

  await leave(page)
  await page.getByRole("button", { name: `Authorize as ${did.slice(-8)}.test` }).click()
  await expect(page).toHaveURL(`${site}/topics`)
  expect(decodeURIComponent((await who(page))!)).toMatch(new RegExp(`^${did}#\\d+$`))

  await page.goto("/")
  const [id] = (await idsOf(rows(page))) as [string]
  const before = await tally(id)
  await choose(rows(page).first(), "Agree")
  await expect.poll(() => tally(id)).toEqual([before[0]! + 1, before[1], before[2]])
})
