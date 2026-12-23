import type { Question, Topic } from "../../shared/protocol.ts"
import type { Store } from "../sync/store.ts"

export const SORTS = ["popular", "trending", "new", "shuffle"] as const
export const SHOWS = ["unanswered", "all", "answered"] as const
export type Sort = (typeof SORTS)[number]
export type Show = (typeof SHOWS)[number]

export interface Wanted {
  topicId: string | null
  sort: Sort
  show: Show
  search: string
  /** Shuffles with the same seed come out the same. */
  seed: number
}

/** The questions somebody wants to see, in order. */
export function arrange(store: Store, { topicId, sort, show, search, seed }: Wanted): string[] {
  const all = [...store.questions.values()]
  // Your own that nobody else can see yet.
  for (const { question, status } of store.asked.values())
    if (status !== "rejected" && !store.questions.has(question.id)) all.push(question)

  const inTopic = topicId === null ? null : withDescendants(store.topics, topicId)
  const here = inTopic ? all.filter((question) => inTopic.has(question.topicId)) : all
  // What a search finds does not depend on what you have answered.
  const matches = find(search, here, store.topics)
  const chosen = here.filter(
    (question) =>
      (!matches || matches.has(question)) && (show === "all" || store.votes.has(question.id) === (show === "answered")),
  )

  const rank: Record<Sort, (question: Question) => number> = {
    popular: ({ id }) => store.view(id).total,
    // Not how many answers it gets these days, or it would be the popular ones again, but how many
    // of all its answers are from these days. A handful is not enough to come first.
    trending: ({ id }) => (store.stats.get(id)?.[4] ?? Number.NEGATIVE_INFINITY) - Math.log2(store.view(id).total + 20),
    new: ({ createdAt }) => createdAt,
    shuffle: () => 0,
  }
  // Ties are common, above all while the site is young. Breaking them by a hash of the id
  // mixes the topics, and gives the same order every time.
  const salt = sort === "shuffle" ? String(seed) : sort
  return chosen
    .map((question) => ({
      id: question.id,
      match: matches?.get(question) ?? 0,
      rank: rank[sort](question),
      tie: hash(salt + question.id),
    }))
    .sort((a, b) => b.match - a.match || (a.rank === b.rank ? a.tie - b.tie : b.rank - a.rank))
    .map(({ id }) => id)
}

/**
 * The questions that have the most of the words somebody is looking for, and how well they match.
 * Their own words count most, then the names of their topics, then what their topic is about.
 * Null if nobody is looking for anything.
 */
function find(search: string, questions: Question[], topics: Map<string, Topic>): Map<Question, number> | null {
  const typed = wordsOf(search)
  if (typed.length === 0) return null
  const telling = typed.filter(({ word }) => !COMMON.has(word))
  const wanted = telling.length > 0 ? telling : typed

  const about = new Map<string, Word[][]>()
  const aboutTopic = (id: string) => {
    let texts = about.get(id)
    if (!texts) {
      const names = trail(topics, id).map((topic) => topic.name)
      texts = [wordsOf(names.join(" ")), wordsOf(topics.get(id)?.description ?? "")]
      about.set(id, texts)
    }
    return texts
  }

  let most = 1
  const found = questions.map((question) => {
    const texts = [wordsIn(question), ...aboutTopic(question.topicId)]
    let count = 0
    let match = 0
    for (const each of wanted) {
      const best = Math.max(...texts.map((words, i) => closest(each, words) * 3 - i))
      if (best > 0) {
        count++
        match += best
      }
    }
    most = Math.max(most, count)
    return { question, count, match }
  })
  // With only a few of many words in common, it is about something else.
  if (most * 2 < wanted.length) return new Map()
  return new Map(found.filter(({ count }) => count === most).map(({ question, match }) => [question, match]))
}

interface Word {
  word: string
  /** The same for all its forms: "country" and "countries", "stop" and "stopped". */
  root: string
  /** "voting" may come from "vot" or from "vote". */
  cut: boolean
}
const wordsOf = (text: string): Word[] => simplify(text).split(" ").filter(Boolean).map(rootOf)

/** Taking a question apart is most of the work, and whoever is typing needs all of them again with every letter. */
const taken = new WeakMap<Question, Word[]>()
function wordsIn(question: Question): Word[] {
  const words = taken.get(question) ?? wordsOf(question.body)
  taken.set(question, words)
  return words
}

/** Takes off the ending. Good enough for English. */
function rootOf(word: string): Word {
  let root = word.replace("our", "or").replace(/men$/, "man")
  let cut = false
  if (/(ies|ied|ie|ying)$/.test(root)) root = root.replace(/(ies|ied|ie|ying)$/, "y")
  else if (/...(ing|ed|es)$/.test(root) && root !== "evening") {
    root = root.replace(/(ing|ed|es)$/, "")
    const single = root.replace(/([bdfgmnprt])\1$/, "$1")
    cut = single === root
    root = single
  } else if (/..[^sui]s$/.test(root) && root !== "news") root = root.slice(0, -1)
  // "lonely" is the beginning of "loneliness".
  return { word, root: root.replace(/y$/, "i"), cut }
}

const isSame = (a: Word, b: Word): boolean =>
  a.root === b.root || (a.cut && `${a.root}e` === b.root) || (b.cut && `${b.root}e` === a.root)

/** 2 if the word is there, in whatever form. 1 if there is one that begins with it, or the other way round. */
function closest(typed: Word, words: Word[]): number {
  let best = 0
  for (const each of words) {
    if (isSame(typed, each)) return 2
    // "art" finds "artist" but not "party", and "loneliness" finds "lonely".
    const [short, long] = typed.root.length < each.root.length ? [typed.root, each.root] : [each.root, typed.root]
    if (each.word.startsWith(typed.word) || (short.length > 4 && long.startsWith(short))) best = 1
  }
  return best
}

/** From the area down to the topic itself. */
export function trail(topics: Map<string, Topic>, id: string): Topic[] {
  const path: Topic[] = []
  for (let topic = topics.get(id); topic && path.length < 10; topic = topics.get(topic.parentId ?? ""))
    path.unshift(topic)
  return path
}

export function childrenOf(topics: Map<string, Topic>, parentId: string | null): Topic[] {
  return [...topics.values()]
    .filter((topic) => topic.parentId === parentId)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
}

export function withDescendants(topics: Map<string, Topic>, id: string): Set<string> {
  const found = new Set([id])
  // A set can grow while it is being walked, and the walk includes what was added.
  for (const parent of found) for (const topic of topics.values()) if (topic.parentId === parent) found.add(topic.id)
  return found
}

/** Lower case, no accents, no punctuation. */
export const simplify = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()

/** Well spread, repeatable, and nothing to do with security (FNV-1a with an extra stir). */
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return (h ^ (h >>> 16)) >>> 0
}

const COMMON = new Set(
  "a about all am an and any are as at be been but by can could did do does for from had has have he her him his how i if in into is it its just me more most my no not of on or our own she should so some than that the their them there they this to too us was we were what when where which who why will with would you your".split(
    " ",
  ),
)
const keywords = (text: string): Set<string> =>
  new Set(
    wordsOf(text)
      .filter(({ word }) => word.length > 2 && !COMMON.has(word))
      .map(({ root }) => root),
  )

/** Questions that may already say what somebody is typing, the closest first. */
export function similar(questions: Iterable<Question>, text: string, limit = 3): Question[] {
  const typed = keywords(text)
  if (typed.size === 0) return []
  const same = simplify(text)
  const matches: { question: Question; score: number }[] = []
  for (const question of questions) {
    if (simplify(question.body) === same) {
      matches.push({ question, score: 2 })
      continue
    }
    const words = keywords(question.body)
    let shared = 0
    for (const word of typed) if (words.has(word)) shared++
    const score = shared / Math.min(typed.size, words.size || 1)
    if (shared >= 2 && score >= 0.5) matches.push({ question, score })
  }
  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ question }) => question)
}
