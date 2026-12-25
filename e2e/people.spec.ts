import { readFileSync } from "node:fs"
import { expect, type Locator, type Page } from "@playwright/test"
import type { CircleResponse, Profile } from "../shared/people.ts"
import {
  type Choice,
  PROTOCOL,
  PROTOCOL_HEADER,
  type PushRequest,
  type SyncResponse,
  type VoteRow,
  WHO_HEADER,
} from "../shared/protocol.ts"
import type { Somebody } from "../tests/bluesky.ts"
import { handleOf, type SignedIn } from "../tests/helpers.ts"
import {
  type Answer,
  button,
  choose,
  enter,
  idsOf,
  installed,
  look,
  middle,
  newAccount,
  press,
  question,
  reach,
  review,
  rows,
  still,
  tally,
  test,
  translate,
} from "./helpers.ts"

// Each test keeps to topics of its own, because several of them share a server. And each makes its own people:
// what the site says about somebody depends on everything that they and the people around them have said.

test.use({ visitor: true })

let address = ""
let people: Somebody[]
test.beforeEach(({ site, bluesky }) => {
  address = site
  people = bluesky.people
})

interface Friend extends SignedIn {
  name: string
  handle: string
}

/** Somebody with an account and a name. */
function meet(name: string, about: Partial<Somebody> = {}): Friend {
  const account = newAccount({ name, ...about })
  return { ...account, name, handle: about.handle ?? handleOf(account.did) }
}
const meetAll = <const T extends string[]>(...names: T) => names.map((name) => meet(name)) as { [K in keyof T]: Friend }

/** Lets somebody follow others on Bluesky. The server only hears of it when they come here. */
function follow(who: SignedIn, ...whom: SignedIn[]): void {
  const somebody = people.find(({ did }) => did === who.did)!
  somebody.follows = [...(somebody.follows ?? []), ...whom.map(({ did }) => did)]
}

/** Asks the server something in somebody's name, or tells it something, as their own browser would. */
async function as<T>({ ready, who, cookie }: SignedIn, path: string, body?: unknown): Promise<T> {
  await ready
  const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), [WHO_HEADER]: who, cookie, "content-type": "application/json" }
  const init = body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) }
  const response = await fetch(`${address}/api/${path}`, init)
  expect(response.status, path).toBe(200)
  return (await response.json()) as T
}

/** Lets people come here once. Only then does the server find out what they are called, and whom they follow. */
async function arrive(...people: SignedIn[]): Promise<void> {
  const isKnown = async (somebody: SignedIn) => {
    const { ready, cursor } = await as<CircleResponse>(somebody, "circle?since=0")
    return ready && cursor > 0
  }
  await Promise.all(people.map((each) => expect.poll(() => isKnown(each)).toBe(true)))
}

const NOTHING = { epoch: null, since: 0, votesSince: 0, votes: [], questions: [] } satisfies PushRequest

/** What somebody thinks about some questions. */
type Opinions = Record<string, Choice>
const all = (ids: string[], choice: Choice): Opinions => Object.fromEntries(ids.map((id) => [id, choice]))

async function say(who: SignedIn, opinions: Opinions): Promise<void> {
  const votes = Object.entries(opinions).map(([id, choice]): VoteRow => [id, choice, Date.now(), 0, false])
  await as<SyncResponse>(who, "push", { ...NOTHING, votes } satisfies PushRequest)
}

/** Lets somebody ask a question. It is approved at once. */
async function ask(who: SignedIn, body: string, topicId: string): Promise<string> {
  const id = `u_${crypto.randomUUID().replaceAll("-", "")}`
  const questions = [{ id, topicId, body, createdAt: Date.now() }]
  await as<SyncResponse>(who, "push", { ...NOTHING, questions } satisfies PushRequest)
  await review(id, { action: "publish", body, topicId })
  return id
}

const areas = JSON.parse(readFileSync(new URL("../seed/questions.json", import.meta.url), "utf8")) as {
  topics: { id: string; questions: { id: string }[] }[]
}[]
/** The starter questions of a topic. */
const idsIn = (topicId: string): string[] =>
  areas
    .flatMap(({ topics }) => topics)
    .find(({ id }) => id === topicId)!
    .questions.map(({ id }) => id)

/** From a question in a list to its own page, once the list has come to rest. */
async function visit(row: Locator): Promise<void> {
  const page = row.page()
  await still(page)
  await reach(row)
  await look(page)
  await press(row.getByRole("heading").getByRole("link"))
}

/** One of the four pages that can be reached from everywhere. "You" also says how much you have answered. */
const tab = (page: Page, name: string): Locator =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${name}( · |$)`) })

/** Goes to Bluesky and back, from a page that asks who you are. */
async function signInAs({ handle }: Friend, page: Page): Promise<void> {
  await press(main(page).getByRole("button", { name: "Sign in with Bluesky" }))
  await page.getByRole("dialog").getByRole("button", { name: "Continue with Bluesky" }).click()
  await page.getByRole("button", { name: `Authorize as ${handle}` }).click()
}

const menu = (page: Page): Locator => page.getByRole("combobox", { name: "Search questions, topics and people" })
/** What Enter does there. */
const picked = (page: Page): Locator => page.getByRole("option", { selected: true })

test("after your answer you see who is with you, in numbers, and before it nothing gives that away", async ({
  page,
  context,
}) => {
  const me = meet("Mia Maple")
  const others = meetAll("Ann Alder", "Ben Birch", "Cleo Cedar", "Dan Dogwood", "Eve Elder", "Fay Fir", "Sam Sequoia")
  // Ben is in both groups, and nobody here knows Sam.
  const [ann, ben, cleo, dan, eve, fay, sam] = others
  follow(me, ann, ben, dan, fay)
  for (const each of [ben, cleo, eve]) follow(each, me)
  await arrive(me, ...others)
  const [first, second, third] = idsIn("food-health") as [string, string, string]
  await Promise.all([
    say(ann, { [first]: 1 }),
    say(ben, { [first]: 1, [second]: 0 }),
    say(cleo, { [first]: -1, [second]: 1 }),
    // He passes, and Eve has not answered anything.
    say(dan, { [first]: 0, [third]: 0 }),
    say(fay, { [first]: -1 }),
    say(sam, { [first]: -1, [second]: 1, [third]: 1 }),
  ])

  await enter(context, me)
  await page.goto("/t/food-health?show=all")
  const line = (id: string) => question(page, id).locator(".with > span")
  // Once this is here, so is everything else about them. Without that, there would be nothing to give away yet.
  await choose(question(page, second), "Disagree")
  await expect(line(second)).toHaveText(["With you:", "0 of 1 followers"])
  const result = /%|with you|you follow|followers/i
  for (const id of [first, third]) await expect(question(page, id)).not.toContainText(result)

  await visit(question(page, first))
  const article = page.getByRole("article")
  await expect(article).toContainText("Answer to see where everyone else stands.")
  await expect(article).not.toContainText(result)
  await press(button(article, "Agree"))
  const groups = page.getByRole("region", { name: "People around you" }).locator("> div")
  await expect(groups).toHaveText([
    /^People you follow\s*2 of 3 with you\s*2 agree\s*1 disagree$/,
    /^Your followers\s*1 of 2 with you\s*1 agree\s*1 disagree$/,
  ])
  const agreeing = (group: Locator) =>
    group.locator(".sum > span").evaluateAll((parts) => {
      const [agree = 0, disagree = 0] = parts.map((part) => part.getBoundingClientRect().width)
      return agree / (agree + disagree)
    })
  expect(await agreeing(groups.nth(0))).toBeCloseTo(2 / 3, 1)
  expect(await agreeing(groups.nth(1))).toBeCloseTo(1 / 2, 1)
  // It says how many and never who.
  for (const { name, handle } of others) {
    await expect(article).not.toContainText(name)
    await expect(article).not.toContainText(handle)
  }

  // Whoever passes has taken no side that anybody could be on.
  await press(button(article, "Pass"))
  await expect(groups).toHaveText([
    /^People you follow\s*2 agree\s*1 disagree$/,
    /^Your followers\s*1 agree\s*1 disagree$/,
  ])
  await page.goBack()
  await expect(line(first)).toHaveText(["Agree:", "2 of 3 you follow", "1 of 2 followers"])
  await still(page)
  await look(page)
  await press(button(question(page, first), "Disagree"))
  await expect(line(first)).toHaveText(["With you:", "1 of 3 you follow", "1 of 2 followers"])

  // Sam agrees and Dan has passed. You hear neither what a stranger says, nor that somebody has passed.
  await still(page)
  await choose(question(page, third), "Agree")
  await expect(button(question(page, third), "Agree")).toHaveAttribute("aria-pressed", "true")
  await expect(line(third)).toHaveCount(0)
  await visit(question(page, third))
  await expect(groups).toHaveText([
    /^People you follow\s*None of them has answered this yet\.$/,
    /^Your followers\s*None of them has answered this yet\.$/,
  ])
})

/** The page itself. For a moment after you have left one, a copy of what was there still fades beside it. */
const main = (page: Page): Locator => page.getByRole("main")

/** Those on the People page, from top to bottom. */
const neighbors = (page: Page): Locator => main(page).getByRole("list", { name: "People" }).getByRole("link")
/** What somebody sees who reads a line from left to right. Not all of it is there on a phone. */
const says = (...parts: string[]): RegExp => new RegExp(parts.join("[^]*"))
const expectPeople = (page: Page, lines: RegExp[]): Promise<void> =>
  expect(neighbors(page)).toHaveText(lines, { useInnerText: true })

const group = (page: Page, name: "All" | "Following" | "Followers"): Locator =>
  page.getByRole("navigation", { name: "Who" }).getByRole("link", { name, exact: true })

/** In which order they come: a menu on a phone, and two tabs where there is more room. */
type Order = "Most alike" | "Most different"
const orderMenu = (page: Page): Locator => page.locator("label", { hasText: "Order" }).getByRole("combobox")
const orderTabs = (page: Page): Locator => page.getByRole("navigation", { name: "Order" })
async function putInOrder(page: Page, order: Order): Promise<void> {
  if (await orderMenu(page).isVisible()) await orderMenu(page).selectOption(order)
  else await orderTabs(page).getByRole("link", { name: order }).click()
}
async function expectOrder(page: Page, order: Order): Promise<void> {
  if (await orderMenu(page).isVisible()) await expect(orderMenu(page).locator("option:checked")).toHaveText(order)
  else await expect(orderTabs(page).locator("[aria-current]")).toHaveText(order)
}

/** Whose page it is. On a wide screen, the bar at the top says so as well. */
const whose = (page: Page): Locator => main(page).locator('h1[data-shared^="u/"]')
/** How much you agree, in large figures at the top of somebody's page. */
const matching = (page: Page): Locator => main(page).locator(".share .value").first()

test("the People page says who around you is here, and how much you agree with each of them", async ({
  page,
  context,
}) => {
  const me = meet("Mia Maple")
  const others = meetAll("Ann Alder", "Ben Birch", "Cleo Cedar", "Dan Dogwood", "Eve Elder", "Sam Sequoia")
  const [ann, ben, cleo, dan, eve, sam] = others
  const fay = meet("Fay Fir", { blocks: [me.did] })
  // Nobody knows Sam, Fay blocks you, and the last one has never been here.
  follow(me, ann, ben, dan, fay, { did: "did:plc:nevernevernevernevernever" } as SignedIn)
  for (const each of [ann, cleo, eve]) follow(each, me)
  await arrive(me, fay, ...others)
  const ids = [...idsIn("lab-viruses"), ...idsIn("aging")]
  const [ten, twelve] = [ids.slice(0, 10), ids.slice(0, 12)]
  const [passed, unanswered] = ids.slice(12) as [string, string]
  await Promise.all([
    // Of twelve questions, she says the same about nine. The other two of hers are no questions you share.
    say(ann, { ...all(twelve, 1), ...all(twelve.slice(9), -1), [passed]: 1, [unanswered]: 1 }),
    say(ben, all(ten, 1)),
    say(cleo, all(ten, -1)),
    // Nine, because he has passed on the tenth, and you on another one.
    say(dan, { ...all(ten.slice(0, 9), 1), [ten[9]!]: 0, [passed]: 1, [unanswered]: 1 }),
    say(sam, all(ids, 1)),
    say(fay, all(ids, 1)),
  ])

  // One short of ten with everybody. So there is no percentage, but the reason why.
  await say(me, all(ten.slice(0, 9), 1))
  await enter(context, me)
  await page.goto("/people")
  const reason = page.getByText(
    "Once you both have taken a side on the same 10 questions, you’ll see how much you agree.",
  )
  await expectPeople(page, [
    says("Ann Alder", "You follow each other", "Too early to say"),
    says("Ben Birch", "You follow them", "Too early to say"),
    says("Cleo Cedar", "Follows you", "Too early to say"),
    says("Dan Dogwood", "You follow them", "Too early to say"),
    says("Eve Elder", "Follows you", "Too early to say"),
  ])
  await expect(reason).toBeVisible()
  await expect(neighbors(page).filter({ hasText: "%" })).toHaveCount(0)

  // Everybody starts with two for and two against, so that nobody is a perfect match after ten lucky ones.
  await say(me, { ...all(twelve, 1), [passed]: 0 })
  const lines = {
    ben: says("Ben Birch", "You follow them", "10 questions", "86%"), // (10 + 2) / (10 + 4)
    ann: says("Ann Alder", "You follow each other", "12 questions", "69%"), // (9 + 2) / (12 + 4)
    cleo: says("Cleo Cedar", "Follows you", "10 questions", "14%"), // (0 + 2) / (10 + 4)
    dan: says("Dan Dogwood", "You follow them", "Too early to say"),
    eve: says("Eve Elder", "Follows you", "Too early to say"),
  }
  await page.reload()
  await expectPeople(page, [lines.ben, lines.ann, lines.cleo, lines.dan, lines.eve])
  await expect(reason).toHaveCount(0)
  await expectOrder(page, "Most alike")

  await putInOrder(page, "Most different")
  await expect(page).toHaveURL("/people?order=different")
  await expectPeople(page, [lines.cleo, lines.ann, lines.ben, lines.dan, lines.eve])
  await group(page, "Followers").click()
  await expect(page).toHaveURL("/people?who=followers&order=different")
  await expectPeople(page, [lines.cleo, lines.ann, lines.eve])
  await page.reload()
  await expectPeople(page, [lines.cleo, lines.ann, lines.eve])
  await expect(group(page, "Followers")).toHaveAttribute("aria-current", "true")
  await expectOrder(page, "Most different")
  await group(page, "Following").click()
  await putInOrder(page, "Most alike")
  await expect(page).toHaveURL("/people?who=following")
  await expectPeople(page, [lines.ben, lines.ann, lines.dan])

  // Her page says the same about the two of you.
  await still(page)
  await press(neighbors(page).filter({ hasText: ann.name }))
  await expect(page).toHaveURL(`/u/${ann.did}`)
  await expect(whose(page)).toHaveText(ann.name)
  await expect(matching(page)).toHaveText("69%")
  await expect(main(page)).toContainText("Of 12 questions where both of you took a side")
  await page.goBack()
  await expectPeople(page, [lines.ben, lines.ann, lines.dan])
  await group(page, "All").click()
  await expect(page).toHaveURL("/people")
  await expect(tab(page, "People")).toHaveAttribute("aria-current", "page")
})

test("back from somebody's page, you are where you were among the people", async ({ page, context, isMobile }) => {
  const me = meet("Mia Maple")
  // They have no names, so nothing about them changes while you look.
  const crowd = Array.from({ length: 30 }, () => newAccount())
  follow(me, ...crowd)
  await arrive(me)
  await enter(context, me)
  await page.goto("/people")
  await expect(neighbors(page)).toHaveCount(crowd.length)
  const place = () => page.evaluate(() => scrollY)

  if (isMobile) {
    const somebody = neighbors(page).nth(20)
    const to = (await somebody.getAttribute("href"))!
    await somebody.scrollIntoViewIfNeeded()
    await still(page)
    const before = await place()
    expect(before).toBeGreaterThan(200)
    await press(somebody)
    await expect(page).toHaveURL(to)
    await expect(whose(page)).toBeVisible()
    expect(await place()).toBe(0)
    await look(page)
    await press(page.getByRole("button", { name: "Back" }))
    await expect(page).toHaveURL("/people")
    await expect(neighbors(page)).toHaveCount(crowd.length)
    await expect.poll(place).toBe(before)
    return
  }

  // Whoever wants to go that far holds the key down.
  for (let i = 0; i < 21; i++) await page.keyboard.down("j")
  await page.keyboard.up("j")
  const somebody = neighbors(page).nth(20)
  const to = (await somebody.getAttribute("href"))!
  await expect(somebody).toBeFocused()
  await still(page)
  const before = await place()
  expect(before).toBeGreaterThan(200)
  for (const goBack of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(to)
    await expect(whose(page)).toBeVisible()
    expect(await place()).toBe(0)
    await goBack()
    await expect(page).toHaveURL("/people")
    await expect(somebody).toBeFocused()
    await expect.poll(place).toBe(before)
  }
  // The keys go on from there.
  await page.keyboard.press("k")
  await expect(neighbors(page).nth(19)).toBeFocused()
})

test("whoever is the first one here can invite others, and finds them here once they have come", async ({
  page,
  context,
  site,
}) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  follow(ann, me)
  await enter(context, me)
  // A phone hands an address to another app, and a computer keeps it until you paste it somewhere.
  await page.addInitScript(() => {
    const passOn = async (url = "") => {
      document.documentElement.dataset.passedOn = url
    }
    Object.defineProperty(navigator, "share", { value: ({ url }: ShareData) => passOn(url) })
    Object.defineProperty(navigator, "clipboard", { value: { writeText: passOn } })
  })
  await page.goto("/people")
  const nobody = main(page).getByRole("status")
  // The server has yet to hear from Bluesky whom you follow, and until then nobody can tell.
  await expect(nobody).toContainText("You’re the first one here", { timeout: 15_000 })
  await press(nobody.getByRole("button", { name: "Invite somebody" }))
  await expect(page.locator("html")).toHaveAttribute("data-passed-on", `${site}/`)

  await arrive(ann)
  await page.reload()
  await expectPeople(page, [says("Ann Alder", "Follows you", "Too early to say")])
  await expect(nobody).toHaveCount(0)
  await press(group(page, "Following"))
  await expect(main(page)).toContainText("Nobody you follow is here yet.")
  await expect(neighbors(page)).toHaveCount(0)
})

const list = (page: Page, title: string): Locator =>
  main(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 2, name: title }) })
const heading = (list: Locator): Locator => list.getByRole("heading", { level: 2 })
const idsInList = async (list: Locator): Promise<string[]> => (await idsOf(list.locator(".question-row"))).sort()

test("somebody's page says how much you agree, where you do and where you don't", async ({ page, context }) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  follow(me, ann)
  follow(ann, me)
  await arrive(me, ann)
  const ids = [...idsIn("care"), ...idsIn("university")]
  const [same, different] = [ids.slice(0, 9), ids.slice(9, 12)]
  const [passedByMe, passedByHer, new1, new2] = ids.slice(12) as [string, string, string, string]
  await say(ann, { ...all(same, 1), ...all(different, -1), [passedByMe]: 1, [passedByHer]: 0, [new1]: -1, [new2]: 1 })
  await say(me, { ...all([...same, ...different], 1), [passedByMe]: 0, [passedByHer]: 1 })
  await enter(context, me)
  await page.goto(`/u/${ann.did}`)

  await expect(whose(page)).toHaveText(ann.name)
  await expect(main(page)).toContainText(`@${ann.handle}· You follow each other`)
  // (9 + 2) / (12 + 4)
  await expect(matching(page)).toHaveText("69%")
  const sentence = (both: number, same: number) =>
    `match. Of ${both} questions where both of you took a side, you’re on the same one in ${same}.`
  await expect(main(page)).toContainText(sentence(12, 9))

  const [differ, others, agree] = ["Where you differ", "What else Ann has answered", "Where you agree"].map((title) =>
    list(page, title),
  ) as [Locator, Locator, Locator]
  await expect(heading(differ)).toHaveText("Where you differ3")
  expect(await idsInList(differ)).toEqual([...different].sort())
  for (const id of different) await expect(question(page, id)).toContainText("Ann disagrees")
  await expect(heading(others)).toHaveText("What else Ann has answered3")
  await expect(others).toContainText("Answer, and you’ll see what Ann says.")
  expect(await idsInList(others)).toEqual([passedByMe, new1, new2].sort())
  for (const id of [new1, new2]) await expect(question(page, id)).not.toContainText("Ann")
  await expect(heading(agree)).toHaveText("Where you agree9")
  await agree.getByRole("button", { name: "Show all 9" }).click()
  await expect(agree.locator(".question-row")).toHaveCount(9)
  expect(await idsInList(agree)).toEqual([...same].sort())
  for (const id of same) await expect(question(page, id)).toContainText("Ann agrees")
  // That she has passed on something is not to be seen.
  await expect(question(page, passedByHer)).toHaveCount(0)

  // One more that you have in common: (10 + 2) / (13 + 4)
  await choose(question(page, new1), "Disagree")
  await expect(question(page, new1)).toContainText("Ann disagrees")
  await expect(matching(page)).toHaveText("71%")
  await expect(main(page)).toContainText(sentence(13, 10))
  // It stays where it is while you look at it.
  expect(await idsInList(others)).toEqual([passedByMe, new1, new2].sort())

  // From here to a question, and back to the same place.
  const last = (await idsOf(agree.locator(".question-row"))).at(-1)!
  const words = question(page, last).getByRole("heading").getByRole("link")
  // It may be too far away to be drawn. Safari's own way for tests does nothing then, and does not say so.
  await words.evaluate((it) => it.scrollIntoView({ block: "center" }))
  await still(page)
  const [text, before] = [(await words.textContent())!, await middle(words)]
  await press(words)
  await expect(page).toHaveURL(`/q/${last}`)
  await expect(page.getByRole("article").getByRole("heading", { level: 1 })).toHaveText(text)
  await page.goBack()
  await expect(page).toHaveURL(`/u/${ann.did}`)
  await expect.poll(async () => Math.abs((await middle(words)) - before)).toBeLessThan(1)

  // The next time it is among those where you agree.
  await page.reload()
  await expect(heading(agree)).toHaveText("Where you agree10")
  await expect(heading(others)).toHaveText("What else Ann has answered2")
})

test("nobody can tell what somebody has passed on, or when they said something", async ({ page, context }) => {
  const [me, ann, ben] = meetAll("Mia Maple", "Ann Alder", "Ben Birch")
  await arrive(me, ann, ben)
  const [passed, ...said] = idsIn("childhood") as [string, ...string[]]
  // They say the same, one of them from the first question to the last, and the other the other way round.
  for (const id of said) await say(ann, { [id]: 1 })
  for (const id of said.toReversed()) await say(ben, { [id]: 1 })
  await say(ann, { [passed]: 0 })
  const [hers, his] = await Promise.all([ann, ben].map(({ did }) => as<Profile>(me, `people/${did}`)))
  const { did, handle, name } = ann
  expect(hers).toEqual({
    person: { did, handle, name, avatar: null },
    following: false,
    follower: false,
    answers: expect.any(Array),
  })
  expect(Object.fromEntries(hers!.answers)).toEqual(all(said, 1))
  expect(hers!.answers).toEqual(his!.answers)

  // It is the same page that she sees of herself.
  await enter(context, ann)
  await page.goto("/you")
  await press(page.getByRole("link", { name: "Public page" }))
  await expect(page).toHaveURL(`/u/${ann.did}`)
  await expect(whose(page)).toHaveText(ann.name)
  await expect(page.getByText("This is what others see of you")).toBeVisible()
  const own = list(page, "What you’ve said")
  await expect(heading(own)).toHaveText(`What you’ve said${said.length}`)
  expect(await idsInList(own)).toEqual([...said].sort())
  await expect(question(page, passed)).toHaveCount(0)
  await look(page)
  await press(page.getByRole("link", { name: "Back to your page" }))
  await expect(page).toHaveURL("/you")
})

test("an address that belongs to nobody says so, and so does that of somebody who has blocked you", async ({
  page,
  context,
}) => {
  const me = meet("Mia Maple")
  const fay = meet("Fay Fir", { blocks: [me.did] })
  await arrive(me, fay)
  await enter(context, me)
  for (const did of ["did:plc:nevernevernevernevernever", "nonsense", "%00", fay.did]) {
    await page.goto(`/u/${did}`)
    await expect(page.getByRole("heading", { name: "This person isn’t here" }), did).toBeVisible()
    await expect(main(page)).not.toContainText(/Fay|%/)
    await expect(page.getByRole("link", { name: "See all questions" })).toBeVisible()
  }
})

/** What a question says about itself on its own page, next to one of the answers. */
const counts = (article: Locator, name: Answer, count: number): Promise<void> =>
  expect(button(article, name)).toHaveText(new RegExp(`% ${name} ${count} answers?$`))
const takesBack = (page: Page): Locator => page.getByRole("button", { name: "Take back my answer" })
/** What you have said about a question, if anything. A result that goes still fades for a moment beside the new one. */
const expectAnswer = (within: Locator, name: Answer | null): Promise<void> =>
  expect(within.locator(".answer[aria-pressed=true]")).toHaveText(
    name ? [new RegExp(`% ${name}( \\d+ answers?)?$`)] : [],
  )

test("an answer that you take back counts nowhere, and the question is open again", async ({
  page,
  context,
  browser,
}) => {
  const [id] = idsIn("life-skills") as [string]
  const [agree, pass, disagree] = (await tally(id)) as [number, number, number]
  // Somebody else has the question open, and sees the numbers because she has answered.
  const other = await browser.newPage()
  await enter(other.context())
  await other.goto(`/q/${id}`)
  const there = other.getByRole("article")
  await press(button(there, "Agree"))
  await expect.poll(() => tally(id)).toEqual([agree + 1, pass, disagree])

  await enter(context)
  await page.goto("/t/life-skills?show=all")
  await choose(question(page, id), "Disagree")
  await expect(question(page, id)).toContainText("%")
  await expect(tab(page, "You")).toHaveAccessibleName("You · 1")
  await counts(there, "Disagree", disagree + 1)
  expect(await tally(id)).toEqual([agree + 1, pass, disagree + 1])

  await visit(question(page, id))
  const here = page.getByRole("article")
  await expect(here).toContainText("Nobody you follow on Bluesky, and none of your followers, is on Cohere yet.")
  await expect(here).not.toContainText("Answer to see where everyone else stands.")
  await press(takesBack(page))
  await expect(page.locator("[aria-live]")).toHaveText("Your answer is taken back.")
  await expect(here).toContainText("Answer to see where everyone else stands.")
  await expect(takesBack(page)).toHaveCount(0)
  await expect(here).not.toContainText(/%|on Cohere yet/)
  await expectAnswer(here, null)
  await expect(here.getByRole("group").getByRole("button")).toHaveText(["Agree", "Pass", "Disagree"])
  await counts(there, "Disagree", disagree)
  expect(await tally(id)).toEqual([agree + 1, pass, disagree])
  await expect(tab(page, "You")).toHaveAccessibleName("You")

  // It is as if you had never answered it, here and after a reload.
  await page.goBack()
  const isOpen = async () => {
    await expect(question(page, id)).toBeVisible()
    await expect(question(page, id)).not.toHaveAttribute("data-answered")
    await expect(question(page, id)).not.toContainText("%")
  }
  await isOpen()
  await page.reload()
  await isOpen()
  // And you can answer it again.
  await choose(question(page, id), "Agree")
  await expectAnswer(question(page, id), "Agree")
  await counts(there, "Agree", agree + 2)
  expect(await tally(id)).toEqual([agree + 2, pass, disagree])
})

test.describe("with a keyboard", () => {
  test.skip(({ isMobile }) => isMobile, "phones have none")

  test("Cmd+Z or Ctrl+Z undoes your last answer, and a changed mind is what it was before", async ({
    page,
    context,
  }) => {
    await enter(context)
    await page.goto("/t/rules-of-war?show=all")
    const [first, second] = (await idsOf(rows(page))) as [string, string]
    const said = (id: string, name: Answer) => expectAnswer(question(page, id), name)
    const isOpen = async (id: string) => {
      await expectAnswer(question(page, id), null)
      await expect(question(page, id)).toHaveAttribute("data-current")
      await expect(question(page, id).getByRole("heading").getByRole("link")).toBeFocused()
    }
    const before = [await tally(first), await tally(second)]

    await page.keyboard.press("a")
    await said(first, "Agree")
    await page.keyboard.press("d")
    await said(second, "Disagree")
    // One after the other, the last one first.
    await page.keyboard.press("ControlOrMeta+z")
    await isOpen(second)
    await said(first, "Agree")
    await page.keyboard.press("ControlOrMeta+z")
    await isOpen(first)
    await expect.poll(async () => [await tally(first), await tally(second)]).toEqual(before)
    // With nothing left to undo, nothing happens.
    await page.keyboard.press("ControlOrMeta+z")
    await isOpen(first)

    await page.keyboard.press("a")
    await said(first, "Agree")
    await page.keyboard.press("z")
    await expect(question(page, first)).toHaveAttribute("data-current")
    await page.keyboard.press("d")
    await said(first, "Disagree")
    await page.keyboard.press("ControlOrMeta+z")
    await said(first, "Agree")
    const [agree, ...others] = before[0]!
    await expect.poll(() => tally(first)).toEqual([agree! + 1, ...others])

    // Where you type, those keys are about what you have typed.
    await page.keyboard.press("/")
    await expect(page.getByRole("searchbox")).toBeFocused()
    await page.keyboard.type("war")
    await page.keyboard.press("ControlOrMeta+z")
    await page.keyboard.press("Escape")
    await expect(page.getByRole("searchbox")).toHaveCount(0)
    await said(first, "Agree")
  })

  test("the command menu takes back an answer, if there is one", async ({ page, context }) => {
    await enter(context)
    await page.goto("/t/rival-powers?show=all")
    const [first, second] = (await idsOf(rows(page))) as [string, string]
    await page.keyboard.press("a")
    await expectAnswer(question(page, first), "Agree")
    await expect(question(page, second)).toHaveAttribute("data-current")

    // It is about the question you are on, and that one is not answered yet.
    await page.keyboard.press("ControlOrMeta+k")
    await expect(menu(page)).toBeFocused()
    await page.keyboard.type("take back")
    await expect(page.getByRole("option", { name: "Ask “take back”" })).toBeVisible()
    await expect(page.getByRole("option", { name: "Take back my answer" })).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(menu(page)).toHaveCount(0)
    await page.keyboard.press("k")
    await expect(question(page, first)).toHaveAttribute("data-current")
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("take back")
    await expect(picked(page)).toHaveText("Take back my answer")
    await page.keyboard.press("Enter")
    await expect(menu(page)).toHaveCount(0)
    await expectAnswer(question(page, first), null)

    // Your last answer, on whichever question you are now.
    await page.keyboard.press("d")
    await expectAnswer(question(page, first), "Disagree")
    await expect(question(page, second)).toHaveAttribute("data-current")
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("undo")
    await expect(picked(page)).toHaveText(/^Undo your last answer/)
    await page.keyboard.press("Enter")
    await expect(menu(page)).toHaveCount(0)
    await expectAnswer(question(page, first), null)
    await expect(question(page, first)).toHaveAttribute("data-current")
  })

  test("the command menu finds people by their name and by their handle, and G then P shows them all", async ({
    page,
    context,
  }) => {
    const me = meet("Mia Maple")
    // Handles are unique, and this one has nothing to do with her name.
    const ben = meet("Ben Birch", { handle: `owlwatcher-${me.did.slice(-8)}.test` })
    const [ann, sam] = meetAll("Ann Alder", "Sam Sequoia")
    follow(me, ann, ben)
    await arrive(me, ann, ben, sam)
    const ids = [...idsIn("global-fairness"), ...idsIn("pandemics")].slice(0, 10)
    await Promise.all([me, ben].map((each) => say(each, all(ids, 1))))
    await enter(context, me)
    await page.goto("/topics")
    await expect(tab(page, "Topics")).toHaveAttribute("aria-current", "page")
    const find = async (text: string) => {
      await page.keyboard.press("ControlOrMeta+k")
      await expect(menu(page)).toBeFocused()
      await page.keyboard.type(text)
    }
    const goTo = async ({ did, name }: Friend) => {
      await page.keyboard.press("Enter")
      await expect(menu(page)).toHaveCount(0)
      await expect(page).toHaveURL(`/u/${did}`)
      await expect(whose(page)).toHaveText(name)
    }

    await find("ben bir")
    await expect(picked(page)).toHaveText(/Ben Birch86% match$/)
    await expect(page.getByRole("group", { name: "People" }).getByRole("option")).toHaveCount(1)
    await goTo(ben)
    // With too little in common there is no percentage, so it says how you know her.
    await find("alder")
    await expect(picked(page)).toHaveText(/Ann AlderYou follow them$/)
    await goTo(ann)
    await find("owlwatch")
    await expect(picked(page)).toHaveText(/Ben Birch86% match$/)
    await goTo(ben)
    // Nobody finds a stranger that way.
    await find("sequoia")
    await expect(page.getByRole("option", { name: "Ask “sequoia”" })).toBeVisible()
    await expect(page.getByRole("group", { name: "People" })).toHaveCount(0)
    await expect(page.getByRole("option").filter({ hasText: sam.name })).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(menu(page)).toHaveCount(0)

    await page.keyboard.press("g")
    await page.keyboard.press("p")
    await expect(page).toHaveURL("/people")
    await expect(neighbors(page)).toHaveCount(2)
  })
})

test("a question says who asked it, and leads to them", async ({ page, context }, testInfo) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  // Bluesky shows him only to people who are signed in, and we go by that.
  const shy = meet("Shy Sequoia")
  people.find(({ did }) => did === shy.did)!.labels = [{ src: shy.did, val: "!no-unauthenticated" }]
  await arrive(me, ann, shy)
  const which = `${testInfo.project.name} ${testInfo.repeatEachIndex}`
  const hers = await ask(ann, `Lunch at school number ${which} should be free`, "hunger-poverty")
  const his = await ask(shy, `Dinner at school number ${which} should be free`, "hunger-poverty")
  const [ours] = idsIn("hunger-poverty") as [string]

  await enter(context, me)
  await page.goto(`/q/${hers}`)
  const asked = page.getByRole("article").getByRole("link", { name: /^Asked by/ })
  await expect(asked).toHaveText(/Asked by Ann Alder$/)
  await press(asked)
  await expect(page).toHaveURL(`/u/${ann.did}`)
  await expect(whose(page)).toHaveText(ann.name)
  await expect(main(page)).toContainText(`@${ann.handle}`)
  await expect(main(page)).toContainText("Ann hasn’t agreed or disagreed with anything yet.")
  await page.goBack()
  await expect(asked).toBeVisible()

  for (const id of [ours, his]) {
    await page.goto(`/q/${id}`)
    await expect(button(page.getByRole("article"), "Agree")).toBeVisible()
    await expect(asked).toHaveCount(0)
    await expect(main(page)).not.toContainText(shy.name)
  }
})

test("without a connection you still see the people you have seen, and the others once it is back", async ({
  page,
  context,
}) => {
  const [me, ann, ben] = meetAll("Mia Maple", "Ann Alder", "Ben Birch")
  follow(me, ann, ben)
  await arrive(me, ann, ben)
  const ids = idsIn("foreign-aid")
  await Promise.all([me, ann].map((each) => say(each, all(ids, 1))))
  await say(ben, all(ids.slice(0, 1), -1))
  // (10 + 2) / (10 + 4)
  const lines = [says("Ann Alder", "10 questions", "86%"), says("Ben Birch", "Too early to say")]
  await enter(context, me)
  await page.goto("/people")
  await expectPeople(page, lines)
  await installed(page)
  const visitPage = async ({ did, name }: Friend) => {
    await still(page)
    await press(neighbors(page).filter({ hasText: name }))
    await expect(page).toHaveURL(`/u/${did}`)
  }
  const goBack = async () => {
    await look(page)
    await page.goBack()
    await expectPeople(page, lines)
  }
  await visitPage(ann)
  await expect(matching(page)).toHaveText("86%")
  await goBack()

  await context.setOffline(true)
  await visitPage(ann)
  await expect(matching(page)).toHaveText("86%")
  await expect(heading(list(page, "Where you agree"))).toHaveText("Where you agree10")
  await goBack()
  await visitPage(ben)
  await expect(main(page).getByRole("heading", { name: "Can’t reach Cohere" })).toBeVisible()
  await expect(main(page)).toContainText("This will load once you’re back online.")

  // A new window does not know who is around. But next to the questions, what they say is there from the last visit.
  const other = await context.newPage()
  await other.goto(`/q/${ids[0]}`)
  await expect(other.getByRole("region", { name: "People around you" })).toContainText("1 of 2 with you")
  await other.goto("/people")
  await expect(main(other)).toContainText("Can’t reach Cohere")
  await expect(main(other)).toContainText("They will show up as soon as you’re back online.")

  // And so it is, without anybody doing anything.
  await context.setOffline(false)
  await expect(whose(page)).toHaveText(ben.name, { timeout: 20_000 })
  await expect(neighbors(other)).toHaveCount(2, { timeout: 20_000 })
  await expectPeople(other, lines)
})

test("what could not be fetched is there a little later, although the connection was never gone", async ({
  page,
  context,
  bluesky,
}) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  follow(me, ann)
  await arrive(me, ann)
  await enter(context, me)
  // One request gets lost, as on the way from one network to another, and everything after it arrives.
  await page.addInitScript(() => {
    const { fetch } = window
    let isLost = false
    window.fetch = (path, init) => {
      if (isLost || path !== "/api/people") return fetch(path, init)
      isLost = true
      return Promise.reject(new TypeError("Load failed"))
    }
  })
  await page.goto("/topics")
  const hasHeard = () => performance.getEntriesByType("resource").some(({ name }) => name.includes("/api/circle"))
  await expect.poll(() => page.evaluate(hasHeard)).toBe(true)
  await press(tab(page, "People"))
  await expect(main(page)).toContainText("This is taking a while")
  await expect(neighbors(page)).toHaveCount(1, { timeout: 15_000 })
  await expectPeople(page, [says("Ann Alder", "You follow them")])

  // As long as Bluesky does not say whether one of you has blocked the other, we do not show you to each other.
  bluesky.trouble = () => 503
  await still(page)
  await press(neighbors(page))
  await expect(main(page)).toContainText("This is taking a while")
  bluesky.trouble = null
  await expect(whose(page)).toHaveText(ann.name, { timeout: 15_000 })
})

test("whoever has a connection is not told that they have none", async ({ page, context, bluesky }) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  await arrive(me, ann)
  await enter(context, me)
  bluesky.trouble = () => 503
  await page.goto(`/u/${ann.did}`)
  await expect(main(page).getByRole("heading", { level: 1 })).toHaveText("This is taking a while")
  await expect(page.locator("body")).not.toContainText(/Can’t reach Cohere|back online|Not found/)
  bluesky.trouble = null
  await expect(whose(page)).toHaveText(ann.name, { timeout: 15_000 })
})

test("signed out you are asked to sign in, and then somebody's page has everything that you came for", async ({
  page,
}) => {
  const [me, ann] = meetAll("Mia Maple", "Ann Alder")
  await arrive(me, ann)
  const ids = idsIn("identity")
  await say(me, all(ids, 1))
  await say(ann, { ...all(ids, 1), ...all(ids.slice(5), -1) })
  for (const [path, title] of [
    ["/people", "See who you agree with"],
    ["/you", "See where you stand"],
    [`/u/${ann.did}`, "See how much you agree"],
  ] as const) {
    await page.goto(path)
    await expect(main(page)).toContainText(title)
    await expect(main(page).getByRole("button", { name: "Sign in with Bluesky" })).toBeVisible()
    await expect(page.locator("body")).not.toContainText(ann.name)
    await expect(page.locator("body")).not.toContainText(ann.handle)
  }

  // From now on the browser has every page already, and no server puts the questions into it. So on the first visit
  // with a name, what Ann thinks can be here before the questions are. Here it always is.
  await installed(page)
  await page.addInitScript(() => {
    const { fetch } = window
    let isKnown = () => {}
    const known = new Promise<void>((done) => {
      isKnown = done
    })
    window.fetch = async (path, init) => {
      if (String(path).startsWith("/api/sync")) await known
      const response = await fetch(path, init)
      if (String(path).startsWith("/api/people/")) isKnown()
      return response
    }
  })
  await signInAs(me, page)
  await expect(page).toHaveURL(`/u/${ann.did}`)
  await expect(whose(page)).toHaveText(ann.name)
  await expect(main(page)).toContainText(
    "You have 7 questions in common so far. After 3 more, you’ll see how well you match.",
  )
  await expect(heading(list(page, "Where you differ"))).toHaveText("Where you differ2")
  await expect(heading(list(page, "Where you agree"))).toHaveText("Where you agree5")
})

/** What reaches beyond the edge of the screen, where nobody could see or touch it. */
const beyondEdge = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const { scrollWidth, clientWidth } = document.documentElement
    const parts = document.querySelectorAll(
      "header :is(a, button), main :is(a, button, h1, h2, h3, p, span, img, svg), nav :is(a, span)",
    )
    const out = [...parts].filter((part) => {
      // The way to a topic can be pushed aside with a finger.
      if (part.closest(".no-scrollbar")) return false
      const { left, right, width } = part.getBoundingClientRect()
      return width > 0 && (left < -1 || right > clientWidth + 1)
    })
    const page = scrollWidth > clientWidth + 1 ? [`The page is ${scrollWidth} wide instead of ${clientWidth}`] : []
    return [...page, ...out.map((part) => part.outerHTML.slice(0, 120))]
  })
/** Whether a name can be read to its end, and nothing of it had to make room for something else. */
const isWhole = (name: Locator): Promise<boolean> =>
  name.evaluate(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth + 1)
/** The answers whose only word had to be broken in two. */
const broken = (page: Page): Promise<string[]> =>
  main(page)
    .locator(".word")
    .evaluateAll((words) =>
      words.flatMap((word) => {
        const range = document.createRange()
        range.selectNodeContents(word)
        return range.getClientRects().length > 1 ? [word.textContent] : []
      }),
    )

for (const [what, width, size] of [
  ["on a small phone", 360, 100],
  ["zoomed in to 200%", 206, 100],
  ["with text at twice the size", 390, 200],
] as const) {
  test(`${what}, people with the longest names still fit, and you can read who everybody is`, async ({
    page,
    context,
  }, testInfo) => {
    // As long as Bluesky lets a name be, in many words and in a single one. A handle can be longer still.
    const word = "rindfleischetikettierung"
    const handle = `${word}${word}.${crypto.randomUUID()}.${"donaudampfschifffahrt".repeat(2)}.example`
    const me = meet("Mia Maple")
    const ann = meet("Ann Alder")
    const wordy = meet("Professor Emerita Wilhelmina Featherstonehaugh of Cholmondeley I")
    const single = meet("Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbea", { handle })
    follow(me, wordy, single)
    for (const each of [ann, wordy, single]) follow(each, me)
    await arrive(me, ann, wordy, single)
    const ids = [...idsIn("women-men"), ...idsIn("young-people")]
    const text = `Should everybody have a ${word}${word}? ${what}, ${testInfo.project.name} ${testInfo.repeatEachIndex}`
    const asked = await ask(single, text, "women-men")
    await Promise.all([
      say(me, { ...all(ids, 1), [asked]: 1 }),
      say(ann, { ...all(ids.slice(0, 3), 1), [asked]: 1 }),
      say(wordy, { ...all(ids, 1), [asked]: -1 }),
      say(single, { ...all(ids, -1), ...all(ids.slice(0, 5), 1), [asked]: 1 }),
    ])

    await page.setViewportSize({ width, height: 760 })
    const open = async (path: string, isThere: string | RegExp) => {
      await page.goto(path)
      await page.addStyleTag({ content: `html { font-size: ${size}% }` })
      await expect(main(page)).toContainText(isThere)
      // What is on the page takes a moment to grow along with its text.
      await expect.poll(() => beyondEdge(page), path).toEqual([])
    }
    await open("/people", "See who you agree with")
    await open("/you", "See where you stand")
    await open(`/u/${ann.did}`, "See how much you agree")
    await enter(context, me)
    await open(`/u/${wordy.did}`, "Professor disagrees")
    await open(`/u/${single.did}`, `${single.name} disagrees`)
    await expect(main(page)).toContainText(handle)
    await open(`/u/${ann.did}`, "Ann agrees")
    expect(await isWhole(whose(page))).toBe(true)
    await open(`/u/${me.did}`, "This is what others see of you")
    await open(`/q/${asked}`, "2 of 3 with you")
    await expect(main(page)).toContainText(`Asked by ${single.name}`)
    await expect.poll(() => broken(page)).toEqual([])
    await open("/t/women-men?show=answered", /With you:.+you follow.+followers/)
    await expect.poll(() => broken(page)).toEqual([])
    await open("/you", me.name)
    await open("/privacy", "What others can see")
    await expect(main(page).getByRole("link", { name: "write to us" })).toHaveAttribute("href", /^mailto:.+@/)
    await open("/u/did:plc:nobody", "This person isn’t here")
    await open("/people", "Too early to say")
    expect(await isWhole(neighbors(page).getByText(ann.name, { exact: true }))).toBe(true)

    // And it can all be used.
    await press(group(page, "Following"))
    await expect(neighbors(page)).toHaveCount(2)
    await putInOrder(page, "Most different")
    await expect(neighbors(page).first()).toContainText(single.name)
    await expect.poll(() => beyondEdge(page)).toEqual([])
    await look(page)
    await press(neighbors(page).first())
    await expect(whose(page)).toHaveText(single.name)
  })
}

test("in a page that the browser translates, names and numbers still change", async ({ page, isMobile }, testInfo) => {
  const [me, ann, ben, cleo] = meetAll("Mia Maple", "Ann Alder", "Ben Birch", "Cleo Cedar")
  follow(me, ann, ben)
  for (const each of [ben, cleo]) follow(each, me)
  await arrive(me, ann, ben, cleo)
  const ids = [...idsIn("cooperation"), ...idsIn("dating")].slice(0, 12)
  const [tenth, eleventh, last] = ids.slice(9) as [string, string, string]
  await Promise.all([
    say(me, all(ids.slice(0, 9), 1)),
    say(ann, { ...all(ids, 1), [eleventh]: -1 }),
    say(ben, all(ids.slice(0, 10), -1)),
    say(cleo, { [last]: 1 }),
  ])
  await translate(page)

  // The browser has the page itself already, and so there is a moment in which it does not know what you are called.
  await page.goto("/people")
  await installed(page)
  await signInAs(me, page)
  await expect(tab(page, "You")).toHaveText(/^MM/)
  await expect(tab(page, "You")).toHaveAccessibleName("You · 9")

  await page.goto(`/q/${last}`)
  const article = page.getByRole("article")
  const groups = page.getByRole("region", { name: "People around you" }).locator("> div")
  await press(button(article, "Agree"))
  await expect(groups).toHaveText([/^People you follow\s*1 of 1 with you/, /^Your followers\s*1 of 1 with you/])
  await look(page)
  await press(button(article, "Disagree"))
  await expect(groups).toHaveText([/^People you follow\s*0 of 1 with you/, /^Your followers\s*0 of 1 with you/])
  await expect(tab(page, "You")).toHaveAccessibleName("You · 10")
  await look(page)
  await press(takesBack(page))
  await expect(groups).toHaveCount(0)
  await expect(takesBack(page)).toHaveCount(0)
  await expect(article).toContainText("Answer to see where everyone else stands.")
  await expect(tab(page, "You")).toHaveAccessibleName("You · 9")

  await page.goto(`/u/${ann.did}`)
  await expect(whose(page)).toHaveText(ann.name)
  await expect(main(page)).toContainText("You have 9 questions in common so far. After 1 more, you’ll see")
  await choose(question(page, tenth), "Agree")
  await expect(question(page, tenth)).toContainText("Ann agrees")
  // (10 + 2) / (10 + 4)
  await expect(matching(page)).toHaveText("86%")
  await expect(main(page)).not.toContainText("in common so far")
  await still(page)
  await choose(question(page, eleventh), "Disagree")
  await expect(question(page, eleventh)).toContainText("Ann disagrees")
  // (11 + 2) / (11 + 4)
  await expect(matching(page)).toHaveText("87%")
  await still(page)
  await choose(question(page, eleventh), "Agree")
  // (10 + 2) / (11 + 4)
  await expect(matching(page)).toHaveText("80%")
  await expect(main(page)).toContainText("Of 11 questions where both of you took a side, you’re on the same one in 10.")

  // Among all the others, she is where she belongs by now. Nobody has to wait for that.
  await press(tab(page, "People"))
  const [hers, his] = [
    says("Ann Alder", "You follow them", "11 questions", "80%"),
    says("Ben Birch", "You follow each other", "10 questions", "14%"),
  ]
  await expectPeople(page, [hers, his, says("Cleo Cedar", "Follows you", "Too early to say")])
  await putInOrder(page, "Most different")
  await expectPeople(page, [his, hers, says("Cleo Cedar")])
  await press(group(page, "Following"))
  await expectPeople(page, [his, hers])
  if (isMobile) await expect(orderMenu(page).locator("+ span")).toHaveText("Most different")
  await still(page)
  await press(neighbors(page).filter({ hasText: ben.name }))
  await expect(whose(page)).toHaveText(ben.name)
  await expect(matching(page)).toHaveText("14%")

  // Once you agree with him on one more, it is one less with her.
  await still(page)
  const [any] = (await idsOf(list(page, "Where you differ").locator(".question-row"))) as [string]
  await choose(question(page, any), "Disagree")
  // (1 + 2) / (10 + 4)
  await expect(matching(page)).toHaveText("21%")
  await page.goBack()
  await expectPeople(page, [
    says("Ben Birch", "10 questions", "21%"),
    // (9 + 2) / (11 + 4)
    says("Ann Alder", "11 questions", "73%"),
  ])

  // Nobody else sees a question of yours yet, but you can say what you think.
  await page.goto("/ask?topic=dating")
  const which = `${testInfo.project.name} ${testInfo.repeatEachIndex}`
  await page.getByLabel("Your question").fill(`Would you go to dance number ${which} on your own?`)
  await page.getByRole("button", { name: "Send it in" }).click()
  await expect(main(page)).toContainText("You can answer it already.")
  await look(page)
  await press(button(article, "Agree"))
  await expectAnswer(article, "Agree")
  await expect(main(page)).not.toContainText("You can answer it already.")
})
