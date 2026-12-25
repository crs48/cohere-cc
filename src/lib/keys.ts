import type { Choice } from "../../shared/protocol.ts"
import { answer, goTo, goToEnd, idOf, isOpen, lastAnswered, onHand, questions, undo, wayOn } from "./answering"
import { askPath } from "./asking"
import { care, revisit } from "./caring"
import { cursor, used } from "./cursor"
import { overlay } from "./overlay"
import { listEnd, placeOf } from "./parts"
import { openUp } from "./pull-out"
import { giveWay } from "./reveal"
import { back, navigate } from "./router"
import { sitting } from "./sitting"

/** What the keys do, as it says in the list of shortcuts. */
export const SHORTCUTS: { title: string; keys: { keys: string[][]; does: string }[] }[] = [
  {
    title: "Answer",
    keys: [
      { keys: [["A"]], does: "Agree" },
      { keys: [["S"]], does: "Pass" },
      { keys: [["D"]], does: "Disagree" },
      { keys: [["W"]], does: "Care a lot, or a little" },
      { keys: [["R"]], does: "Revisit later" },
      { keys: [["M"]], does: "Sit with it" },
      { keys: [["⇧", "A"]], does: "Agree and care a lot" },
      { keys: [["⇧", "S"]], does: "Pass and revisit" },
      { keys: [["Z"]], does: "Back to your last answer" },
      { keys: [["⌫"], ["⌘", "Z"]], does: "Take it back" },
    ],
  },
  {
    title: "Move",
    keys: [
      { keys: [["J"], ["↓"]], does: "Next" },
      { keys: [["K"], ["↑"]], does: "Previous" },
      { keys: [["Enter"], ["O"]], does: "Open" },
      { keys: [["Esc"]], does: "Go back" },
    ],
  },
  {
    title: "Go anywhere",
    keys: [
      { keys: [["⌘", "K"]], does: "Find anything" },
      { keys: [["/"]], does: "Search questions" },
      { keys: [["C"]], does: "Ask a question" },
      { keys: [["G", "Q"]], does: "Questions" },
      { keys: [["G", "T"]], does: "Topics" },
      { keys: [["G", "P"]], does: "People" },
      { keys: [["G", "Y"]], does: "You" },
      { keys: [["?"]], does: "Keyboard shortcuts" },
    ],
  },
]

/** Where G takes you, with the key that comes after it. */
const PLACES: Record<string, string> = { q: "/", t: "/topics", p: "/people", y: "/you" }
const SEQUENCE_MS = 1200
let going = Number.NEGATIVE_INFINITY

export const CHOICES: Record<string, Choice> = { a: 1, s: 0, d: -1 }
const STEPS: Record<string, 1 | -1> = { j: 1, arrowdown: 1, k: -1, arrowup: -1 }

/** What "/" does here. Pages that have a search of their own say so. Closing it returns whether there was one. */
export const search: { open: (() => void) | null; close: (() => boolean) | null } = { open: null, close: null }

/** What somebody types while the command menu is still on its way, and whether they have finished already. */
export const early = { text: "", isSent: false }

/** Goes through whatever a page has instead of questions. */
export const walk: { step: ((by: 1 | -1, hurried: boolean) => void) | null } = { step: null }

/** Where the keys mean something else. The list of shortcuts is there to try them out, so it lets them through. */
const BUSY = "input, textarea, select, [role=dialog]:not([data-shortcuts]), [role=alertdialog]"
/** What has been closed takes no more keys, though you can still see it fade. */
const isBusy = (target: Element): boolean => target.closest(BUSY) !== null && target.closest("[data-closed]") === null

export function listenToKeys(): void {
  addEventListener("focusin", noticeTyping)
  addEventListener("focusout", noticeTyping)
  addEventListener("keydown", (event) => {
    // Whoever sits with a question has nothing else in front of them (see src/components/sit.tsx).
    if (event.defaultPrevented || event.isComposing || sitting.get()) return
    const key = event.key.toLowerCase()
    if (key === "k" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      Object.assign(early, { text: "", isSent: false })
      overlay.set(overlay.get() === "menu" ? null : "menu")
      return
    }
    if (key === "escape" && leaveField(event)) return
    if (isBusy(event.target as Element) || event.altKey) return
    if (event.metaKey || event.ctrlKey) {
      if (key !== "z" || event.shiftKey || event.repeat || overlay.get() === "menu") return
      used("keys")
      if (undo()) event.preventDefault()
      return
    }
    if (overlay.get() === "menu" ? typeAhead(event.key) : press(key, event)) event.preventDefault()
  })
}

/**
 * While somebody types, the letters on the buttons are not shown, since they do not answer then. The style sheet could
 * find that out by itself, but it would search the whole page for a field after every answer.
 */
function noticeTyping({ type, target }: FocusEvent): void {
  const isTyping = type === "focusin" && (target as Element).matches("input, textarea")
  document.documentElement.toggleAttribute("data-typing", isTyping)
}

/** Where a question is written, the first Esc leaves the field, and the next one the page. With nothing in it, one is enough. */
function leaveField(event: KeyboardEvent): boolean {
  const field = event.target as HTMLElement
  if (!field.matches("main .composer :is(textarea, select)")) return false
  field.blur()
  return (field instanceof HTMLTextAreaElement && field.value !== "") || press("escape", event)
}

/** From the moment you have asked for the command menu, what you type is meant for it, and not for the page. */
function typeAhead(key: string): boolean {
  if (key === "Escape") overlay.set(null)
  else if (key === "Backspace") early.text = early.text.slice(0, -1)
  else if (key === "Enter") early.isSent = true
  else if (key.length === 1) early.text += key
  else return false
  return true
}

/** Returns whether the key did something. */
function press(key: string, { repeat, target, shiftKey }: KeyboardEvent): boolean {
  const after = performance.now() - going < SEQUENCE_MS
  going = Number.NEGATIVE_INFINITY
  if (after && PLACES[key]) return go(PLACES[key])

  if (key in STEPS) return step(STEPS[key]!, repeat)
  // A key that is held down must not go on and answer everything there is, or take it all back.
  if (repeat) return key in CHOICES || key === "backspace"
  if (key in CHOICES) return choose(CHOICES[key]!, shiftKey)
  switch (key) {
    case "g":
      going = performance.now()
      return true
    case "o":
    case "enter": {
      const here = onHand()
      const row = (target as Element).closest(".question-row")
      // On a link or a button, Enter does what it always does, unless you have scrolled away from it.
      if (key === "enter" && (target as Element).closest("a, button") && (!row || row === here)) return false
      if (!here?.matches(".question-row")) return false
      return isOnIt(here) ? go(`/q/${idOf(here)}`) : true
    }
    case "w":
      return sayMore(care)
    case "r":
      return sayMore(revisit)
    case "m": {
      const here = isAtEnd() ? null : onHand()
      if (!here) return false
      if (!isOnIt(here)) return true
      used("keys")
      openUp(idOf(here))
      return true
    }
    case "z": {
      const [last, here] = [lastAnswered(), onHand()]
      used("keys")
      if (last) goTo(placeOf(last)!)
      else if (here) giveWay(here, -1)
      return true
    }
    case "backspace": {
      used("keys")
      const here = undo() ? null : onHand()
      if (here) giveWay(here, -1)
      return true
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
      overlay.set(overlay.get() === "keys" ? null : "keys")
      return true
    case "escape":
      if (overlay.get() === "keys") {
        overlay.set(null)
        return true
      }
      if (search.close?.()) return true
      // Everything begins with the list of all questions, so there is no way back from there.
      if (location.pathname === "/") return false
      used("keys")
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

/**
 * No key does anything to a question you have not pointed at. After you have scrolled away, the
 * first one only puts you on what you see.
 */
function isOnIt(here: HTMLElement): boolean {
  if (idOf(here) === cursor.id) return true
  used("keys")
  goTo(here, { stays: true })
  return false
}

export function step(by: 1 | -1, hurried = false): boolean {
  if (walk.step) {
    walk.step(by, hurried)
    return true
  }
  const [all, end] = [questions(), wayOn()]
  if (all.length === 0 && !end) return false
  used("keys")
  if (isAtEnd()) {
    if (by < 0 && all.length > 0) goTo(all.at(-1)!)
    else if (!hurried) giveWay(end!, by)
    return true
  }
  const here = onHand()
  // If you have scrolled away, you start with what you see.
  const isOn = here !== null && idOf(here) === cursor.id
  const next = isOn ? all[all.indexOf(here) + by] : here
  if (next) goTo(next, { hurried, stays: !isOn })
  // After the last question comes what you can do next. Whoever holds the key down stops before it.
  else if (by > 0 && end && !hurried) goToEnd()
  else if (here && !hurried) giveWay(here, by)
  return true
}

/** Whether the keys are on what comes after the last question. */
const isAtEnd = (): boolean => listEnd()?.contains(document.activeElement) ?? false

/** With the shift key, an answer comes with what is said most often about it. */
function choose(choice: Choice, withMore: boolean): boolean {
  if (isAtEnd()) {
    giveWay(wayOn()!, 1)
    return true
  }
  const here = onHand()
  if (!here) return false
  if (!isOnIt(here)) return true
  used("keys")
  answer(idOf(here), choice, withMore ? { marks: choice === 0 ? { revisit: true } : { care: 1 } } : {})
  return true
}

/** It is about the question you are on, or about the last one you have answered, if you have gone on from there. */
function sayMore(what: (id: string) => void): boolean {
  const here = isAtEnd() ? null : onHand()
  if (here && !isOnIt(here)) return true
  used("keys")
  const id = here && !isOpen(here) ? idOf(here) : lastAnswered()
  if (id) what(id)
  else if (here) giveWay(here, -1)
  return true
}
