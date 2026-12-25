import { answer, idOf, inSight, meantBy } from "./answering"
import { cursor, isWide } from "./cursor"
import { between, type Feel, isCalm, type Playing, play } from "./motion"
import { placeOf } from "./parts"
import { choiceOf, type Side } from "./reveal"

/**
 * A question can be pulled aside: to the right to agree, to the left to disagree. What you would
 * be saying appears in the space that opens up beside it. Once you have pulled far enough it
 * takes on its colour, and when you let go the question goes back to its place with your answer.
 */
const NAMES: Record<Side, string> = { agree: "Agree", pass: "Pass", disagree: "Disagree" }

/** A finger has to go this far before it is clear that it does not want to scroll. */
const CLEAR = 8
/** At the very edges of the screen, a finger wants to go back a page. */
const EDGE = 24
/** This far counts, and so does a shorter pull that is this fast, in pixels per second. */
const FAR = 84
const [SHORT, FAST] = [28, 480]
/** Between the question and what appears beside it. */
const GAP = 6
/** Nobody sees within this time that a question is making way for the next one, in milliseconds. */
const BLIND = 260
/** So long after a finger has gone, a browser may still make a click of it, in milliseconds. */
const [AFTER_PULL, AFTER_TAP] = [80, 300]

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
  /** Whether it is clear by now that the finger wants to pull. */
  follows: boolean
  /** There as soon as the question has left its place. */
  beside: Beside | null
  /** Nobody is pulling: it only shows that somebody could. */
  isHint?: boolean
  /** It had been pulled aside already when the finger came. So it takes a little more than that to count. */
  wasHint?: boolean
}

let pull: Pull | null = null
/** Questions on their way back. A finger can catch them. */
const returning = new WeakMap<HTMLElement, { playing: Playing; end: () => void }>()
let swallowUntil = 0
/** The question that was swiped last, and when that could be seen. */
let last: { row: HTMLElement; time: number } | null = null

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
      if (!event.isTrusted || performance.now() > swallowUntil) return
      swallowUntil = 0
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true },
  )
  // Once the page is zoomed in, a finger goes in all directions to look around.
  visualViewport?.addEventListener("resize", () => {
    document.documentElement.toggleAttribute("data-zoomed", isZoomed())
  })
  hintLater()
}

const isZoomed = (): boolean => (visualViewport?.scale ?? 1) > 1.01

function begin({ touches, timeStamp: time }: TouchEvent): void {
  const { target, clientX: x, clientY: y } = touches[0]!
  // That is pulled as well, but not aside (see src/lib/pull-out.ts).
  if ((target as Element).closest("[data-sign=sit]")) {
    letGo(null)
    return
  }
  let row = (target as Element).closest<HTMLElement>(".question-row")
  // Whoever swipes again this soon means the next one.
  if (row && row === last?.row && time - last.time < BLIND && cursor.id) row = placeOf(cursor.id)
  const trace = [{ x, time }]
  if (pull?.isHint && pull.row === row && touches.length === 1) {
    // It holds still for the finger, which may want to tap a button, to scroll or to pull.
    pull = { ...pull, x, y, from: pull.at, trace, isHint: false, wasHint: true }
    return
  }
  const isFirst = !pull || pull.isHint
  letGo(null)
  // A second finger is there to zoom.
  if (!isFirst || touches.length > 1 || isZoomed()) return
  if (!row || x < EDGE || x > innerWidth - EDGE) return
  const card = row.querySelector<HTMLElement>(".card")!
  pull = { row, card, x, y, from: 0, at: 0, trace, follows: false, beside: null }

  const back = returning.get(card)
  if (!back) return
  pull.from = back.playing.now().left
  back.end()
  start(pull)
}

function move(event: TouchEvent): void {
  if (!pull || pull.isHint) return
  const { clientX: x, clientY: y } = event.touches[0]!
  if (!pull.follows) {
    const [dx, dy] = [x - pull.x, y - pull.y]
    if (Math.hypot(dx, dy) < CLEAR) return
    if (Math.abs(dx) < Math.abs(dy) * 1.2) {
      letGo(null)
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
  pull.follows = true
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
  pull.beside.count(free > 0 && at >= (pull.beside.counts ? FAR - 10 : FAR), pull.isHint)
}

function end({ touches, timeStamp }: TouchEvent): void {
  if (!pull || pull.isHint || touches.length > 0) return
  if (!pull.follows) {
    if (pull.wasHint) tap(pull)
    pull = null
    return
  }
  const { row, at, from, trace, beside, wasHint } = pull
  const speed = speedOf(trace, timeStamp)
  const [outwards, side] = [speed * Math.sign(at), beside!.side]
  const thrown = Math.abs(at) > SHORT && outwards > FAST && side !== said(row)
  // Whoever is on the way back has changed their mind.
  const far = beside!.counts && outwards > -FAST && !(wasHint && Math.abs(at - from) < SHORT)
  const counts = thrown || far
  if (counts) learned()
  letGo(counts ? side : null, speed)
  // Both count from here: a slow phone has taken a while to get this far, and nothing could be seen or clicked before.
  const now = performance.now()
  swallowUntil = now + AFTER_PULL
  if (counts) last = { row, time: now }
}

/**
 * A tap while the question was showing that it can be pulled aside. Somebody may have aimed at what they
 * saw, or at what was there before it began to move. If that is the same, it counts. If not, nobody can
 * know what they meant, and the question only goes home.
 */
function tap({ row, x, y, at }: Pull): void {
  const [seen, meant] = [x, x + at].map((clientX) => meantBy(row, { clientX, clientY: y }))
  const [link, resting] = [x, x + at].map((x) => document.elementFromPoint(x, y)?.closest<HTMLElement>("a"))
  letGo(null)
  if (seen && seen === meant) {
    row.dataset.pulled = "back"
    answer(idOf(row), choiceOf(seen))
  } else if (!seen && !meant && link === resting) link?.click()
  swallowUntil = performance.now() + AFTER_TAP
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
  const { row, card, at, beside } = pull
  pull = null
  if (!beside) return
  let isPart = false
  if (side) {
    beside.count(true)
    row.dataset.pulled = "back"
    const { offsetHeight: height } = row
    // What you have pulled out becomes a part of the result, unless that is at the other end of the line.
    const label = isWide() || said(row) ? undefined : beside.element
    const feel = answer(idOf(row), choiceOf(side), { pulled: true, label })
    isPart = label !== undefined && said(row) !== undefined
    if (!isPart) beside.shrink(height, feel)
  }
  // The answer is given, and only now does the question go back, at the speed at which you let it go.
  const back = { from: at, speed }
  const playing = play(card, { transform: (left) => `translateX(${left}px)` }, "settle", back)
  card.style.removeProperty("transform")
  // The result does not go along with it: it is on its way to its place already.
  const answers = card.querySelector<HTMLElement>(".answers")!
  const stay = { transform: (left: number) => `translateX(${-left}px)` }
  const staying = isPart ? play(answers, stay, "settle", back) : undefined
  if (isPart) beside.remove()
  else beside.close(at, speed)
  const end = () => {
    clearTimeout(timer)
    returning.delete(card)
    playing.cancel()
    beside.remove()
    delete row.dataset.pulled
    // Caught by a finger on the way, it catches up.
    const { left = 0 } = staying?.now() ?? {}
    staying?.cancel()
    if (Math.abs(left) > 1) play(answers, stay, "swift", { from: left })
  }
  const timer = setTimeout(end, playing.lasts)
  returning.set(card, { playing, end })
}

/** Remembers whether somebody knows that questions can be pulled aside. */
const KNOWN = "cohere:swipes"
function isKnown(): boolean {
  try {
    return localStorage.getItem(KNOWN) !== null
  } catch {
    return true
  }
}
function learned(): void {
  watching?.abort()
  clearTimeout(hintTimer)
  try {
    localStorage.setItem(KNOWN, "yes")
  } catch {
    // Then it is shown again on the next visit.
  }
}

/** How long nothing has to happen before the hint, how long it takes, and how far it goes: until it would count. */
const [QUIET_MS, HINT_MS, HINT_PX] = [1500, 2600, FAR + 8]
let hintTimer = 0
let watching: AbortController | undefined

/** From standing still to standing still, softly, between two parts of the time it takes. */
function ease(part: number, from: number, to: number): number {
  const t = Math.min(1, Math.max(0, (part - from) / (to - from)))
  return t ** 3 * (t * (t * 6 - 15) + 10)
}
/** To one side, and a moment there to read what it says, across to the other, and home again. */
const sway = (part: number): number => ease(part, 0, 0.24) - 2 * ease(part, 0.36, 0.66) + ease(part, 0.78, 1)

/**
 * On a phone nobody would guess that a question can be pulled aside. So the first one shows it,
 * once: it leans to one side and to the other, as if a finger were trying it out. It waits until
 * you have had a moment to look, and stops as soon as you do anything.
 */
function hintLater(): void {
  if (isKnown() || isCalm() || !matchMedia("(hover: none) and (pointer: coarse)").matches) return
  watching = new AbortController()
  const quietly = { capture: true, passive: true, signal: watching.signal }
  addEventListener("pointerdown", () => clearTimeout(hintTimer), quietly)
  for (const type of ["pointerup", "pointercancel", "scroll", "keydown"]) addEventListener(type, postpone, quietly)
  postpone()
}
function postpone(): void {
  clearTimeout(hintTimer)
  hintTimer = window.setTimeout(hint, QUIET_MS)
}
function hint(): void {
  const row = document.querySelector<HTMLElement>(".question-row[data-current]:not([data-answered])")
  const box = row?.getBoundingClientRect()
  const { top, bottom } = inSight()
  if (!row || !box || box.top < top || box.bottom > bottom || pull || document.hidden || isZoomed()) return
  const card = row.querySelector<HTMLElement>(".card")!
  const mine: Pull = { row, card, x: 0, y: 0, from: 0, at: 0, trace: [], follows: false, beside: null, isHint: true }
  pull = mine
  row.dataset.pulled = "aside"
  const begun = performance.now()
  const lean = () => {
    if (pull !== mine) return
    const part = (performance.now() - begun) / HINT_MS
    if (part > 0.5) learned()
    if (part >= 1) return letGo(null)
    follow(mine, sway(part) * HINT_PX)
    requestAnimationFrame(lean)
  }
  lean()
}

/** Sign and word come up as there is room for them: nothing at `from`, and all of it at `to`. */
const shown = (at: number, from: number, to: number): number => Math.min(1, Math.max(0, (at - from) / (to - from)))

/** What appears beside a question while it is pulled aside. */
class Beside {
  readonly side: Side
  counts = false
  readonly element = document.createElement("div")
  /** How wide it has to be for the whole word. */
  readonly #room: number

  constructor(row: HTMLElement, side: Side) {
    this.side = side
    this.element.className = "beside"
    this.element.dataset.side = side
    this.element.setAttribute("aria-hidden", "true")
    const sign = row.querySelector(`.answer[data-side="${side}"] .mark`)!.cloneNode(true)
    const name = document.createElement("span")
    name.className = "word"
    name.textContent = NAMES[side]
    this.element.append(sign, name)
    row.append(this.element)
    this.#room = GAP + name.offsetWidth + 6
  }

  show(at: number): void {
    const { style } = this.element
    style.width = `${Math.max(0, at - GAP)}px`
    style.opacity = String(shown(at, GAP, GAP + 10))
    const [sign, word] = this.element.children as unknown as [HTMLElement, HTMLElement]
    sign.style.opacity = String(this.#sign(at))
    word.style.opacity = String(this.#word(at))
    // Until there is a word below it, the sign is in the middle.
    sign.style.translate = `0 ${(1 - this.#word(at)) * 0.5625}rem`
  }
  #sign(at: number): number {
    return shown(at, 24, 48)
  }
  #word(at: number): number {
    return shown(at, this.#room, Math.max(this.#room + 6, FAR - 4))
  }

  count(counts: boolean, quietly = false): void {
    if (counts === this.counts) return
    this.counts = counts
    this.element.toggleAttribute("data-counts", counts)
    if (!counts) return
    if (!quietly) navigator.vibrate?.(10)
    play(this.element.firstElementChild!, { transform: (left) => `scale(${1.2 - left * 0.2})` }, "pop")
  }

  /** The question becomes lower with its answer, and so does this, as the next one comes up below it. */
  shrink(from: number, feel: Feel): void {
    const to = this.element.offsetHeight
    if (from !== to) play(this.element, { height: (left) => `${between(from, to, left)}px` }, feel)
  }

  close(from: number, speed: number): void {
    // How much of it there still is. Thrown back too far, the question is on the other side of it for a moment.
    const rest = (left: number) => (Math.sign(left) === Math.sign(from) ? Math.abs(left) : 0)
    const width = (left: number) => `${Math.max(0, rest(left) - GAP)}px`
    const opacity = (left: number) => shown(rest(left), GAP, GAP + 10)
    const [sign, word] = this.element.children as unknown as [HTMLElement, HTMLElement]
    play(this.element, { width, opacity }, "settle", { from, speed })
    play(sign, { opacity: (left) => this.#sign(rest(left)) }, "settle", { from, speed })
    play(word, { opacity: (left) => this.#word(rest(left)) }, "settle", { from, speed })
    for (const each of [this.element, sign, word]) each.style.opacity = "0"
    this.element.style.width = isCalm() ? "0" : ""
  }

  remove(): void {
    this.element.remove()
  }
}
