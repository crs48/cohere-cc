import { useEffect, useState } from "react"

/** So long nobody has to touch anything until what is not needed goes away, in milliseconds. */
const QUIET_MS = 3_000
/** And so much longer until nobody can see it any more. Until then, a tap on it still means it. */
const FADING_MS = 600
const SIGNS = ["pointerdown", "pointermove", "wheel", "keydown", "click"] as const

/**
 * Whether nobody has touched anything for a while. What has gone by then comes back with the first tap, the first key or
 * the first movement of the mouse, and that is all these do: nobody can press a button that they do not see.
 */
export function useIdle(active: boolean): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (!active) return
    let idleSince: number | null = null
    let onlyWoke = false
    let timer: ReturnType<typeof setTimeout>
    const change = (next: boolean) => {
      idleSince = next ? performance.now() : null
      setIdle(next)
    }
    const isGone = () => idleSince !== null && performance.now() - idleSince > FADING_MS
    const notice = (event: Event) => {
      const { type } = event
      // Something that moves below a mouse is not a mouse that moves.
      if (type === "pointermove" && !(event as PointerEvent).movementX && !(event as PointerEvent).movementY) return
      if (type === "pointerdown") onlyWoke = isGone()
      const { key } = event as KeyboardEvent
      const isForNothing = type === "click" ? onlyWoke : isGone() && (key === "Enter" || key === " ")
      if (type === "click") onlyWoke = false
      if (isForNothing) {
        event.preventDefault()
        event.stopPropagation()
      }
      begin()
    }
    const begin = () => {
      if (idleSince !== null) change(false)
      clearTimeout(timer)
      timer = setTimeout(change, QUIET_MS, true)
    }
    begin()
    for (const sign of SIGNS) addEventListener(sign, notice, { capture: true })
    return () => {
      clearTimeout(timer)
      for (const sign of SIGNS) removeEventListener(sign, notice, { capture: true })
      setIdle(false)
    }
  }, [active])
  return idle
}
