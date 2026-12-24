import { flushSync } from "react-dom"
import { slideFrom } from "./highlight"
import { type Feel, isCalm, lasts, type Playing, play } from "./motion"

/**
 * The list never moves by halves. Whatever happens, everything takes its new place at once, and
 * is then shown on its way there from where you last saw it. So a finger always hits what is
 * really there, one change can begin in the middle of another, and the browser can do all the
 * drawing without this page's help.
 */
const MOVES = ".question-row, [data-moves]"
/** Just after an answer, a second tap by accident must not hit the question that slides in. */
const GUARD_MS = 260

export interface Place {
  top: number
  height: number
  /** How fast it is moving already, in pixels per second. */
  speed: number
}
interface Options {
  feel: Feel
  /** How far the page should scroll, once everything has its new place. */
  scroll?: () => number
  /** Seconds to wait, so that you see what you did before it moves off. */
  delay?: number
  guarded?: boolean
  /** Where the highlight comes from, if not from the question you are on. */
  lens?: Element | null
}

const { dataset } = document.documentElement
const moving = new Map<Element, Playing>()
let rest = 0
let guard = 0

/** Changes the page, and shows the way from how it was to how it is now. */
export function rearrange(change: () => void, { feel, scroll, delay = 0, guarded = false, lens }: Options): void {
  const calm = isCalm()
  const before = calm ? new Map<HTMLElement, Place>() : places()
  const left = document.querySelector(LENS)
  const lensBefore = lens ?? left
  const lensWas = lensBefore?.getBoundingClientRect()
  const toolbarBefore = document.querySelector("[data-list]")?.getBoundingClientRect()

  if (!calm) dataset.gliding = ""
  flushSync(change)
  halt()
  const distance = Math.round(scroll?.() ?? 0)
  if (distance !== 0) scrollTo(0, scrollY + distance)
  if (guarded) keepOff()
  if (calm) return

  // First everything is measured, and only then does anything move: one look at the page is enough.
  const steps: (() => void)[] = []
  const options = { delay }
  for (const [element, then] of before) {
    if (!element.isConnected) continue
    const { top, height } = element.getBoundingClientRect()
    const by = then.top - top
    if (Math.max(then.top + then.height, top + height) < 0 || Math.min(then.top, top) > innerHeight) continue
    if (Math.abs(by) > 0.4 || Math.abs(then.speed) > 20) {
      const start = { ...options, from: by, speed: then.speed }
      steps.push(() => run(element, { transform: (left) => `translateY(${left}px)` }, feel, start))
    }
    // A question that opens is uncovered by the ones below it as they make room, and covered as they come back.
    const grown = height - then.height
    const face = element.querySelector(".face")
    if (face && Math.abs(grown) > 1) {
      steps.push(() => run(face, { clipPath: (left) => `inset(-1rem -1rem ${grown * left}px)` }, feel, options))
    }
  }
  const list = document.querySelector<HTMLElement>("[data-list]")
  const by = list && toolbarBefore ? toolbarBefore.top - list.getBoundingClientRect().top : 0
  const speed = list ? before.get(list.closest<HTMLElement>("[data-moves]")!)?.speed : 0
  const toolbar = moveToolbar(by, feel, { delay, speed })
  const highlight = moveLens(lensBefore, lensWas, before, feel, delay)
  for (const step of [...steps, toolbar, highlight]) step?.()
  if (left && left !== lensBefore) run(left, { opacity: (left) => left }, "swift", options)
  clearTimeout(rest)
  const time = steps.length > 0 || highlight ? delay * 1000 + lasts(feel) : 0
  rest = window.setTimeout(() => delete dataset.gliding, time)
}

/** Everything is where it belongs, from now on without any ado. */
function halt(): void {
  for (const each of moving.values()) each.cancel()
  moving.clear()
}

/** Going to another page ends whatever was going on here. */
export function stop(): void {
  halt()
  clearTimeout(rest)
  clearTimeout(guard)
  delete dataset.gliding
  delete dataset.guard
}

function keepOff(): void {
  dataset.guard = ""
  clearTimeout(guard)
  guard = window.setTimeout(() => delete dataset.guard, GUARD_MS)
}

/** Shows something on its way, until something else happens here. */
export function run(element: Element, ...how: [Parameters<typeof play>[1], Feel, Parameters<typeof play>[3]?]): void {
  moving.set(element, play(element, ...how))
}

/** The highlight, where there is one. */
const LENS = ".question-row[data-current] .lens"

/** Where everything is right now, as far as you can see and a screenful beyond it. */
export function places(): Map<HTMLElement, Place> {
  const found = new Map<HTMLElement, Place>()
  const all = document.querySelectorAll<HTMLElement>(MOVES)
  const near = (element: HTMLElement) => {
    const { top, height, bottom } = element.getBoundingClientRect()
    if (bottom < -innerHeight) return -1
    if (top > 2 * innerHeight) return 1
    found.set(element, { top, height, speed: moving.get(element)?.now().speed ?? 0 })
    return 0
  }
  // They are in order, so there is no need to look at all of a long list.
  let [low, high] = [0, all.length - 1]
  while (low < high) {
    const middle = (low + high) >> 1
    if (all[middle]!.getBoundingClientRect().bottom < -innerHeight) low = middle + 1
    else high = middle
  }
  for (let i = low; i < all.length && near(all[i]!) <= 0; i++);
  return found
}

/**
 * The toolbar goes along with the list until it reaches the top of the screen, and stays there.
 * `by` is how far from here the list was.
 */
export function moveToolbar(by: number, feel: Feel, options: { delay?: number; speed?: number } = {}) {
  const bar = document.querySelector<HTMLElement>("[data-toolbar]")
  const list = document.querySelector<HTMLElement>("[data-list]")
  if (!bar || !list) return
  const [now, natural] = [bar.getBoundingClientRect().top, list.getBoundingClientRect().top]
  const top = Number.parseFloat(getComputedStyle(bar).top)
  if (Math.max(natural, natural + by) <= top) return
  const transform = (left: number) => `translateY(${Math.max(top, natural + left) - now}px)`
  return () => run(bar, { transform }, feel, { ...options, from: by })
}

/** How far down the page is once its list begins right below the toolbar, unless you are further up already. */
export function listStart(): number {
  const [bar, list] = [document.querySelector("[data-toolbar]"), document.querySelector("[data-list]")]
  if (!bar || !list) return 0
  return Math.min(scrollY, scrollY + list.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(bar).top))
}

/** The highlight goes from the question you were on to the one you are on now. */
function moveLens(
  last: Element | null,
  then: DOMRect | undefined,
  before: Map<HTMLElement, Place>,
  feel: Feel,
  delay: number,
) {
  if (!last || !then) return
  const lens = document.querySelector<HTMLElement>(LENS)
  // With nowhere to go, it fades.
  if (!lens) return () => run(last, { opacity: (left) => left }, "swift", { delay })
  const now = lens.getBoundingClientRect()
  const row = lens.closest<HTMLElement>(".question-row")!
  const rowThen = before.get(row)
  // It sits in its row, which takes it along on a way of its own.
  const along = rowThen ? rowThen.top - row.getBoundingClientRect().top : 0
  const by = then.top - now.top - along
  const still = Math.abs(by) < 0.4 && Math.abs(then.left - now.left) < 0.4 && Math.abs(then.height - now.height) < 1
  if (still || Math.abs(by) > innerHeight) return
  const spots = [
    { left: then.left, width: then.width, top: by, height: then.height },
    { left: now.left, width: now.width, top: 0, height: now.height },
  ] as const
  return () => moving.set(lens, slideFrom(lens, ...spots, feel, delay))
}
