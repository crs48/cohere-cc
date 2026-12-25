import assert from "node:assert/strict"
import { describe, test } from "node:test"
import type { Question, StatsRow, Topic } from "../shared/protocol.ts"
import { arrange, childrenOf, lookingFor, similar, trail, type Wanted } from "../src/lib/arrange.ts"
import { coherence, formatCount, percent, plural, shareOf, shares, withMajority } from "../src/lib/numbers.ts"
import { countTopics, summarize } from "../src/lib/summary.ts"
import { Store, type Vote } from "../src/sync/store.ts"

const topic = (id: string, parentId: string | null, position = 0): Topic => ({
  id,
  parentId,
  name: `Topic ${id}`,
  description: "",
  position,
})
const question = (id: string, topicId: string, body: string, createdAt = 0): Question => ({
  id,
  topicId,
  body,
  createdAt,
})
const vote = (questionId: string): Vote => ({ questionId, choice: 1, at: 1, counted: 1, dirty: false })

function fixture(): Store {
  const store = new Store()
  store.hydrate({
    topics: [topic("tech", null, 2), topic("ai", "tech", 1), topic("chips", "ai"), topic("food", null, 1)],
    questions: [
      question("q1", "ai", "Should artists be paid when AI learns from them?", 1),
      question("q2", "chips", "Is a café a good place for a party?", 4),
      question("q3", "food", "Is cereal soup?", 3),
      question("q4", "food", "Should tips be part of the price?", 2),
    ],
    stats: [
      ["q1", 1, 0, 0, 9, 1, null, null],
      ["q2", 5, 5, 0, 1, 1, null, null],
      ["q3", 3, 0, 0, null, 1, null, null],
      ["q4", 0, 0, 0, null, 0, null, null],
    ] satisfies StatsRow[],
    votes: [vote("q3")],
    asked: [],
    meta: null,
    who: null,
  })
  return store
}
const everything: Wanted = { topicId: null, sort: "popular", show: "all", search: "", seed: 1 }

describe("lists", () => {
  const store = fixture()
  const list = (wanted: Partial<Wanted>) => arrange(store, { ...everything, ...wanted }).ids

  test("sort by popular, trending and new", () => {
    assert.deepEqual(list({}), ["q2", "q3", "q1", "q4"])
    assert.deepEqual(list({ sort: "trending" }), ["q1", "q2", "q3", "q4"])
    assert.deepEqual(list({ sort: "new" }), ["q2", "q3", "q4", "q1"])
  })
  test("trending is what gets more answers than usual, not what always gets many", () => {
    const own = fixture()
    // Both numbers are answers: those from the last day or two, and all there ever were.
    const has = (id: string, lately: number, all: number) =>
      own.stats.set(id, [id, all, 0, 0, 300 + Math.log2(lately), 1, null, null])
    has("q1", 150, 1000)
    has("q2", 25, 30)
    has("q3", 1, 1)
    assert.deepEqual(arrange(own, { ...everything, sort: "trending" }).ids, ["q2", "q1", "q3", "q4"])
  })
  test("only what you have not answered, or only what you have", () => {
    assert.deepEqual(list({ show: "unanswered" }), ["q2", "q1", "q4"])
    assert.deepEqual(list({ show: "answered" }), ["q3"])
  })
  test("only what you want to come back to, whatever you have answered, and wherever that is", () => {
    const own = fixture()
    const marked = (wanted: Partial<Wanted> = {}) => arrange(own, { ...everything, show: "revisit", ...wanted }).ids
    assert.deepEqual(marked(), [])
    // There is nothing to come back to before there is an answer.
    own.mark("q2", { revisit: true }, 5)
    assert.deepEqual(marked(), [])
    own.answer("q2", 0, 6)
    own.answer("q4", 1, 7)
    for (const id of ["q2", "q3", "q4"]) own.mark(id, { revisit: true }, 8)
    own.mark("q3", { care: 1 }, 9)
    assert.deepEqual(marked(), ["q2", "q3", "q4"])
    assert.deepEqual(marked({ topicId: "food" }), ["q3", "q4"])
    assert.deepEqual(marked({ search: "soup" }), ["q3"])
    // It stays when somebody changes their mind, and goes when they take their answer back.
    own.answer("q3", -1, 10)
    own.answer("q2", null, 10)
    own.mark("q4", { revisit: false }, 10)
    assert.deepEqual(marked(), ["q3"])
  })
  test("the question somebody comes back to is in its place, though they answered it long ago", () => {
    assert.deepEqual(list({ show: "unanswered", also: "q3" }), ["q2", "q3", "q1", "q4"])
    assert.deepEqual(list({ show: "unanswered", topicId: "chips", also: "q3" }), ["q2"])
  })
  test("an answer that you have taken back is none, wherever they are counted", () => {
    const own = fixture()
    own.answer("q2", -1, 2)
    const counts = () => [
      own.answered,
      arrange(own, { ...everything, show: "answered" }).ids,
      arrange(own, { ...everything, show: "unanswered" }).ids,
      countTopics(own).byTopic.get("tech"),
      summarize(own).all.answered,
    ]
    assert.deepEqual(counts(), [2, ["q2", "q3"], ["q1", "q4"], { questions: 2, answered: 1 }, 2])
    own.answer("q2", null, 3)
    assert.deepEqual(counts(), [1, ["q3"], ["q2", "q1", "q4"], { questions: 2, answered: 0 }, 1])
  })
  test("a topic includes everything below it", () => {
    assert.deepEqual(list({ topicId: "tech" }), ["q2", "q1"])
    assert.deepEqual(list({ topicId: "chips" }), ["q2"])
  })
  test("the starter questions and what visitors have asked are two sets", () => {
    const own = fixture()
    own.questions.set("u_1", question("u_1", "chips", "Do visitors like chips?", 5))
    own.questions.set("u_2", question("u_2", "food", "Is a visitor always hungry?", 0))
    const from = (wanted: Partial<Wanted>) => arrange(own, { ...everything, sort: "new", ...wanted }).ids
    assert.deepEqual(from({}), ["u_1", "q2", "q3", "q4", "q1", "u_2"])
    assert.deepEqual(from({ from: "visitors" }), ["u_1", "u_2"])
    assert.deepEqual(from({ from: "starter" }), ["q2", "q3", "q4", "q1"])
    assert.deepEqual(from({ from: "visitors", topicId: "tech" }), ["u_1"])
    assert.deepEqual(from({ from: "visitors", search: "hungry" }), ["u_2"])
    assert.deepEqual(from({ from: "starter", search: "visitor" }), [])
  })
  test("search looks at the start of words, in questions and topic names, and forgives accents", () => {
    assert.deepEqual(list({ search: "art" }), ["q1"])
    assert.deepEqual(list({ search: "CAFE party" }), ["q2"])
    assert.deepEqual(list({ search: "food" }), ["q3", "q4"])
    assert.deepEqual(list({ search: "  " }), ["q2", "q3", "q1", "q4"])
    assert.deepEqual(list({ search: "nothing like it" }), [])
  })
  test("search knows the forms of a word and what a topic is about, and settles for the best there is", () => {
    const store = new Store()
    store.hydrate({
      ...{ stats: [], votes: [], asked: [], meta: null, who: null },
      topics: [
        { ...topic("fairness", null), description: "Crime, prison, and who deserves a second chance" },
        { ...topic("streets", null), description: "Traffic, and getting from here to there" },
        topic("nature", null),
      ],
      questions: [
        question("fines", "fairness", "The rich should pay higher fines.", 1),
        question("prison", "fairness", "A prison should feel like a prison."),
        question("care", "streets", "Even strangers care about each other."),
        question("cars", "streets", "City centers are better without cars."),
        question("voting", "streets", "Voting should be a duty."),
        question("park", "nature", "Every city needs a park."),
      ],
    })
    const find = (search: string, wanted: Partial<Wanted> = {}) =>
      arrange(store, { ...everything, ...wanted, search }).ids
    // What a question says counts more than what its topic is about, unless you ask for the newest.
    assert.deepEqual(find("prisons"), ["prison", "fines"])
    assert.deepEqual(find("prisons", { sort: "trending" }), ["prison", "fines"])
    assert.deepEqual(find("prisons", { sort: "new" }), ["fines", "prison"])
    assert.deepEqual(find("electric cars"), ["cars"])
    assert.deepEqual(find("why is there so much traffic in my city"), ["cars"])
    assert.deepEqual(find("neighbours and strangers"), ["care"])
    for (const form of ["vote", "votes", "voted", "voting"]) assert.deepEqual(find(form), ["voting"], form)
    assert.deepEqual(find("country road take me home to the cars"), [], "too little in common")
    assert.deepEqual(find("evening"), [])

    store.answer("cars", 1, 1)
    assert.deepEqual(find("city cars", { show: "answered" }), ["cars"])
    assert.deepEqual(find("city cars", { show: "unanswered" }), [], "not just any city")

    // It says so if what it found only comes close.
    const isClose = (search: string, wanted: Partial<Wanted> = {}) =>
      arrange(store, { ...everything, ...wanted, search }).close
    assert.equal(isClose("electric cars"), true)
    assert.equal(isClose("the cars in our cities"), false)
    assert.equal(isClose("electric cars", { show: "unanswered" }), false, "nothing found, so nothing is close")
    assert.equal(isClose("evening"), false)
    assert.equal(isClose(""), false)
  })
  test("search copes with how people write", () => {
    const store = new Store()
    store.hydrate({
      ...{ stats: [], votes: [], asked: [], meta: null, who: null },
      topics: [topic("any", null)],
      questions: [
        question("health", "any", "Healthcare should be free."),
        question("care", "any", "Nobody should have to care for a parent alone."),
        question("pets", "any", "A pet belongs in the bedroom."),
        question("lies", "any", "A small lie does no harm."),
        question("work", "any", "Four days of work a week are enough."),
        question("speed", "any", "Speeding should cost you your license."),
        question("homework", "any", "Homework is bad for kids."),
        question("vaccine", "any", "Whether to take a vaccine is your own choice."),
        question("creative", "any", "Creativity cannot be taught."),
        question("hero", "any", "Every firefighter is a hero."),
        question("policy", "any", "A foreign policy needs patience."),
      ],
    })
    const find = (search: string) => arrange(store, { ...everything, search }).ids
    assert.deepEqual(find("health care"), ["health"])
    assert.deepEqual(find("health-care"), ["health"])
    assert.deepEqual(find("home work"), ["homework"])
    assert.deepEqual(find("a pet’s bed"), ["pets"])
    assert.deepEqual(find("is it ever okay to lie"), ["lies"])
    assert.deepEqual(find("kids shouldn't have homework"), ["homework"])
    assert.deepEqual(find("kids don’t need homework"), ["homework"])
    assert.deepEqual(find("speed limit"), ["speed"])
    assert.deepEqual(find("mandatory vaccination"), ["vaccine"])
    assert.deepEqual(find("vaccinated"), ["vaccine"])
    assert.deepEqual(find("creative"), ["creative"])
    assert.deepEqual(find("heroes"), ["hero"])
    assert.deepEqual(find("police"), [], "that has nothing to do with a policy")
    assert.deepEqual(find("four"), ["work"], "not everything that says “for”")
    // The next word has only just begun.
    assert.deepEqual(find("four days w"), ["work"])
    assert.deepEqual(find("e-bikes"), [], "not everything that begins with an e")
  })
  test("what was found shows why", () => {
    const marked = (search: string, word: string) => word.slice(0, lookingFor(search)(word))
    assert.equal(marked("vacc", "Vaccines"), "Vacc")
    assert.equal(marked("vaccinated", "vaccine"), "vaccine")
    assert.equal(marked("health care", "healthcare"), "healthcare")
    assert.equal(marked("kids", "kid"), "kid")
    assert.equal(marked("neighbor", "neighbor’s"), "neighbor")
    assert.equal(marked("cafe", "café"), "café")
    assert.equal(marked("is it ever okay to lie", "is"), "")
    assert.equal(marked("art", "party"), "")
    assert.equal(marked("", "party"), "")
  })
  test("a shuffle is repeatable, complete and different each time", () => {
    const big = new Store()
    big.hydrate({
      ...{ topics: [], stats: [], votes: [], asked: [], meta: null, who: null },
      questions: Array.from({ length: 200 }, (_, i) => question(`q${i}`, "ai", `Number ${i}?`)),
    })
    const shuffle = (seed: number) => arrange(big, { ...everything, sort: "shuffle", seed }).ids
    assert.deepEqual(shuffle(5), shuffle(5))
    assert.notDeepEqual(shuffle(5), shuffle(6))
    assert.equal(new Set(shuffle(5)).size, 200)
    // Every question gets its turn at the top half, not just some.
    const early = new Map<string, number>()
    for (let seed = 0; seed < 200; seed++)
      for (const id of shuffle(seed).slice(0, 100)) early.set(id, (early.get(id) ?? 0) + 1)
    assert.equal(early.size, 200)
    assert.ok(Math.min(...early.values()) > 60 && Math.max(...early.values()) < 140, "evenly spread")
  })
  test("breadcrumbs and the order of topics", () => {
    assert.deepEqual(
      trail(store.topics, "chips").map((t) => t.id),
      ["tech", "ai", "chips"],
    )
    assert.deepEqual(trail(store.topics, "gone"), [])
    assert.deepEqual(
      childrenOf(store.topics, null).map((t) => t.id),
      ["food", "tech"],
    )
  })
  test("similar questions turn up while somebody types", () => {
    const all = [...store.questions.values()]
    assert.deepEqual(
      similar(all, "is cereal a soup").map((q) => q.id),
      ["q3"],
    )
    assert.deepEqual(
      similar(all, "Should tipping be banned").map((q) => q.id),
      [],
    )
    assert.deepEqual(
      similar(all, "Tipping should not be part of prices").map((q) => q.id),
      ["q4"],
    )
    assert.deepEqual(similar(all, "is it"), [])
  })
  test("the rarer a word, the more it says about what is similar", () => {
    const everyday = Array.from({ length: 30 }, (_, i) =>
      question(`c${i}`, "any", `Cities should spend more on project number${i}.`),
    )
    const all = [
      ...everyday,
      question("fireworks", "any", "Fireworks are not worth what they cost our cities."),
      question("doctors", "any", "AI will be a better doctor than people are."),
    ]
    const found = (text: string) => similar(all, text).map(({ id }) => id)
    assert.deepEqual(found("Cities should spend less on fireworks"), ["fireworks"])
    assert.deepEqual(found("Doctors should use AI"), ["doctors"], "short, but it says a lot")
  })
})

describe("numbers", () => {
  const tally = (agree: number, pass: number, disagree: number) => ({
    agree,
    pass,
    disagree,
    total: agree + pass + disagree,
  })

  test("percentages always add up to 100", () => {
    assert.deepEqual(shares(tally(1, 1, 1)), { agree: 34, pass: 33, disagree: 33 })
    assert.deepEqual(shares(tally(5, 2, 3)), { agree: 50, pass: 20, disagree: 30 })
    assert.deepEqual(shares(tally(0, 0, 0)), { agree: 0, pass: 0, disagree: 0 })
    for (let i = 0; i < 2000; i++) {
      const counts = tally(i % 7, (i * 13) % 31, (i * 7) % 101)
      const { agree, pass, disagree } = shares(counts)
      // Less than one of them counts as nothing here, and more than 99 as all.
      const whole = [agree, pass, disagree].map((share) => (share < 1 ? 0 : Math.ceil(share)))
      assert.equal(whole[0]! + whole[1]! + whole[2]!, counts.total === 0 ? 0 : 100)
      assert.ok(Math.min(agree, pass, disagree) >= 0)
    }
  })
  test("nobody gets lost in a percentage", () => {
    const said = (agree: number, pass: number, disagree: number) =>
      Object.values(shares(tally(agree, pass, disagree))).map(percent)
    assert.deepEqual(said(2, 1, 997), ["<1%", "<1%", ">99%"])
    assert.deepEqual(said(0, 1, 999), ["0%", "<1%", ">99%"])
    assert.deepEqual(said(0, 0, 1000), ["0%", "0%", "100%"])
    assert.deepEqual(said(1, 0, 149), ["1%", "0%", "99%"])
    assert.equal(percent(shareOf(199 / 200)), ">99%")
    assert.equal(percent(shareOf(1 / 300)), "<1%")
    assert.equal(percent(shareOf(1)), "100%")
    assert.equal(percent(shareOf(0)), "0%")
    assert.equal(percent(shareOf(0.584)), "58%")
  })
  test("counts read naturally", () => {
    assert.equal(formatCount(1204), "1,204")
    assert.equal(formatCount(12_345), "12.3K")
    assert.equal(plural(1, "answer"), "1 answer")
    assert.equal(plural(2, "answer"), "2 answers")
  })
  test("coherence, and being with the majority", () => {
    assert.equal(coherence(tally(2, 9, 2)), null)
    assert.equal(coherence(tally(5, 9, 0)), 1)
    assert.equal(coherence(tally(5, 0, 5)), 0)
    assert.equal(withMajority({ choice: 1, ...tally(9, 0, 1) }), true)
    assert.equal(withMajority({ choice: -1, ...tally(9, 0, 1) }), false)
    assert.equal(withMajority({ choice: 0, ...tally(9, 0, 1) }), null)
    assert.equal(withMajority({ choice: 1, ...tally(5, 0, 5) }), null)
  })
})
