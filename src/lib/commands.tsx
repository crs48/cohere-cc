import {
  ArrowDownWideNarrow,
  CircleDashed,
  CircleUserRound,
  Clock,
  Inbox,
  Keyboard,
  LayoutGrid,
  Link2,
  ListChecks,
  type LucideIcon,
  Maximize2,
  Shuffle,
  SquareCheck,
  SquarePen,
  TrendingUp,
  Undo2,
  Zap,
} from "lucide-react"
import type { ReactNode } from "react"
import { Glyph, Status } from "@/components/glyph"
import { Ring } from "@/components/progress"
import { store } from "@/sync/client"
import type { Choice, Topic } from "../../shared/protocol.ts"
import { answer, goTo, lastAnswered, placeOf } from "./answering"
import { arrange, childrenOf, type Show, type Sort, simplify, trail } from "./arrange"
import { askPath } from "./asking"
import { overlay } from "./overlay"
import { placeAmong, SIDES } from "./reveal"
import { reviewKey } from "./review"
import { navigate, type Place } from "./router"
import { autoAdvance } from "./settings"
import { shareQuestion } from "./sharing"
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
}

/** Everything there is to do, or whatever fits what somebody has typed. */
export function findCommands({ typed, place, onHand }: Situation): Group[] {
  const commands = [...(onHand ? [forQuestion(onHand, place)] : []), PLACES(), ...forList(place), SETTINGS()]
  if (!typed) return [...commands, { name: "Topics", commands: childrenOf(store.topics, null).map(goToTopic()) }]

  const fits = fitting(typed)
  const groups = commands.map(({ name, commands }) => ({
    name,
    commands: commands.filter((command) => fits(`${name} ${command.name} ${command.also ?? ""}`)),
  }))
  const topics = [...store.topics.values()].filter((topic) => fits(topic.name)).map(goToTopic())
  const { ids, close } = arrange(store, { topicId: null, sort: "popular", show: "all", search: typed, seed: 0 })
  const questions = ids.slice(0, AT_MOST).map(goToQuestion)
  return [
    ...groups,
    { name: "Topics", commands: topics.slice(0, AT_MOST) },
    { name: close ? "Questions that come close" : "Questions", commands: questions },
    { name: "Not what you were looking for?", commands: [ask(typed)] },
  ].filter(({ commands }) => commands.length > 0)
}

const AT_MOST = 24

/** Every word somebody types has to be the beginning of one that is there. */
function fitting(typed: string): (text: string) => boolean {
  const wanted = simplify(typed).split(" ")
  return (text) => {
    const words = simplify(text).split(" ")
    return wanted.every((start) => words.some((word) => word.startsWith(start)))
  }
}

const drawn = (Icon: LucideIcon) => <Icon strokeWidth={1.75} />
const go = (to: string, options?: { replace: boolean }) => () => void navigate(to, options)

function forQuestion(id: string, place: Place): Group {
  const { choice } = store.view(id)
  const say = (value: Choice, name: string, key: string): Command => ({
    id: `answer-${value}`,
    name,
    also: "vote",
    icon: <Glyph side={SIDES[placeAmong(value)]!} />,
    keys: [key],
    on: choice === value,
    run: () => answer(id, value),
  })
  return {
    name: choice === null ? "Your answer" : "Change your answer",
    commands: [
      say(1, "Agree", "A"),
      say(0, "Pass", "S"),
      say(-1, "Disagree", "D"),
      ...(place.path.startsWith("/q/")
        ? []
        : [{ id: "open", name: "Open this question", icon: drawn(Maximize2), keys: ["Enter"], run: go(`/q/${id}`) }]),
      {
        id: "share",
        name: "Share this question",
        also: "copy link",
        icon: drawn(Link2),
        run: () => shareQuestion(id, store.question(id)?.body ?? ""),
      },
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
              name: "Your last answer",
              also: "undo back",
              icon: drawn(Undo2),
              keys: ["Z"],
              run: () => goTo(placeOf(last)!),
            },
          ]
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
  ["all", "Answered or not", ListChecks],
  ["answered", "Only answered", SquareCheck],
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
