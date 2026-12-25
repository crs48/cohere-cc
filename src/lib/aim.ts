import { answer, idOf, meantBy } from "./answering"
import { choiceOf } from "./reveal"

/**
 * A phone gives a tap to the nearest link or button, whatever that is a part of. A thumb that comes down just
 * below the answers would open the next question, and just above the tabs another page. So what counts is
 * where it came down: if that was among the answers, it was for one of them.
 */
let finger: { clientX: number; clientY: number; timeStamp: number } | null = null
/** A finger that stays longer than this wants something else, in milliseconds. */
const TAP_MS = 1_000

export function listenToAim(): void {
  addEventListener(
    "touchstart",
    ({ touches, timeStamp }) => {
      const { clientX, clientY } = touches[0]!
      finger = touches.length === 1 ? { clientX, clientY, timeStamp } : null
    },
    { passive: true, capture: true },
  )
  addEventListener(
    "click",
    (event) => {
      const down = finger
      finger = null
      // The name of a switch presses the switch as well, and keys press what they are on.
      if (!down || event.detail === 0 || event.defaultPrevented || event.timeStamp - down.timeStamp > TAP_MS) return
      const under = document.elementFromPoint(down.clientX, down.clientY)
      const place = under?.closest<HTMLElement>("[data-question]")
      if (!place || place.contains(event.target as Element)) return
      const side = meantBy(place, down)
      if (!side) return
      event.preventDefault()
      event.stopPropagation()
      answer(idOf(place), choiceOf(side))
    },
    { capture: true },
  )
}
