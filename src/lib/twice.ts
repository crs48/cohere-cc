import { isGuarded } from "./glide"

/**
 * Many people tap twice where once would do, out of habit or because a phone was slow. What has come
 * up under their finger in the meantime they cannot have meant: an answer on the page they have just
 * opened, the order of the list where the arrow back was, or the button that deletes everything.
 */
const TWICE = { ms: 400, px: 24 }
/** A tap on the name of a switch is one on the switch as well, at the same time. */
const AT_ONCE = 20
const CONTROLS = "a, button, input, select, textarea, label"

interface Tap {
  x: number
  y: number
  at: number
  target: Element
  path: string
}
let last: Tap | null = null

export function ignoreSecondTaps(): void {
  addEventListener(
    "click",
    (event) => {
      // Keys, and whatever presses a button for somebody, hit what they mean.
      if (event.detail === 0 || !event.isTrusted) return
      const { clientX: x, clientY: y, timeStamp: at } = event
      const tap = { x, y, at, target: event.target as Element, path: location.pathname }
      const isMeant = !isTooSoon(tap) && !(last && isSecond(tap, last))
      last = tap
      if (isMeant) return
      event.preventDefault()
      event.stopPropagation()
    },
    { capture: true },
  )
}

/** The next question comes up under the thumb on purpose. But not at once, and nobody has read it yet. */
const isTooSoon = ({ target, at }: Tap): boolean => isGuarded(at) && target.closest(".question-row") !== null

function isSecond(tap: Tap, first: Tap): boolean {
  const passed = tap.at - first.at
  if (passed < AT_ONCE || passed > TWICE.ms || Math.hypot(tap.x - first.x, tap.y - first.y) > TWICE.px) return false
  if (tap.path !== first.path) return true
  const [now, was] = [tap.target, first.target]
  // Within a list, its questions know what a tap on them means.
  if (now.closest(".question-row") && was.closest(".question-row")) return false
  return now.closest(CONTROLS) !== was.closest(CONTROLS)
}

/** Whether a tap is at the place of the one before it, that long after it at most, in milliseconds. */
export const isAtPlaceOf = (
  tap: { clientX: number; clientY: number; timeStamp: number },
  first: { x: number; y: number; at: number },
  ms: number,
): boolean => tap.timeStamp - first.at < ms && Math.hypot(tap.clientX - first.x, tap.clientY - first.y) < TWICE.px
