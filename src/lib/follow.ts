import { flushSync } from "react-dom"
import { goTo, idOf, inSight, isOpen, open, questions } from "./answering"
import { cursor, isWide, lastInput, used } from "./cursor"
import { measureAll } from "./far-away"
import { isGuarded, isUnderway, isWherePut } from "./glide"
import { play, still } from "./motion"
import { placeOf } from "./parts"
import { withCue } from "./reveal"

/**
 * Which question you are on follows whatever you do: the mouse you move, the page you scroll, the
 * focus you send ahead with the Tab key. The other keys have a file of their own.
 */
export function follow(): void {
  const passive = { passive: true, capture: true }
  addEventListener("pointerdown", (event) => used(event.pointerType === "mouse" ? "mouse" : "touch"), passive)
  addEventListener("pointermove", move, passive)
  addEventListener("wheel", wheel, passive)
  addEventListener("scroll", scrolled, passive)
  for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
    addEventListener(
      type,
      (event) => {
        fingers = event.touches.length
        if (fingers > 0 || !isHeld) return
        isHeld = false
        scrolled()
      },
      passive,
    )
  }
  addEventListener("keydown", (event) => event.key === "Tab" && used("keys"), passive)
  addEventListener("click", () => {
    const row = lastInput() === "mouse" && document.elementFromPoint(pointer.x, pointer.y)?.closest(".question-row")
    if (row) spent = (row as HTMLElement).dataset.answered === undefined ? null : idOf(row as HTMLElement)
  })
  addEventListener("focusin", focused)
  for (const type of ["keydown", "pointermove", "pointerup", "scroll"]) addEventListener(type, noteLater, passive)
  addEventListener("resize", keepInPlace)
}

const { dataset } = document.documentElement
/** Where the mouse was when you used it last. */
let pointer = { x: -1, y: -1 }
/** A hand that types may brush against the mouse. That does not count until it has gone this far, in pixels. */
const BRUSH = 6
/** The question you have just answered with the mouse. You are on the next one, even if the mouse is still here. */
let spent: string | null = null
/**
 * Until the mouse gets there, a question says what it is about where its answers are going to be. Whoever clicks right
 * after that has aimed at those words. So for a moment, in milliseconds, a click there opens the question, as it does
 * everywhere else on the line. Whoever has been at the answers of this list for that long already knows what to expect.
 */
const SURPRISE_MS = 350
let atAnswers: { of: Element; since: number } | null = null
let surprising: HTMLElement | null = null
let surprise = 0
let wheeled = Number.NEGATIVE_INFINITY
let fingers = 0
/** The page has stopped, but there is still a finger on it. */
let isHeld = false

function move({ pointerType, clientX: x, clientY: y, target }: PointerEvent): void {
  if (pointerType !== "mouse") return
  // Sometimes it is the page that has moved, and not the mouse.
  const far = Math.hypot(x - pointer.x, y - pointer.y)
  if (far === 0 || (far < BRUSH && lastInput() === "keys")) return
  pointer = { x, y }
  used("mouse")
  hover(target as Element | null)
}

/** Whoever turns the wheel is looking around with the mouse. But a page may still roll on after a key was pressed. */
function wheel(): void {
  const now = performance.now()
  if (now - wheeled > SETTLED_MS) used("mouse")
  wheeled = now
}

/** Where every question is one line, the one under the mouse is the one you are on. */
function hover(target: Element | null): void {
  if (!isWide() || isGuarded()) return
  const row = target?.closest<HTMLElement>(".question-row")
  const [list, answers, now] = [row?.parentElement, row?.querySelector<HTMLElement>(".answers"), performance.now()]
  if (!list || !answers || pointer.x < answers.getBoundingClientRect().left - 8) atAnswers = null
  else if (atAnswers?.of !== list) atAnswers = { of: list, since: now }
  if (!row || idOf(row) !== spent) spent = null
  if (!row || idOf(row) === cursor.id || idOf(row) === spent) return
  const last = cursor.id === null ? null : placeOf(cursor.id)?.querySelector(".lens")
  withCue({ delay: 0, feel: "swift", hover: true }, () => flushSync(() => cursor.set(idOf(row))))
  // A mouse leaves the highlight behind. Otherwise it is one that goes from question to question.
  if (last) play(last, { opacity: (left) => left }, "swift")
  still(row.querySelector(".lens")!)
  if (atAnswers && now - atAnswers.since < SURPRISE_MS) surprised(answers!)
}

function surprised(answers: HTMLElement): void {
  delete surprising?.dataset.new
  surprising = answers
  answers.dataset.new = ""
  clearTimeout(surprise)
  surprise = window.setTimeout(() => delete answers.dataset.new, SURPRISE_MS)
}

let frame = 0
let timer = 0
const SETTLED_MS = 130

function scrolled(): void {
  if (lastInput() === "mouse" && isWide()) {
    // The list went by under the mouse.
    if (performance.now() - wheeled > 200) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => hover(document.elementFromPoint(pointer.x, pointer.y)))
    return
  }
  if (lastInput() === "keys" || isWherePut()) return
  clearTimeout(timer)
  timer = window.setTimeout(settle, SETTLED_MS)
}

/** You have scrolled away from the question you were on. The next one that is waiting where you are now opens. */
function settle(): void {
  isHeld = fingers > 0
  if (isHeld) return
  if (dataset.gliding !== undefined || isUnderway()) {
    // Nothing is where it seems to be yet.
    timer = window.setTimeout(settle, SETTLED_MS)
    return
  }
  const { top, bottom } = inSight()
  const isInView = (place: HTMLElement) => {
    const box = place.getBoundingClientRect()
    return box.top >= top - 8 && box.bottom <= bottom + 8
  }
  const here = cursor.id === null ? null : placeOf(cursor.id)
  if (here && isInView(here)) return
  const middle = top + (bottom - top) * 0.45
  const distance = (place: HTMLElement) => {
    const box = place.getBoundingClientRect()
    return Math.abs((box.top + box.bottom) / 2 - middle)
  }
  const [nearest] = questions()
    .filter((place) => place.matches(".question-row") && isOpen(place) && isInView(place))
    .sort((a, b) => distance(a) - distance(b))
  if (nearest) open(idOf(nearest))
}

/** Where the question you are on was a moment ago, and how wide the window was. */
let spot: { id: string; top: number } | null = null
let isNoting = false
let width = innerWidth

function noteLater(): void {
  if (isNoting) return
  isNoting = true
  setTimeout(() => {
    isNoting = false
    const here = cursor.id === null ? null : placeOf(cursor.id)
    spot = here && { id: idOf(here), top: here.getBoundingClientRect().top }
  }, 250)
}

/** In a wider or narrower window every question has another height. The one you are on stays where it is. */
function keepInPlace(): void {
  if (innerWidth === width) return
  width = innerWidth
  measureAll()
  const here = spot && placeOf(spot.id)
  const { top, bottom } = inSight()
  if (!here || spot!.top < top || spot!.top > bottom) return
  const box = here.getBoundingClientRect()
  scrollBy(0, box.top - Math.max(top, Math.min(spot!.top, bottom - box.height)))
}

function focused({ target }: FocusEvent): void {
  if (lastInput() !== "keys") return
  const place = (target as Element).closest<HTMLElement>("[data-question]")
  if (place && idOf(place) !== cursor.id) goTo(place, { focus: false })
}
