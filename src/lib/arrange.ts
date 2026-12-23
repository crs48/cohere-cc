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
  const inTopic = topicId === null ? null : withDescendants(store.topics, topicId)
  const words = simplify(search).split(" ").filter(Boolean)

  const chosen: Question[] = []
  const consider = (question: Question) => {
    if (inTopic && !inTopic.has(question.topicId)) return
    if (show !== "all" && store.votes.has(question.id) !== (show === "answered")) return
    if (words.length > 0) {
      const text = ` ${simplify([question.body, ...trail(store.topics, question.topicId).map((t) => t.name)].join(" "))}`
      // Each word has to start a word: "art" finds "artist" but not "party".
      if (!words.every((word) => text.includes(` ${word}`))) return
    }
    chosen.push(question)
  }
  for (const question of store.questions.values()) consider(question)
  // Your own that nobody else can see yet.
  for (const { question, status } of store.asked.values()) {
    if (status !== "rejected" && !store.questions.has(question.id)) consider(question)
  }

  const rank: Record<Sort, (question: Question) => number> = {
    popular: ({ id }) => store.view(id).total,
    trending: ({ id }) => store.stats.get(id)?.[4] ?? Number.NEGATIVE_INFINITY,
    new: ({ createdAt }) => createdAt,
    shuffle: () => 0,
  }
  // Ties are common, above all while the site is young. Breaking them by a hash of the id
  // mixes the topics, and gives the same order every time.
  const salt = sort === "shuffle" ? String(seed) : sort
  return chosen
    .map(({ id }, i) => ({ id, rank: rank[sort](chosen[i]!), tie: hash(salt + id) }))
    .sort((a, b) => (a.rank === b.rank ? a.tie - b.tie : b.rank - a.rank))
    .map(({ id }) => id)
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
  "a an and are as at be been by can do does for from has have if in into is it its more most no not of on or our own should than that the their them there they this to too was we what when which who will with would you your".split(
    " ",
  ),
)
const keywords = (text: string): Set<string> =>
  new Set(
    simplify(text)
      .split(" ")
      .filter((word) => word.length > 2 && !COMMON.has(word))
      .map((word) => word.replace(/(ing|ies|es|s|ed)$/, "")),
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
