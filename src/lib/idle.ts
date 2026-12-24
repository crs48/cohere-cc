import { useEffect, useState } from "react"

/** So long nobody has to touch anything until what is not needed goes away, in milliseconds. */
const QUIET_MS = 3_000
const SIGNS = ["pointerdown", "pointermove", "wheel", "keydown", "click"] as const

/**
 * Whether nobody has touched anything for a while. What has gone by then comes back with the first tap, the first key or
 * the first movement of the mouse, and that is all these do: nobody can press a button that they do not see.
 */
export function useIdle(active: boolean): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    if (!active) return
    let isIdle = false
    let onlyWoke = false
    let timer: ReturnType<typeof setTimeout>
    const change = (next: boolean) => {
      isIdle = next
      setIdle(next)
    }
    const notice = (event: Event) => {
      const { type } = event
      // Something that moves below a mouse is not a mouse that moves.
      if (type === "pointermove" && !(event as PointerEvent).movementX && !(event as PointerEvent).movementY) return
      if (type === "pointerdown") onlyWoke = isIdle
      const { key } = event as KeyboardEvent
      const isForNothing = type === "click" ? onlyWoke : isIdle && (key === "Enter" || key === " ")
      if (type === "click") onlyWoke = false
      if (isForNothing) {
        event.preventDefault()
        event.stopPropagation()
      }
      begin()
    }
    const begin = () => {
      if (isIdle) change(false)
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
