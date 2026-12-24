import type { Choice } from "../../shared/protocol.ts"
import { answer, goTo, idOf, inSight, isOpen, lastAnswered, placeOf, questions } from "./answering"
import { askPath } from "./asking"
import { cursor, used } from "./cursor"
import { overlay } from "./overlay"
import { back, navigate } from "./router"

/** What the keys do, as it says in the list of shortcuts. */
export const SHORTCUTS: { title: string; keys: { keys: string[][]; does: string }[] }[] = [
  {
    title: "Answer",
    keys: [
      { keys: [["A"], ["→"]], does: "Agree" },
      { keys: [["D"], ["←"]], does: "Disagree" },
      { keys: [["S"]], does: "Pass" },
      { keys: [["Z"]], does: "Back to your last answer" },
    ],
  },
  {
    title: "Move",
    keys: [
      { keys: [["J"], ["↓"]], does: "Next question" },
      { keys: [["K"], ["↑"]], does: "Previous question" },
      { keys: [["Enter"], ["O"]], does: "Open the question" },
      { keys: [["Esc"]], does: "Go back" },
    ],
  },
  {
    title: "Go anywhere",
    keys: [
      { keys: [["⌘", "K"]], does: "Find questions, topics and commands" },
      { keys: [["/"]], does: "Search questions" },
      { keys: [["C"]], does: "Ask a question" },
      { keys: [["G", "Q"]], does: "Questions" },
      { keys: [["G", "T"]], does: "Topics" },
      { keys: [["G", "Y"]], does: "You" },
      { keys: [["?"]], does: "All shortcuts" },
    ],
  },
]

/** Where G takes you, with the key that comes after it. */
const PLACES: Record<string, string> = { q: "/", t: "/topics", y: "/you" }
const SEQUENCE_MS = 1200
let going = Number.NEGATIVE_INFINITY

const CHOICES: Record<string, Choice> = { a: 1, arrowright: 1, s: 0, d: -1, arrowleft: -1 }
const STEPS: Record<string, 1 | -1> = { j: 1, arrowdown: 1, k: -1, arrowup: -1 }

/** What "/" does here. Pages that have a search of their own say so. */
export const search: { open: (() => void) | null } = { open: null }

export function listenToKeys(): void {
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return
    const key = event.key.toLowerCase()
    if (key === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      overlay.set(overlay.get() === "menu" ? null : "menu")
      return
    }
    const typing = (event.target as Element).closest("input, textarea, select, [role=dialog], [role=alertdialog]")
    if (typing || event.metaKey || event.ctrlKey || event.altKey) return
    if (press(key, event)) event.preventDefault()
  })
}

/** Returns whether the key did something. */
function press(key: string, { repeat, target }: KeyboardEvent): boolean {
  const after = performance.now() - going < SEQUENCE_MS
  going = Number.NEGATIVE_INFINITY
  if (after && PLACES[key]) return go(PLACES[key])

  if (key in STEPS) return step(STEPS[key]!, repeat)
  // A key that is held down must not go on and answer everything there is.
  if (repeat) return key in CHOICES
  if (key in CHOICES) return choose(CHOICES[key]!)
  switch (key) {
    case "g":
      going = performance.now()
      return true
    case "o":
    case "enter": {
      // On a link or a button, Enter does what it always does.
      const here = current()
      if ((key === "enter" && (target as Element).closest("a, button")) || !here?.matches(".question-row")) return false
      return go(`/q/${idOf(here)}`)
    }
    case "z": {
      const last = lastAnswered()
      used("keys")
      if (last) goTo(placeOf(last)!)
      return last !== undefined
    }
    case "/":
      used("keys")
      if (search.open) search.open()
      else overlay.set("menu")
      return true
    case "c": {
      const { pathname } = location
      return go(askPath({ topic: pathname.startsWith("/t/") ? pathname.slice(3) : null }))
    }
    case "?":
      overlay.set("keys")
      return true
    case "escape":
      if (!location.pathname.startsWith("/q/")) return false
      back("/")
      return true
    default:
      return false
  }
}

function go(to: string): true {
  used("keys")
  navigate(to)
  return true
}

function step(by: 1 | -1, hurried: boolean): boolean {
  const all = questions()
  if (all.length === 0) return false
  used("keys")
  const here = current()
  // If you have scrolled away, you start with what you see.
  const next = here && idOf(here) === cursor.id ? all[all.indexOf(here) + by] : here
  if (next) goTo(next, { hurried })
  return true
}

function choose(choice: Choice): boolean {
  const here = current()
  if (!here) return false
  // To change an answer you have to be on it. Nobody should do that by accident.
  if (!isOpen(here) && idOf(here) !== cursor.id) return true
  used("keys")
  answer(idOf(here), choice)
  return true
}

/** The question you are on. If it is out of sight, the first one in view, best of all one that is waiting for an answer. */
function current(): HTMLElement | null {
  const { top, bottom } = inSight()
  const isInView = (place: HTMLElement) => {
    const box = place.getBoundingClientRect()
    return box.bottom > top + 8 && box.top < bottom - 8
  }
  const here = cursor.id === null ? null : placeOf(cursor.id)
  if (here && isInView(here)) return here
  const seen = questions().filter(isInView)
  return seen.find(isOpen) ?? seen[0] ?? null
}
