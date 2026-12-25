import { type RefObject, useEffect, useRef } from "react"
import { play } from "./motion"

/** A finger has to go down this far before it is clear that it wants to pull, and not to tap. */
const CLEAR = 8
/** Let go of this far down, or this fast in pixels per second, it goes. */
const FAR = 96
const FAST = 480
/** Only what a finger has done this lately says how fast it is, in milliseconds. */
const LATELY = 80

interface Sheet {
  sheet: RefObject<HTMLElement | null>
  /** What lies between it and the page. It gets lighter as the sheet goes down. */
  veil: RefObject<HTMLElement | null>
  shown: boolean
  close: () => void
}

/**
 * A sheet that has come up from below can be pulled down with a finger, and goes if you mean it. If not, it
 * comes back up. Returns how far out it is when it goes, which is where the rest of its way begins.
 */
export function usePullDown({ sheet, veil, shown, close }: Sheet): () => number | null {
  const out = useRef(0)
  const leave = useRef(close)
  leave.current = close

  useEffect(() => {
    const element = sheet.current
    if (!shown || !element) return
    let pull: { from: number; at: number; trace: { y: number; time: number }[]; follows: boolean } | null = null

    const show = (y: number) => {
      out.current = Math.min(1, y / element.offsetHeight)
      element.style.transform = `translateY(${y}px)`
      if (veil.current) veil.current.style.opacity = String(1 - out.current)
    }
    const begin = ({ touches, timeStamp: time }: TouchEvent) => {
      const { target, clientY: y } = touches[0]!
      // Whoever scrolls in it, writes in it, or has a second finger on it wants something else.
      const isBusy = touches.length > 1 || element.scrollTop > 0 || (target as Element).closest("input") !== null
      pull = isBusy ? null : { from: y, at: 0, trace: [{ y, time }], follows: false }
    }
    const move = (event: TouchEvent) => {
      if (!pull) return
      const { clientY: y } = event.touches[0]!
      if (!pull.follows) {
        if (y - pull.from < -CLEAR) pull = null
        if (!pull || y - pull.from < CLEAR) return
        // It begins where it is, without a jump.
        pull.from += CLEAR
        pull.follows = true
      }
      if (event.cancelable) event.preventDefault()
      pull.trace.push({ y, time: event.timeStamp })
      pull.at = Math.max(0, y - pull.from)
      show(pull.at)
    }
    const end = (event: TouchEvent) => {
      const now = pull
      pull = null
      if (!now?.follows) return
      const recent = now.trace.filter(({ time }) => event.timeStamp - time < LATELY)
      const [first, last] = [recent[0], recent.at(-1)]
      const speed = first && last && last.time > first.time ? ((last.y - first.y) / (last.time - first.time)) * 1000 : 0
      if (event.type === "touchend" && speed > -FAST && (now.at > FAR || speed > FAST)) {
        leave.current()
        return
      }
      const height = element.offsetHeight
      play(element, { transform: (left) => `translateY(${left}px)` }, "settle", { from: now.at, speed })
      const lighter = { opacity: (left: number) => Math.min(1, 1 - left / height) }
      if (veil.current) play(veil.current, lighter, "settle", { from: now.at, speed })
      out.current = 0
    }
    element.addEventListener("touchstart", begin, { passive: true })
    // Not passive: while it follows the finger, nothing scrolls.
    element.addEventListener("touchmove", move, { passive: false })
    element.addEventListener("touchend", end)
    element.addEventListener("touchcancel", end)
    return () => {
      out.current = 0
      element.removeEventListener("touchstart", begin)
      element.removeEventListener("touchmove", move)
      element.removeEventListener("touchend", end)
      element.removeEventListener("touchcancel", end)
    }
  }, [shown, sheet, veil])

  return () => out.current || null
}
