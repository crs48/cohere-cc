import {
  ArrowDownWideNarrow,
  Bookmark as BookmarkIcon,
  CircleDashed,
  CircleUserRound,
  Clock,
  Inbox,
  Keyboard,
  LayoutGrid,
  ListChecks,
  LogIn,
  LogOut,
  type LucideIcon,
  Maximize2,
  RotateCcw,
  Share,
  Shuffle,
  SquareCheck,
  SquarePen,
  TrendingUp,
  Undo2,
  UsersRound,
  Zap,
} from "lucide-react"
import type { ReactNode } from "react"
import { Avatar } from "@/components/avatar"
import { Bars, Bookmark } from "@/components/caring"
import { Glyph, Status } from "@/components/glyph"
import { Ring } from "@/components/progress"
import { Drop } from "@/components/sit-sign"
import { store } from "@/sync/client"
import type { Neighbor } from "../../shared/people.ts"
import type { Care, Choice, Topic } from "../../shared/protocol.ts"
import { answer, goTo, lastAnswered, lastGiven, takeBack, undo } from "./answering"
import { arrange, childrenOf, type Show, type Sort, simplify, trail } from "./arrange"
import { askPath } from "./asking"
import { care, revisit } from "./caring"
import { leave } from "./leave"
import { percent } from "./numbers"
import { overlay } from "./overlay"
import { placeOf } from "./parts"
import { arrangePeople, type Matched, nameOf, pageOf, relationOf } from "./people"
import { openUp } from "./pull-out"
import { placeAmong, SIDES } from "./reveal"
import { reviewKey } from "./review"
import { navigate, type Place } from "./router"
import { autoAdvance } from "./settings"
import { shareQuestion } from "./sharing"
import { asking } from "./signin"
import { countTopics } from "./summary"

/** Something you can find in the command menu. */
export interface Command {
  id: string
  name: string
  /** Other words that somebody might look for it by. */
  also?: string
  icon: ReactNode
  /** The keys that do the same without the menu. */
  keys?: string[]
  /** Where it belongs, or what it is set to. */
  note?: string
  /** The way it is right now. */
  on?: boolean
  run: () => void
}
export interface Group {
  name: string
  commands: Command[]
}

interface Situation {
  typed: string
  place: Place
  /** The question you are on. */
  onHand: string | null
  /** Those around you who are here. */
  people: Neighbor[]
}

/** Everything there is to do, or whatever fits what somebody has typed. The first one is what Enter does. */
export function findCommands({ typed, place, onHand, people }: Situation): Group[] {
  const own = onHand ? [forQuestion(onHand, place)] : []
  const others = [PLACES(), ...forList(place), SETTINGS()]
  if (!typed) return [...own, ...others, { name: "Topics", commands: childrenOf(store.topics, null).map(goToTopic()) }]

  const fit = fitting(typed)
  const topics = { name: "Topics", commands: [...store.topics.values()].map(goToTopic()) }
  const around = { name: "People", commands: arrangePeople(people, "everyone", "alike").map(goToPerson) }
  // Your question comes last among equals: whoever looks for something else must not answer it by accident.
  const groups = [...others, topics, around, ...own]
    .map(({ name, commands }) => {
      const found = commands.map((command) => ({ command, fits: fit(command) })).filter(({ fits }) => fits < NOT)
      found.sort((a, b) => a.fits - b.fits)
      return { name, commands: found.slice(0, AT_MOST).map(({ command }) => command), fits: found[0]?.fits ?? NOT }
    })
    .sort((a, b) => a.fits - b.fits)
  const { ids, close } = arrange(store, { topicId: null, sort: "popular", show: "all", search: typed, seed: 0 })
  return [
    ...groups,
    { name: close ? "Questions that come close" : "Questions", commands: ids.slice(0, AT_MOST).map(goToQuestion) },
    { name: "Not what you were looking for?", commands: [ask(typed)] },
  ].filter(({ commands }) => commands.length > 0)
}

const AT_MOST = 24
/** How well something fits what somebody has typed. */
const [EXACTLY, BEGINS, HAS, ALSO, NOT] = [0, 1, 2, 3, 4]

/** Every word somebody types has to be the beginning of one that is there. */
function fitting(typed: string): (command: Command) => number {
  const wanted = simplify(typed)
  const starts = wanted.split(" ")
  const hasAll = (text: string) => {
    const words = text.split(" ")
    return starts.every((start) => words.some((word) => word.startsWith(start)))
  }
  return ({ name, also = "" }) => {
    const text = simplify(name)
    if (text === wanted) return EXACTLY
    if (text.startsWith(wanted)) return BEGINS
    if (hasAll(text)) return HAS
    return hasAll(`${text} ${simplify(also)}`) ? ALSO : NOT
  }
}

const drawn = (Icon: LucideIcon) => <Icon strokeWidth={1.75} />
const go = (to: string, options?: { replace: boolean }) => () => void navigate(to, options)

function forQuestion(id: string, place: Place): Group {
  const { choice, care: much, revisit: isMarked } = store.view(id)
  const say = (value: Choice, name: string, key: string): Command => ({
    id: `answer-${value}`,
    name,
    icon: <Glyph side={SIDES[placeAmong(value)]!} />,
    keys: [key],
    on: choice === value,
    run: () => answer(id, value),
  })
  // If it is that already, it is what it was at first again.
  const caring = (value: Care, name: string, keys?: string[]): Command => ({
    id: `care-${value}`,
    name,
    also: "important matters priority",
    icon: <Bars care={value} />,
    ...(keys && { keys }),
    on: much === value,
    run: () => care(id, much === value ? 0 : value),
  })
  return {
    name: "This question",
    // Enter does the first one, so that is something that does no harm.
    commands: [
      ...(place.path.startsWith("/q/")
        ? []
        : [{ id: "open", name: "Open this question", icon: drawn(Maximize2), keys: ["Enter"], run: go(`/q/${id}`) }]),
      {
        id: "share",
        name: "Share this question",
        also: "copy link",
        icon: drawn(Share),
        run: () => shareQuestion(id, store.question(id)?.body ?? ""),
      },
      say(1, "Agree", "A"),
      say(0, "Pass", "S"),
      say(-1, "Disagree", "D"),
      {
        id: "sit",
        name: "Sit with it",
        also: "meditate meditation timer gong think time not sure",
        icon: <Drop />,
        keys: ["M"],
        run: () => openUp(id),
      },
      ...(choice ? [caring(1, "I care a lot about this", ["W"]), caring(-1, "I care a little about this")] : []),
      ...(choice === null
        ? []
        : [
            {
              id: "revisit",
              name: "Revisit this later",
              also: "bookmark save mark come back again",
              icon: <Bookmark filled={isMarked} />,
              keys: ["R"],
              on: isMarked,
              run: () => revisit(id),
            },
            {
              id: "take-back",
              name: "Take back my answer",
              also: "undo delete remove",
              icon: drawn(RotateCcw),
              run: () => takeBack(id),
            },
          ]),
    ],
  }
}

function PLACES(): Group {
  const last = lastAnswered()
  return {
    name: "Go to",
    commands: [
      { id: "questions", name: "Questions", also: "home all", icon: drawn(ListChecks), keys: ["G", "Q"], run: go("/") },
      { id: "topics", name: "Topics", icon: drawn(LayoutGrid), keys: ["G", "T"], run: go("/topics") },
      {
        id: "people",
        name: "People",
        also: "following followers friends match",
        icon: drawn(UsersRound),
        keys: ["G", "P"],
        run: go("/people"),
      },
      {
        id: "you",
        name: "You",
        also: "me profile compare settings answers",
        icon: drawn(CircleUserRound),
        keys: ["G", "Y"],
        run: go("/you"),
      },
      ...(reviewKey.get() ? [{ id: "review", name: "Review", icon: drawn(Inbox), run: go("/review") }] : []),
      ...(last
        ? [
            {
              id: "last",
              name: "Back to your last answer",
              icon: drawn(Undo2),
              keys: ["Z"],
              run: () => goTo(placeOf(last)!),
            },
          ]
        : []),
      ...(lastGiven()
        ? [{ id: "undo", name: "Undo your last answer", icon: drawn(RotateCcw), keys: ["⌘", "Z"], run: undo }]
        : []),
      { ...ask(""), name: "Ask a question", also: "new write create", keys: ["C"] },
    ],
  }
}

const SORTINGS: [Sort, string, LucideIcon][] = [
  ["popular", "Most popular first", ArrowDownWideNarrow],
  ["trending", "Trending first", TrendingUp],
  ["new", "Newest first", Clock],
  ["shuffle", "Shuffle", Shuffle],
]
const SHOWINGS: [Show, string, LucideIcon][] = [
  ["unanswered", "Only unanswered", CircleDashed],
  ["all", "All, answered or not", ListChecks],
  ["answered", "Only answered", SquareCheck],
  ["revisit", "Only what I want to revisit", BookmarkIcon],
]

/** The same list in another order, or another part of it. */
function forList({ path, query }: Place): Group[] {
  if (path !== "/" && !path.startsWith("/t/")) return []
  const address = (name: string, value: string) => {
    const next = new URLSearchParams(query)
    next.set(name, value)
    return `${path}?${next}`
  }
  return [
    {
      name: "This list",
      commands: [
        ...SORTINGS.map(([sort, name, icon]) => ({
          id: `sort-${sort}`,
          name,
          also: "sort order by",
          icon: drawn(icon),
          on: (query.get("sort") ?? "popular") === sort,
          run: go(address("sort", sort), { replace: true }),
        })),
        ...SHOWINGS.map(([show, name, icon]) => ({
          id: `show-${show}`,
          name,
          also: "show filter",
          icon: drawn(icon),
          on: (query.get("show") ?? "unanswered") === show,
          run: go(address("show", show), { replace: true }),
        })),
      ],
    },
  ]
}

const SETTINGS = (): Group => ({
  name: "Settings",
  commands: [
    {
      id: "advance",
      name: "Move on after each answer",
      also: "auto advance scroll",
      icon: drawn(Zap),
      note: autoAdvance.get() ? "On" : "Off",
      run: () => autoAdvance.set(!autoAdvance.get()),
    },
    {
      id: "keys",
      name: "Keyboard shortcuts",
      also: "help",
      icon: drawn(Keyboard),
      keys: ["?"],
      run: () => overlay.set("keys"),
    },
    store.who
      ? { id: "leave", name: "Sign out", also: "log out leave", icon: drawn(LogOut), run: () => void leave() }
      : {
          id: "enter",
          name: "Sign in with Bluesky",
          also: "log in account",
          icon: drawn(LogIn),
          run: () => asking.set({}),
        },
  ],
})

const ask = (text: string): Command => ({
  id: "ask",
  name: text ? `Ask “${text}”` : "Ask a question",
  icon: drawn(SquarePen),
  run: go(askPath({ text })),
})

function goToTopic(): (topic: Topic) => Command {
  const { byTopic } = countTopics(store)
  return ({ id, name, parentId }) => {
    const { questions = 0, answered = 0 } = byTopic.get(id) ?? {}
    return {
      id: `t-${id}`,
      name,
      icon: <Ring part={questions > 0 ? answered / questions : 0} />,
      note: store.topics.get(parentId ?? "")?.name ?? `${answered} of ${questions} answered`,
      run: go(`/t/${id}`),
    }
  }
}

function goToPerson(person: Matched): Command {
  return {
    id: person.did,
    name: nameOf(person),
    also: person.handle,
    icon: <Avatar person={person} className="size-5 text-[0.5625rem]" />,
    note: person.match === null ? relationOf(person) : `${percent(person.match)} match`,
    run: go(pageOf(person.did)),
  }
}

function goToQuestion(id: string): Command {
  const { body, topicId } = store.question(id)!
  return {
    id: `q-${id}`,
    name: body,
    icon: <Status choice={store.view(id).choice} />,
    note: trail(store.topics, topicId).at(-1)?.name ?? "",
    run: go(`/q/${id}`),
  }
}
