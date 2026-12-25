import { type RefObject, useLayoutEffect } from "react"

/** In screens. */
const FAR = 1.5
/** In milliseconds: for so long nothing has moved, or it has gone on for that long. */
const [AT_REST, AT_LATEST] = [300, 1500]

/** Every question on the page. Those that are not there any more are only missed once somebody looks around. */
const rows = new Set<HTMLElement>()
let soon = 0
let asked = 0
let drawn = 0

/**
 * The browser has enough to do as long as anything moves. An observer would look at every question in every picture. If it
 * has gone on for too long already, a question may have changed only just now, and still has to be drawn.
 */
function lookOnceAtRest(): void {
  const now = performance.now()
  if (!soon) asked = now
  clearTimeout(soon)
  soon = window.setTimeout(lookOnceDrawn, Math.min(AT_REST, asked + AT_LATEST - now))
}

/** Whatever is new has to be drawn once, or nobody would know how high it is. */
function lookOnceDrawn(): void {
  drawn ||= requestAnimationFrame(() => setTimeout(look))
}

function look(): void {
  clearTimeout(soon)
  soon = drawn = 0
  const [above, below] = [-FAR * innerHeight, (1 + FAR) * innerHeight]
  const isFar = [...rows].map((row) => {
    if (!row.isConnected) rows.delete(row)
    const { top, bottom } = row.getBoundingClientRect()
    return [row, bottom < above || top > below] as const
  })
  for (const [row, far] of isFar) row.toggleAttribute("data-far", far)
}
addEventListener("scroll", lookOnceAtRest, { passive: true })

/**
 * A question that nobody is going to see soon is not drawn, though it keeps its place and its height.
 * So the hundredth answer costs no more than the first. `what` is everything its height depends on.
 * When that changes it is drawn once more, or it would keep the old height, and everything below it
 * would jump as soon as somebody comes near.
 */
export function useFarAway(row: RefObject<HTMLElement | null>, ...what: unknown[]): void {
  useLayoutEffect(() => {
    const element = row.current
    if (!element) return
    element.removeAttribute("data-far")
    if (rows.has(element)) return lookOnceAtRest()
    rows.add(element)
    lookOnceDrawn()
    // biome-ignore lint/correctness/useExhaustiveDependencies: whoever calls this says what they are
  }, what)
}

/** In a window of another width, every question has another height. */
export function measureAll(): void {
  for (const row of rows) row.removeAttribute("data-far")
  lookOnceDrawn()
}
