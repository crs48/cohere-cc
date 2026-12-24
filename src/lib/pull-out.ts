import type { PointerEvent as ReactPointerEvent } from "react"
import { flushSync } from "react-dom"
import { gong } from "./gong"
import { between, play } from "./motion"
import { placeOf } from "./parts"
import { begin, partOf, type Spot, sitting, sitWith, timeAt, timeOf, WIDEST } from "./sitting"
import { isAtPlaceOf } from "./twice"

/** A finger has to go this far before it is clear that it wants to pull, and not to tap. */
const CLEAR = 8
/** Many a tap goes a little further than that. */
const TREMBLE = 16
/** Until then, the circle has caught up with the finger, and from there on the finger has it by its edge. */
const CAUGHT = 32
/** So wide the circle is once the page has made way for the statement. */
const ALONE = 84
/** Beyond the longest time and the shortest one it only follows reluctantly, and never further than this. */
const GIVES = 28
/** So long after a finger has gone, a browser may still make a click of it, in milliseconds. */
const AFTER_PULL = 400
/** How wide the circle is that is drawn larger and smaller, in pixels. The style sheet knows it as well. */
export const DRAWN = 280
/** How long it will be is said in the middle of the circle once there is room for it. This is where it goes there. */
const ROOMY = 0.72
/** Until then that is said this far above it, and above the finger that lies on it. */
const ABOVE = 12
const FINGER = 36
/** It keeps this far away from the edge of the screen. */
const EDGE = 8

const reluctantly = (over: number): number => GIVES * (1 - GIVES / (over + GIVES))
const tick = () => navigator.vibrate?.(4)

/** Where something round is on the screen right now. */
export function spotOf(element: Element): Spot {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { x: left + width / 2, y: top + height / 2, size: width }
}

/** The small circle beside a question's answers. The seed in its middle is what can be pulled out. */
const signOf = (id: string): HTMLElement | null | undefined =>
  placeOf(id)?.querySelector<HTMLElement>("[data-sign=sit]")
const seedIn = (sign: HTMLElement | null | undefined): Spot | null => {
  const seed = sign?.querySelector(".seed")
  return seed ? spotOf(seed) : null
}
/** Where a circle that has done its work goes back to, if that is still there to be seen. */
export function homeOf(id: string): Spot | null {
  const home = seedIn(signOf(id))
  return home && home.y > 0 && home.y < innerHeight ? home : null
}

interface Drag {
  /** Where the finger is, from the moment it is clear that it wants to pull. */
  follow(x: number, y: number): void
  /** It does not count if the browser has taken over, or if somebody has pressed Esc. */
  letGo(counts: boolean): void
}

/** Follows a finger or the mouse that has come down on something, wherever it goes. */
function drag(event: ReactPointerEvent<HTMLElement>, { follow, letGo }: Drag): void {
  const { button, isPrimary, pointerId, pointerType, clientX, clientY, currentTarget } = event
  if (button !== 0 || !isPrimary) return
  const listening = new AbortController()
  const { signal } = listening
  const isOurs = (event: PointerEvent) => event.pointerId === pointerId
  let isPulled = false
  const end = (counts: boolean, up: PointerEvent | null) => {
    listening.abort()
    if (!isPulled) return
    swallowClick(up)
    letGo(counts)
  }
  // A finger stays with what it came down on by itself.
  if (pointerType === "mouse") currentTarget.setPointerCapture(pointerId)
  else {
    // Android would take a quick pull for a push that keeps the page moving, and the next tap for the one that stops it.
    const keep = (event: TouchEvent) => isPulled && event.cancelable && event.preventDefault()
    currentTarget.addEventListener("touchmove", keep, { signal, passive: false })
    // iPhones are not sure whether a page may be heard before this comes.
    addEventListener("touchend", () => sitting.get()?.stage === "during" && gong.wake(), { once: true })
  }
  addEventListener(
    "pointermove",
    (event) => {
      if (!isOurs(event)) return
      // The mouse has been let go of where this page could not see it.
      if (pointerType === "mouse" && event.buttons === 0) {
        end(false, event)
        return
      }
      if (!isPulled && Math.hypot(event.clientX - clientX, event.clientY - clientY) < CLEAR) return
      isPulled = true
      follow(event.clientX, event.clientY)
    },
    { signal },
  )
  addEventListener("pointerup", (event) => isOurs(event) && end(true, event), { signal })
  addEventListener("pointercancel", (event) => isOurs(event) && end(false, event), { signal })
  addEventListener(
    "keydown",
    (event) => {
      if (!isPulled || event.key !== "Escape") return
      event.preventDefault()
      event.stopImmediatePropagation()
      end(false, null)
    },
    { signal, capture: true },
  )
}

/**
 * Letting go of the circle is not a tap on what happens to be there. A tap anywhere else is one, however soon it comes:
 * there are other fingers, and a busy phone may only get round to both of them at once.
 */
function swallowClick(up: PointerEvent | null): void {
  const listening = new AbortController()
  const options = { signal: listening.signal, capture: true }
  // Whoever has pressed Esc has yet to let go.
  if (!up) addEventListener("pointerup", (event) => (up ??= event), options)
  addEventListener(
    "click",
    (event) => {
      listening.abort()
      if (!up || !isAtPlaceOf(event, { x: up.clientX, y: up.clientY, at: up.timeStamp }, AFTER_PULL)) return
      event.preventDefault()
      event.stopPropagation()
    },
    options,
  )
}

/** The circle is on its way back to its place. */
let returning: (() => void) | null = null

/**
 * The small circle beside the answers can be pulled out of its place. It lies between that and the finger, which has it
 * by its edge, so the further somebody pulls, the larger it gets, and the longer they will sit. Meanwhile everything but
 * the statement makes way. Letting go begins it, unless the circle is nearly back in its place by then.
 */
export function pullOut(event: ReactPointerEvent<HTMLElement>, id: string): void {
  const sign = event.currentTarget
  const { clientX, clientY } = event
  let home: Spot | null = null
  let now: Spot = { x: 0, y: 0, size: 0, alone: 0 }
  let furthest = 0

  drag(event, {
    follow(x, y) {
      if (!home) {
        returning?.()
        home = seedIn(sign)!
        flushSync(() => sitting.set({ id, minutes: 0, stage: "pulling", until: 0 }))
        sign.dataset.out = ""
      }
      const [dx, dy] = [x - home.x, y - home.y]
      const far = Math.hypot(dx, dy)
      // It begins where it is, without a jump.
      const pulled = Math.hypot(x - clientX, y - clientY)
      furthest = Math.max(furthest, pulled)
      const caught = Math.min(1, Math.max(0, pulled - CLEAR) / (CAUGHT - CLEAR))
      const wide = far <= WIDEST ? far : WIDEST + reluctantly(far - WIDEST)
      const size = Math.max(home.size, between(home.size, wide, 1 - caught))
      const along = (size - home.size) / 2 / Math.max(1, far)
      now = { x: home.x + dx * along, y: home.y + dy * along, size, alone: Math.min(1, size / ALONE) }
      const minutes = timeAt(size)
      if (minutes !== sitting.get()?.minutes) {
        flushSync(() => sitting.set({ id, minutes, stage: "pulling", until: 0 }))
        tick()
      }
      draw(now, y)
    },
    letGo(counts) {
      delete sign.dataset.out
      const minutes = sitting.get()?.minutes ?? 0
      if (counts && minutes > 0) flushSync(() => begin(id, minutes, now))
      else if (counts && furthest < TREMBLE) openUp(id, sign)
      else goBack(id, now, home!)
    },
  })
}

/** What src/components/sit.tsx has put on the page for as long as somebody pulls. */
const part = (name: "hush" | "pebble" | "how-long") => document.querySelector<HTMLElement>(`#root .${name}`)!
const at = ({ x, y, size }: Spot): string => `translate(${x - DRAWN / 2}px, ${y - DRAWN / 2}px) scale(${size / DRAWN})`

/** How much of the way into the circle its time has come, from 0 to 1. */
export const insideOf = (size: number, width: number): number =>
  Math.min(1, Math.max(0, (size / width - ROOMY) / (1 - ROOMY)))
/** How far above its middle the time is said as long as there is no room for it. */
export const aboveOf = (size: number, height: number): number => size / 2 + ABOVE + height / 2

function draw(spot: Spot, finger: number): void {
  const { x, y, size, alone } = spot
  part("pebble").style.transform = at(spot)
  part("hush").style.opacity = String(alone)
  const label = part("how-long")
  const { offsetWidth: width, offsetHeight: height } = label
  const inside = insideOf(size, width)
  const left = Math.max(EDGE, Math.min(x - width / 2, innerWidth - width - EDGE))
  const above = Math.min(y - aboveOf(size, height), finger - FINGER - height / 2)
  const top = Math.max(EDGE, between(above, y, 1 - inside) - height / 2)
  label.style.transform = `translate(${left}px, ${top}px)`
  // It lies over the page until that has made way.
  label.style.setProperty("--on-page", String(1 - inside))
}

function goBack(id: string, from: Spot, home: Spot): void {
  flushSync(() => sitting.set({ id, minutes: 0, stage: "pulling", until: 0 }))
  const [circle, page] = [part("pebble"), part("hush")]
  const way = (left: number): Spot => ({
    x: between(from.x, home.x, left),
    y: between(from.y, home.y, left),
    size: Math.max(0, between(from.size, home.size, left)),
  })
  circle.style.transform = at(home)
  page.style.opacity = "0"
  play(page, { opacity: (left) => left * from.alone! }, "swift", { leaves: true })
  const { lasts } = play(circle, { transform: (left) => at(way(left)) }, "settle", { leaves: true })
  const end = () => {
    clearTimeout(timer)
    returning = null
    if (sitting.get()?.stage === "pulling") flushSync(() => sitting.set(null))
  }
  const timer = setTimeout(end, lasts)
  returning = end
}

/** Somebody has tapped on it, or pressed the key that does the same. They can still say for how long. */
export function openUp(id: string, sign = signOf(id)): void {
  returning?.()
  const seed = seedIn(sign)
  sitWith(id, seed ? { ...seed, alone: 0 } : undefined)
}

interface Circle {
  /** What is left of it right now, and how wide the largest one is. */
  pebble: HTMLElement
  largest: number
  /** Nobody has said yet for how long. Then every little counts. */
  isOpen: boolean
  /** From now on it is as large as the finger says. */
  start(): void
  /** How large it is, and what that means. It is null as long as it could still have been a tremble. */
  follow(size: number, minutes: number | null): void
  letGo(minutes: number | null): void
}
/** Whoever has begun already does not begin anew because a finger has trembled. */
const MEANT = 28
/** From nothing to the largest circle it takes this much of a pull, if there is not less to go. */
const REACH = 205

/** In the middle of the screen, the circle gets larger the further a finger goes away from there, and smaller the closer. */
export function pullWider(event: ReactPointerEvent<HTMLElement>, circle: Circle): void {
  const { pebble, largest, isOpen, start, follow, letGo } = circle
  const { clientX, clientY } = event
  const from = spotOf(pebble)
  const away = (x: number, y: number) => Math.hypot(x - from.x, y - from.y)
  const first = away(clientX, clientY)
  const [least, slope] = [largest * partOf(1), Math.max(1, (largest - from.size) / REACH)]
  let minutes: number | null = null
  let isStarted = false

  drag(event, {
    follow(x, y) {
      if (!isStarted) start()
      isStarted = true
      const far = away(x, y) - first
      const wanted = from.size + far * slope
      const size =
        wanted > largest ? largest + reluctantly(wanted - largest) : Math.max(wanted, Math.min(from.size, least * 0.8))
      const next = isOpen || Math.abs(far) >= MEANT ? timeOf(size / largest) : null
      if (next !== minutes && minutes !== null) tick()
      minutes = next
      follow(size, minutes)
    },
    letGo: (counts) => letGo(counts ? minutes : null),
  })
}
