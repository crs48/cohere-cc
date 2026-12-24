import type { Choice } from "../../shared/protocol.ts"
import { answer, idOf } from "./answering"
import { isCalm, type Playing, play } from "./motion"
import { SIDES, type Side } from "./reveal"

/**
 * A question can be pulled aside: to the right to agree, to the left to disagree. What you would
 * be saying appears in the space that opens up beside it. Once you have pulled far enough it
 * takes on its colour, and when you let go the question goes back to its place with your answer.
 */
const NAMES: Record<Side, string> = { disagree: "Disagree", pass: "Pass", agree: "Agree" }

/** A finger has to go this far before it is clear that it does not want to scroll. */
const CLEAR = 8
/** At the very edges of the screen, a finger wants to go back a page. */
const EDGE = 24
/** This far counts, and so does a shorter pull that is this fast, in pixels per second. */
const FAR = 84
const [SHORT, FAST] = [28, 480]
/** Between the question and what appears beside it. */
const GAP = 6

interface Pull {
  row: HTMLElement
  card: HTMLElement
  /** Where the finger was when the question began to follow it, and where the question was then. */
  x: number
  y: number
  from: number
  /** Where the question is now, and where the finger has been lately. */
  at: number
  trace: { x: number; time: number }[]
  /** Whether it follows the finger yet. */
  going: boolean
  beside: Beside | null
}

let pull: Pull | null = null
/** Questions on their way back. A finger can catch them. */
const returning = new WeakMap<HTMLElement, { playing: Playing; end: () => void }>()
let swallowUntil = 0

export function listenToSwipes(): void {
  addEventListener("touchstart", begin, { passive: true })
  // Not passive: while a question follows the finger, the page must not scroll.
  addEventListener("touchmove", move, { passive: false })
  addEventListener("touchend", end, { passive: true })
  addEventListener("touchcancel", () => letGo(null), { passive: true })
  // Letting go of a question is not a tap on what happens to be there.
  addEventListener(
    "click",
    (event) => {
      if (performance.now() > swallowUntil) return
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true },
  )
}

function begin({ touches, timeStamp: time }: TouchEvent): void {
  // A second finger is there to zoom. And once the page is zoomed in, one finger is there to look around.
  if (pull || touches.length > 1 || (visualViewport?.scale ?? 1) > 1.01) {
    letGo(null)
    return
  }
  const { target, clientX: x, clientY: y } = touches[0]!
  const row = (target as Element).closest<HTMLElement>(".question-row")
  if (!row || x < EDGE || x > innerWidth - EDGE) return
  const card = row.querySelector<HTMLElement>(".card")!
  pull = { row, card, x, y, from: 0, at: 0, trace: [{ x, time }], going: false, beside: null }

  const back = returning.get(card)
  if (!back) return
  pull.from = back.playing.now().left
  back.end()
  start(pull)
}

function move(event: TouchEvent): void {
  if (!pull) return
  const { clientX: x, clientY: y } = event.touches[0]!
  if (!pull.going) {
    const [dx, dy] = [x - pull.x, y - pull.y]
    if (Math.hypot(dx, dy) < CLEAR) return
    if (Math.abs(dx) < Math.abs(dy) * 1.2) {
      pull = null
      return
    }
    // It begins where it is, without a jump.
    pull.x += Math.sign(dx) * CLEAR
    start(pull)
  }
  if (event.cancelable) event.preventDefault()
  pull.trace.push({ x, time: event.timeStamp })
  follow(pull, x - pull.x + pull.from)
}

function start(pull: Pull): void {
  pull.going = true
  pull.row.dataset.pulled = "aside"
  follow(pull, pull.from)
}

/** What you have said already you cannot say again. Then the question only gives way a little. */
const said = (row: HTMLElement): Side | undefined =>
  row.querySelector<HTMLElement>('.answer[aria-pressed="true"]')?.dataset.side as Side | undefined

function follow(pull: Pull, wanted: number): void {
  const side: Side = wanted < 0 ? "disagree" : "agree"
  if (pull.beside?.side !== side) {
    pull.beside?.remove()
    pull.beside = new Beside(pull.row, side)
  }
  const far = Math.abs(wanted)
  const free = side === said(pull.row) ? 0 : Math.min(innerWidth * 0.4, 220)
  // From there on it only follows reluctantly.
  const at = far <= free ? far : free + 60 * (1 - 60 / (far - free + 60))
  pull.at = Math.sign(wanted) * at
  pull.card.style.transform = `translateX(${pull.at}px)`
  pull.beside.show(at)
  // Once it counts, it does not stop counting because a finger trembles.
  pull.beside.count(free > 0 && at >= (pull.beside.counts ? FAR - 10 : FAR))
}

function end({ touches, timeStamp }: TouchEvent): void {
  if (!pull || touches.length > 0) return
  if (!pull.going) {
    pull = null
    return
  }
  const { row, at, trace, beside } = pull
  const speed = speedOf(trace, timeStamp)
  const [outwards, side] = [speed * Math.sign(at), beside!.side]
  const thrown = Math.abs(at) > SHORT && outwards > FAST && side !== said(row)
  // Whoever is on the way back has changed their mind.
  const counts = thrown || (beside!.counts && outwards > -FAST)
  swallowUntil = performance.now() + 80
  letGo(counts ? side : null, speed)
}

/** How fast the finger was going at the end. */
function speedOf(trace: Pull["trace"], time: number): number {
  const lately = trace.filter((each) => time - each.time < 90)
  if (lately.length < 2) return 0
  const [first, last] = [lately[0]!, lately.at(-1)!]
  return ((last.x - first.x) / Math.max(1, last.time - first.time)) * 1000
}

function letGo(side: Side | null, speed = 0): void {
  if (!pull) return
  const { row, card, at, going, beside } = pull
  pull = null
  if (!going) return
  beside!.keepHeight()
  if (side) {
    beside!.count(true)
    row.dataset.pulled = "back"
    answer(idOf(row), (SIDES.indexOf(side) - 1) as Choice, { pulled: true })
  }
  // The answer is given, and only now does the question go back, at the speed at which you let it go.
  const playing = play(card, { transform: (left) => `translateX(${left}px)` }, "settle", { from: at, speed })
  card.style.removeProperty("transform")
  beside!.close(at, speed)
  const end = () => {
    clearTimeout(timer)
    returning.delete(card)
    playing.cancel()
    beside!.remove()
    delete row.dataset.pulled
  }
  const timer = setTimeout(end, playing.lasts)
  returning.set(card, { playing, end })
}

/** Icon and word come up as there is room for them. */
const shown = (at: number): number => Math.min(1, Math.max(0, (at - 20) / (FAR - 30)))

/** What appears beside a question while it is pulled aside. */
class Beside {
  readonly side: Side
  counts = false
  readonly #element = document.createElement("div")

  constructor(row: HTMLElement, side: Side) {
    this.side = side
    this.#element.className = "beside"
    this.#element.dataset.side = side
    this.#element.setAttribute("aria-hidden", "true")
    const glyph = row.querySelector(`.answer[data-side="${side}"] .glyph`)!.cloneNode(true)
    const name = document.createElement("span")
    name.textContent = NAMES[side]
    this.#element.append(glyph, name)
    row.append(this.#element)
  }

  show(at: number): void {
    const { style } = this.#element
    style.width = `${Math.max(0, at - GAP)}px`
    style.setProperty("--shown", String(shown(at)))
  }

  count(counts: boolean): void {
    if (counts === this.counts) return
    this.counts = counts
    this.#element.toggleAttribute("data-counts", counts)
    if (!counts) return
    navigator.vibrate?.(10)
    play(this.#element.firstElementChild!, { transform: (left) => `scale(${1.2 - left * 0.2})` }, "pop")
  }

  /** The question may become lower with its answer, but not what is about to vanish beside it. */
  keepHeight(): void {
    this.#element.style.height = `${this.#element.offsetHeight}px`
  }

  close(from: number, speed: number): void {
    const width = (left: number) =>
      `${Math.max(0, Math.abs(left) - GAP) * (Math.sign(left) === Math.sign(from) ? 1 : 0)}px`
    const opacity = (left: number) => shown(Math.abs(left))
    play(this.#element, { width }, "settle", { from, speed })
    for (const child of this.#element.children) play(child, { opacity }, "settle", { from, speed })
    this.#element.style.width = isCalm() ? "0" : ""
  }

  remove(): void {
    this.#element.remove()
  }
}
