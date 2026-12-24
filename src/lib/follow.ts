import { flushSync } from "react-dom"
import { goTo, idOf, inSight, isOpen, open, placeOf, questions } from "./answering"
import { cursor, isWide, lastInput, used } from "./cursor"
import { withCue } from "./reveal"

/**
 * Which question you are on follows whatever you do: the mouse you move, the page you scroll, the
 * focus you send ahead with the Tab key. The other keys have a file of their own.
 */
export function follow(): void {
  const passive = { passive: true, capture: true }
  addEventListener("pointerdown", (event) => used(event.pointerType === "mouse" ? "mouse" : "touch"), passive)
  addEventListener("pointermove", move, passive)
  addEventListener("wheel", () => (wheeled = performance.now()), passive)
  addEventListener("scroll", scrolled, passive)
  for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
    addEventListener(
      type,
      (event) => {
        fingers = event.touches.length
        if (fingers === 0) scrolled()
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
}

const { dataset } = document.documentElement
let pointer = { x: -1, y: -1 }
/** The question you have just answered with the mouse. You are on the next one, even if the mouse is still here. */
let spent: string | null = null
let wheeled = Number.NEGATIVE_INFINITY
let fingers = 0

function move({ pointerType, clientX: x, clientY: y, target }: PointerEvent): void {
  if (pointerType !== "mouse") return
  // Sometimes it is the page that has moved, and not the mouse.
  if (x === pointer.x && y === pointer.y) return
  pointer = { x, y }
  used("mouse")
  hover(target as Element | null)
}

/** Where every question is one line, the one under the mouse is the one you are on. */
function hover(target: Element | null): void {
  if (!isWide() || dataset.guard !== undefined) return
  const row = target?.closest<HTMLElement>(".question-row")
  if (!row || idOf(row) !== spent) spent = null
  if (!row || idOf(row) === cursor.id || idOf(row) === spent) return
  withCue({ delay: 0, feel: "swift", hover: true }, () => flushSync(() => cursor.set(idOf(row))))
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
  if (lastInput() === "keys") return
  clearTimeout(timer)
  timer = window.setTimeout(settle, SETTLED_MS)
}

/** You have scrolled away from the question you were on. The next one that is waiting where you are now opens. */
function settle(): void {
  if (fingers > 0 || dataset.gliding !== undefined) return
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

function focused({ target }: FocusEvent): void {
  if (lastInput() !== "keys") return
  const place = (target as Element).closest<HTMLElement>("[data-question]")
  if (place && idOf(place) !== cursor.id) goTo(place, { focus: false })
}
