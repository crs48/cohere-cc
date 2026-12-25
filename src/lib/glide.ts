import { flushSync } from "react-dom"
import { cursor, isWide, lastInput } from "./cursor"
import { slideFrom } from "./highlight"
import { between, type Feel, isCalm, lasts, type Playing, play } from "./motion"
import { depthOf, listTop, placeOf, toolbar } from "./parts"

// The list never moves by halves. Whatever happens, everything takes its new place at once, and
// is then shown on its way there from where you last saw it. So a finger always hits what is
// really there, one change can begin in the middle of another, and the browser can do all the
// drawing without this page's help.

/** For so long after an answer, in milliseconds, a second tap by accident must not hit the question that slides in. */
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
  /** The highlight below a question that was pulled aside. It goes back with that one, and the next one gets its own. */
  aside?: HTMLElement | null
  /** Somebody holds a key down. Then the highlight does not slide, but is on its question all the time. */
  hurried?: boolean
}
/** How far the shadow of a button reaches, in pixels. */
const SHADOW = 4
/**
 * There is more room than this around the buttons, in pixels. Whatever covers them while a
 * question opens is gone as soon as it only covers that: they have to take a tap once they can
 * be seen, and Chrome goes by what was covered in the beginning until it is over.
 */
const AROUND = 10
/** Whatever is this close to the screen, in pixels, moves along, because it may come into view on the way. */
const BEYOND = 200

const { dataset } = document.documentElement
const moving = new Map<Element, Playing>()
let rest = 0
let guardedUntil = 0
/** Where the page was put, in pixels. As long as it is there, nobody has scrolled. */
let put = -1
export const isWherePut = (): boolean => scrollY === put

/** Changes the page, and shows the way from how it was to how it is now. */
export function rearrange(change: () => void, options: Options): void {
  const { feel, scroll, delay = 0, guarded = false, lens, aside, hurried = false } = options
  const calm = isCalm()
  const before = calm ? new Map<HTMLElement, Place>() : places()
  const left = lensNow()
  const lensBefore = lens ?? left
  const lensWas = lensBefore && whereIs(lensBefore, before)
  const toolbarBefore = listTop()?.getBoundingClientRect()

  if (!calm) dataset.gliding = ""
  flushSync(change)
  halt()
  const distance = Math.round(scroll?.() ?? 0)
  if (distance !== 0) {
    scrollTo(0, scrollY + distance)
    put = scrollY
  }
  // It counts from the tap itself: a slow phone has taken a while to get here.
  if (guarded) guardedUntil = (window.event?.timeStamp ?? performance.now()) + GUARD_MS
  if (calm) return

  // First everything is measured, and only then does anything move: one look at the page is enough.
  const steps: (() => void)[] = []
  for (const [element, then] of before) {
    if (!element.isConnected) continue
    const { top, height } = element.getBoundingClientRect()
    const by = then.top - top
    if (Math.max(then.top + then.height, top + height) < -BEYOND) continue
    if (Math.min(then.top, top) > innerHeight + BEYOND) continue
    if (Math.abs(by) > 0.4 || Math.abs(then.speed) > 20) {
      const start = { delay, from: by, speed: then.speed }
      steps.push(() => run(element, { transform: (left) => `translateY(${left}px)` }, feel, start))
    }
    // A question that opens is uncovered by the ones below it as they make room, and covered as they come back.
    const grown = height - then.height
    const face = element.querySelector(".face")
    if (face && Math.abs(grown) > 1) {
      const enough = AROUND / Math.abs(grown)
      const clipPath = (left: number) => `inset(-100vmax -100vmax ${grown * left}px)`
      steps.push(() => run(face, { clipPath }, feel, { delay, enough }))
    }
  }
  const list = listTop()
  const by = list && toolbarBefore ? toolbarBefore.top - list.getBoundingClientRect().top : 0
  const speed = list ? before.get(list.closest<HTMLElement>("[data-moves]")!)?.speed : 0
  const bar = moveToolbar(by, feel, { delay, speed })
  const current = lensNow()
  const goesOn = !hurried && !aside && lensWas ? lensBefore : null
  const highlight = goesOn ? moveLens(goesOn, lensWas!, before, feel, delay) : undefined
  for (const step of [...steps, bar, highlight]) step?.()
  if (aside && current && current !== left) run(current, comingUp(current, before), feel, { delay })
  // What has nowhere to go fades where it is, and as large as it was.
  for (const each of new Set([left, aside])) {
    if (!each || each === current || each === goesOn || hurried) continue
    const then = before.get(each.closest<HTMLElement>(".question-row")!)
    const grown = then ? Math.max(0, each.offsetHeight - then.height) : 0
    const clipPath = () => `inset(0px 0px ${grown}px round ${getComputedStyle(each).borderTopLeftRadius})`
    run(each, { opacity: (left) => left, ...(grown > 0 && { clipPath }) }, "swift", { delay })
  }
  clearTimeout(rest)
  const time = steps.length > 0 || highlight ? delay * 1000 + lasts(feel) : 0
  rest = window.setTimeout(() => delete dataset.gliding, time)
}

/** Everything is where it belongs, from now on without any ado. */
function halt(): void {
  for (const each of moving.values()) each.cancel()
  moving.clear()
  busyUntil = 0
}

let busyUntil = 0
/** Whether anything is on its way right now, so that it cannot be seen yet where it is. */
export const isUnderway = (): boolean => performance.now() < busyUntil

/** Whether the list still has some way to go, as it does for somebody who gives one answer after the other. */
export const isOnItsWay = (): boolean => [...moving.values()].some((each) => Math.abs(each.now().left) > 4)

/** Going to another page ends whatever was going on here. */
export function stop(): void {
  halt()
  clearTimeout(rest)
  guardedUntil = 0
  delete dataset.gliding
}

/** Whether something came too soon after the last answer to be meant for what is there now. */
export const isGuarded = (at = performance.now()): boolean => at < guardedUntil

type How = [Parameters<typeof play>[1], Feel, Parameters<typeof play>[3]?]

/** Shows something on its way, until something else happens here. */
export function run(element: Element, ...how: How): void {
  moving.set(element, runWithin(element, ...how))
}

/**
 * The same for a part of something that moves here, such as the title of a question. Its way is measured from where
 * the whole is, so whatever happens to that, the part goes on.
 */
export function runWithin(element: Element, ...how: How): Playing {
  const playing = play(element, ...how)
  busyUntil = Math.max(busyUntil, performance.now() + playing.lasts)
  return playing
}

/** The highlight, where there is one. */
const lensNow = (): HTMLElement | null =>
  (cursor.id !== null && placeOf(cursor.id)?.querySelector<HTMLElement>("[data-current] > * > .lens")) || null

/** Everything that moves by itself, in order. There may be hundreds of questions, so this does not look into them. */
function movers(within = document.querySelector("main")): HTMLElement[] {
  return ([...(within?.children ?? [])] as HTMLElement[]).flatMap((each) => {
    if (each.matches("[data-moves]")) return each
    return each.matches(".question-list") ? ([...each.children] as HTMLElement[]) : movers(each)
  })
}

/** Where everything is right now, as far as you can see and a screenful beyond it. */
export function places(): Map<HTMLElement, Place> {
  const found = new Map<HTMLElement, Place>()
  const all = movers()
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
  const [bar, list] = [toolbar(), listTop()]
  if (!bar || !list) return
  const [now, natural] = [bar.getBoundingClientRect().top, list.getBoundingClientRect().top]
  const top = Number.parseFloat(getComputedStyle(bar).top)
  if (Math.max(natural, natural + by) <= top) return
  const transform = (left: number) => `translateY(${Math.max(top, natural + left) - now}px)`
  return () => run(bar, { transform }, feel, { ...options, from: by })
}

/** Where the toolbar can be seen on the screen. The list comes out from below it. */
export const toolbarTop = (): number => toolbar()?.getBoundingClientRect().top ?? 0

const header = () => document.querySelector<HTMLElement>("main header")
/** Where the bar across the top is on the screen. On a phone it may have gone up with the page. */
export const headerTop = (): number => header()?.getBoundingClientRect().top ?? 0

/**
 * What is above the list has gone, or is back again. The list may have other questions in it now,
 * but it goes along as one, from where it was on the screen. `top` is where the toolbar was, and `head` the header.
 */
export function moveList(top: number, head: number): void {
  const bar = toolbar()
  if (!bar) return
  const down = head - headerTop()
  if (Math.abs(down) > 0.4) run(header()!, { transform: (left) => `translateY(${left}px)` }, "glide", { from: down })
  const by = top - toolbarTop()
  const below = belowOf(bar, by)
  moveToolbar(by, "glide")?.()
  for (const element of below) {
    if (Math.abs(by) > 0.4) run(element, { transform: (left) => `translateY(${left}px)` }, "glide", { from: by })
    play(element, { opacity: (left) => 1 - left * 0.35 }, "swift")
  }
}

/** What comes after the toolbar and can be seen, or could be seen where it was. */
function belowOf(bar: Element, by: number): HTMLElement[] {
  return movers().filter((element) => {
    if (!(bar.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) return false
    const { top, bottom } = element.getBoundingClientRect()
    return Math.max(bottom, bottom + by) > 0 && Math.min(top, top + by) < innerHeight
  })
}

/** Something new has come into a list that is on its way as one. It goes the rest of the way with the others. */
export function joinIn(): void {
  const bar = toolbar()
  const { left = 0, speed = 0 } = (bar && moving.get(bar)?.now()) ?? {}
  if (!bar || Math.abs(left) < 1) return
  for (const element of belowOf(bar, left)) {
    if (Math.abs(moving.get(element)?.now().left ?? 0) >= 1) continue
    run(element, { transform: (left) => `translateY(${left}px)` }, "glide", { from: left, speed })
  }
}

/**
 * How far down the page is once its list begins right below the toolbar, unless you are further up
 * already. A list may be too short for that. Then the page is at its beginning, and not somewhere in between.
 * `from` is where you were before the list became what it is.
 */
export function listStart(from = scrollY): number {
  const [bar, list] = [toolbar(), listTop()]
  if (!bar || !list) return 0
  const start = depthOf(list) - Number.parseFloat(getComputedStyle(bar).top)
  const furthest = document.documentElement.scrollHeight - innerHeight
  return from < start ? Math.min(from, furthest) : start <= furthest ? start : 0
}

const rowOf = (lens: Element): HTMLElement => lens.closest<HTMLElement>(".question-row")!

/** Where the highlight is on the screen, and how fast it moves there. It goes with its question, and has a way of its own. */
function whereIs(lens: Element, before: Map<HTMLElement, Place>) {
  const { left, top, width, height } = lens.getBoundingClientRect()
  const speed = (moving.get(lens)?.now().speed ?? 0) + (before.get(rowOf(lens))?.speed ?? 0)
  return { left, top, width, height, speed }
}

/** A highlight that comes up where it is. It is no higher than its question, which may still be opening. */
function comingUp(lens: Element, before: Map<HTMLElement, Place>) {
  const row = rowOf(lens)
  const { height } = row.getBoundingClientRect()
  const grown = Math.max(0, height - (before.get(row)?.height ?? height))
  const round = getComputedStyle(lens).borderRadius
  return {
    opacity: (left: number) => 1 - left ** 3,
    clipPath: (left: number) => `inset(0px 0px ${grown * left}px round ${round})`,
  }
}

/** The highlight goes from the question you were on to the one you are on now. */
function moveLens(
  last: Element,
  then: ReturnType<typeof whereIs>,
  before: Map<HTMLElement, Place>,
  feel: Feel,
  delay: number,
) {
  const lens = lensNow()
  // With nowhere to go, it fades.
  if (!lens) return () => run(last, { opacity: (left) => left }, "swift", { delay })
  const now = lens.getBoundingClientRect()
  const row = rowOf(lens)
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
  // While the list comes along below it, the highlight stands still: the two of them cancel each other out.
  const speed = Math.abs(by) < 1 ? 0 : (then.speed - (rowThen?.speed ?? 0)) / by
  // The buttons lie on the highlight. As long as it is not there yet, only what it has reached of them can be seen.
  // A mouse may be about to click on one of them, and what cannot be seen cannot be clicked either.
  const isClickable = isWide() && lastInput() !== "keys"
  const answers = isClickable ? null : row.querySelector(".answers[data-open]")
  const box = answers?.getBoundingClientRect()
  const [above, below] = box ? [box.top - now.top, box.bottom - now.top] : [0, 0]
  const clipPath = (left: number) => {
    const [top, bottom] = [by * left, by * left + between(then.height, now.height, Math.min(1, Math.max(0, left)))]
    return `inset(${Math.max(-SHADOW, top - above)}px -${SHADOW}px ${Math.max(-SHADOW, below - bottom)}px)`
  }
  const enough = AROUND / (Math.abs(by) + Math.abs(then.height - now.height))
  const round = getComputedStyle(lens).borderRadius
  return () => {
    if (answers) run(answers, { clipPath }, feel, { delay, speed, enough })
    const playing = slideFrom(lens, ...spots, feel, { delay, speed, round })
    const now = () => {
      const { left, speed } = playing.now()
      return { left: left * by, speed: speed * by }
    }
    moving.set(lens, { ...playing, now })
  }
}
