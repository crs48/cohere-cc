import { type RefObject, useLayoutEffect, useRef } from "react"
import { play } from "./motion"

/**
 * Lets the rows of a short list make room for each other while some of them come and others go.
 * Each row says who it is with `data-key`.
 */
export function useMakingRoom(list: RefObject<HTMLElement | null>): void {
  const last = useRef<Map<string, number>>(undefined)
  useLayoutEffect(() => {
    const rows = [...(list.current?.children ?? [])] as HTMLElement[]
    const before = last.current
    last.current = new Map(rows.map((row) => [row.dataset.key!, row.offsetTop]))
    if (!before) return
    for (const row of rows) {
      const [then, now] = [before.get(row.dataset.key!), row.offsetTop]
      if (then === undefined) {
        const transform = (left: number) => `translateY(${left * 6}px)`
        play(row, { opacity: (left) => 1 - left, transform }, "swift")
      } else if (then !== now) {
        play(row, { transform: (left) => `translateY(${(then - now) * left}px)` }, "glide")
      }
    }
  })
}
