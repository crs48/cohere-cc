import { askedByVisitor } from "../../shared/ask.ts"
import type { Question, Topic } from "../../shared/protocol.ts"
import type { Store } from "../sync/store.ts"

export const SORTS = ["popular", "trending", "new", "shuffle"] as const
export const SHOWS = ["unanswered", "all", "answered", "revisit"] as const
/** The questions the site began with, and those that people have asked since. */
export const FROMS = ["starter", "visitors"] as const
export type Sort = (typeof SORTS)[number]
export type Show = (typeof SHOWS)[number]
export type From = (typeof FROMS)[number]

export interface Wanted {
  topicId: string | null
  /** Both, if it is left out. */
  from?: From | undefined
  sort: Sort
  show: Show
  search: string
  /** Shuffles with the same seed come out the same. */
  seed: number
  /** A question that belongs in the list whether or not it has been answered. */
  also?: string | null
}

export interface Arranged {
  /** The questions somebody wants to see, in order. */
  ids: string[]
  /** No question has all the words they are looking for, so these only come close. */
  close: boolean
}

export function arrange(store: Store, { topicId, from, sort, show, search, seed, also }: Wanted): Arranged {
  const all = [...store.questions.values()]
  // Your own that nobody else can see yet.
  for (const { question, status } of store.asked.values())
    if (status !== "rejected" && !store.questions.has(question.id)) all.push(question)

  const inTopic = topicId === null ? null : withDescendants(store.topics, topicId)
  const here = all.filter(
    ({ id, topicId }) => (!inTopic || inTopic.has(topicId)) && (!from || askedByVisitor(id) === (from === "visitors")),
  )
  const isWanted = ({ id }: Question): boolean => {
    if (show === "all" || id === also) return true
    return show === "revisit" ? store.view(id).revisit : store.isAnswered(id) === (show === "answered")
  }
  // What a search finds does not depend on what you have answered.
  const { matches, close } = find(search, here, store.topics)
  const chosen = here.filter((question) => (!matches || matches.has(question)) && isWanted(question))

  const rank: Record<Sort, (question: Question) => number> = {
    popular: ({ id }) => store.view(id).total,
    // Not how many answers it gets these days, or it would be the popular ones again, but how many
    // of all its answers are from these days. A handful is not enough to come first, and does not even have
    // a score. The most popular of those come first, but only after everything that has one.
    trending: ({ id }) => {
      const heat = store.stats.get(id)?.[4]
      const { total } = store.view(id)
      return heat == null ? total - 1e9 : heat - Math.log2(total + 20)
    },
    new: ({ createdAt }) => createdAt,
    shuffle: () => 0,
  }
  // Ties are common, above all while the site is young. Breaking them by a hash of the id
  // mixes the topics, and gives the same order every time.
  const salt = sort === "shuffle" ? String(seed) : sort
  const sorted = chosen
    .map((question) => ({
      id: question.id,
      match: matches?.get(question) ?? 0,
      rank: rank[sort](question),
      tie: hash(salt + question.id),
    }))
    .sort((a, b) => {
      const [byMatch, byRank] = [b.match - a.match, a.rank === b.rank ? 0 : b.rank - a.rank]
      // The best match comes first, unless somebody asks for the newest.
      return (sort === "new" ? byRank || byMatch : byMatch || byRank) || a.tie - b.tie
    })
  return { ids: sorted.map(({ id }) => id), close: close && sorted.length > 0 }
}

interface Found {
  /** The questions, and how well each of them matches. Null if nobody is looking for anything. */
  matches: Map<Question, number> | null
  close: boolean
}

/**
 * The questions that have the most of the words somebody is looking for. Their own words count
 * most, then the names of their topics, then what their topic is about.
 */
function find(search: string, questions: Question[], topics: Map<string, Topic>): Found {
  const wanted = wishesIn(search)
  if (wanted.length === 0) return { matches: null, close: false }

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
  const chosen = most * 2 < wanted.length ? [] : found.filter(({ count }) => count === most)
  return { matches: new Map(chosen.map(({ question, match }) => [question, match])), close: most < wanted.length }
}

interface Word {
  word: string
  /** The same for all its forms: "country" and "countries", "stop" and "stopped". */
  root: string
  /** "voting" may come from "vot" or from "vote". */
  cut: boolean
  /** What its relatives begin with as well: "vaccine" and "vaccination", "creative" and "creativity". */
  start: string
}
/** Without the ends that English hangs on its words: "pet's" is about a pet, and "don't" is one word. */
const wordsOf = (text: string): Word[] =>
  simplify(text.replace(/n['’]t\b/gi, "nt").replace(/['’](s|d|m|re|ve|ll)\b/gi, ""))
    .split(" ")
    .filter(Boolean)
    .map(rootOf)

/** Taking a question apart is most of the work, and whoever is typing needs all of them again with every letter. */
function once<T extends object | string>(take: (question: Question) => T): (question: Question) => T {
  const taken = new WeakMap<Question, T>()
  return (question) => {
    const known = taken.get(question) ?? take(question)
    taken.set(question, known)
    return known
  }
}
const wordsIn = once((question) => wordsOf(question.body))
const keywordsIn = once((question) => keywords(wordsIn(question)))
const simplified = once((question) => simplify(question.body))

/** Takes off the ending. Good enough for English. */
function rootOf(word: string): Word {
  let root = word.replace(/^(..+)our/, "$1or").replace(/men$/, "man")
  let cut = false
  if (/(ies|ied|ie|ying)$/.test(root)) root = root.replace(/(ies|ied|ie|ying)$/, "y")
  else if (/...ing$|..[^e]ed$|..(s|x|z|ch|sh|.o)es$/.test(root) && root !== "evening") {
    root = root.replace(/(ing|ed|es)$/, "")
    const single = root.replace(/([bdfgmnprt])\1$/, "$1")
    cut = single === root
    root = single
  } else if (/..[^sui]s$/.test(root) && root !== "news") root = root.slice(0, -1)
  // "lonely" is the beginning of "loneliness".
  root = root.replace(/y$/, "i")
  return { word, root, cut, start: root.replace(/^(.{6,})e$/, "$1") }
}

const isSame = (a: Word, b: Word): boolean =>
  a.root === b.root || (a.cut && `${a.root}e` === b.root) || (b.cut && `${b.root}e` === a.root)

interface Wish extends Word {
  /** Written as one with the word before it, or the one after it: "health care" is also "healthcare". */
  joined: Word[]
}
/** What somebody is looking for, without the words that say nothing about it, unless there are no others. */
function wishesIn(search: string): Wish[] {
  const typed = wordsOf(search)
  const telling = typed.filter(({ word }) => !COMMON.has(word))
  return withNeighbours(telling.length > 0 ? telling : typed)
}
function withNeighbours(words: Word[]): Wish[] {
  const pairs = words.slice(1).map(({ word }, i) => rootOf(words[i]!.word + word))
  return words.map((each, i) => ({ ...each, joined: [pairs[i - 1], pairs[i]].filter((pair) => pair !== undefined) }))
}

const isWish = (wish: Wish, each: Word): boolean => isSame(wish, each) || wish.joined.some((both) => isSame(both, each))
/** "loneliness" and "lonely". */
function isRelative(wish: Wish, each: Word): boolean {
  const [short, long] = wish.start.length < each.start.length ? [wish.start, each.start] : [each.start, wish.start]
  return short.length > 4 && long.startsWith(short)
}

/** 2 if the word is there, in whatever form. 1 if there is one that begins with it, or the other way round. */
function closest(wish: Wish, words: Word[]): number {
  let best = 0
  for (const each of words) {
    if (isWish(wish, each)) return 2
    // "art" finds "artist" but not "party".
    if (each.word.startsWith(wish.word) || isRelative(wish, each)) best = 1
  }
  return best
}

/** Says of any word how many of its first letters are what somebody is looking for. */
export function lookingFor(search: string): (word: string) => number {
  const wanted = wishesIn(search)
  return (text) => {
    const each = wordsOf(text)[0]
    if (!each) return 0
    const letters = wanted.map((wish) => {
      if (each.word.startsWith(wish.word)) return wish.word.length
      return isWish(wish, each) || isRelative(wish, each) ? text.length : 0
    })
    return Math.max(0, ...letters)
  }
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

/** Words that say nothing about what somebody is looking for, and single letters: the next word has only just begun. */
const COMMON = new Set(
  [
    "a b c d e f g h i j k l m n o p q r s t u v w x y z about all am an and any are as at be been but by can could",
    "did do does ever every for from had has have he her him his how if in into is it its just me more most my no not of ok",
    "okay on or our own really she should so some than that the their them there they this to too us was we were what",
    "when where which who why will with would you your arent cant couldnt didnt doesnt dont hasnt havent im isnt ive",
    "shouldnt wasnt werent wont wouldnt",
  ].flatMap((line) => line.split(" ")),
)
/** Short, but they say a lot. */
const SHORT = new Set(["ai", "eu", "tv", "un"])
const saysSomething = ({ word }: Word): boolean => (word.length > 2 || SHORT.has(word)) && !COMMON.has(word)
const keywords = (words: Word[]): Set<string> => new Set(words.filter(saysSomething).map(({ root }) => root))

/** Questions that may already say what somebody is typing, the closest first. The rarer a word, the more it counts. */
export function similar(questions: Iterable<Question>, text: string, limit = 3): Question[] {
  const typed = keywords(wordsOf(text))
  if (typed.size === 0) return []
  const all = [...questions]
  const often = new Map<string, number>()
  for (const question of all) for (const word of keywordsIn(question)) often.set(word, (often.get(word) ?? 0) + 1)
  const weigh = (words: Iterable<string>): number => {
    let sum = 0
    for (const word of words) sum += Math.log(1 + all.length / (often.get(word) ?? 1))
    return sum
  }
  const same = simplify(text)
  const sought = weigh(typed)
  const matches: { question: Question; score: number }[] = []
  for (const question of all) {
    if (simplified(question) === same) {
      matches.push({ question, score: 2 })
      continue
    }
    const words = keywordsIn(question)
    const shared = [...typed].filter((word) => words.has(word))
    if (shared.length < 2) continue
    const score = weigh(shared) / Math.min(sought, weigh(words))
    if (score >= 0.4) matches.push({ question, score })
  }
  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ question }) => question)
}
