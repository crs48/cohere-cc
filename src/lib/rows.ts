import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { useSlidingPill } from "@/components/tabs"
import { lastInput, used } from "./cursor"
import { walk } from "./keys"
import { type Feel, isCalm } from "./motion"

/**
 * A list of links that you can go through by keys. Each of them says who it is with `data-row`.
 * One at most is highlighted: the one under the mouse, or the one you have gone to. The keys go
 * on from wherever the mouse was, and the other way round.
 */
export function useRows(list: RefObject<HTMLElement | null>, place: string) {
  const [current, setCurrent] = useState<{ id: string; feel: Feel | null } | null>(() => {
    const id = lastInput() === "keys" && left.get(place)
    return id ? { id, feel: null } : null
  })
  useSlidingPill(list, current?.id ?? "", current?.feel ?? null, { scrolls: false, passes: true })
  /** Known at once, and not only when it has been drawn: the focus that goes along asks for it before that. */
  const latest = useRef(current)
  const goTo = useCallback((next: typeof latest.current) => {
    latest.current = next
    setCurrent(next)
  }, [])
  if (current) left.set(place, current.id)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when you come back
  useEffect(() => {
    if (current) rowOf(list.current!, current.id)?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const step = (by: 1 | -1, hurried: boolean) => {
      const rows = [...list.current!.querySelectorAll<HTMLElement>("[data-row]")]
      const here = latest.current && rowOf(list.current!, latest.current.id)
      // Whoever has scrolled away starts with what there is to see.
      const next = here && isInView(here) ? rows[rows.indexOf(here) + by] : rows.find(isInView)
      if (!next) return
      used("keys")
      goTo({ id: next.dataset.row!, feel: here && !hurried ? "swift" : null })
      next.focus({ preventScroll: true })
      next.scrollIntoView({ block: "nearest", behavior: hurried || isCalm() ? "instant" : "smooth" })
    }
    walk.step = step
    return () => {
      if (walk.step === step) walk.step = null
    }
  }, [list, goTo])

  const last = useRef({ x: -1, y: -1 })
  const pick = (target: EventTarget, feel: Feel | null) => {
    const id = (target as Element).closest<HTMLElement>("[data-row]")?.dataset.row
    if (id !== latest.current?.id) goTo(id ? { id, feel } : null)
  }
  return {
    current: current?.id,
    handlers: {
      onPointerMove({ pointerType, target, clientX: x, clientY: y }: React.PointerEvent) {
        // It may be the page that has moved, and not the mouse.
        if (pointerType !== "mouse" || (x === last.current.x && y === last.current.y)) return
        last.current = { x, y }
        pick(target, null)
      },
      onPointerLeave: ({ pointerType }: React.PointerEvent) => pointerType === "mouse" && goTo(null),
      // The Tab key goes from one to the next as well.
      onFocus: ({ target }: React.FocusEvent) => (target as Element).matches(":focus-visible") && pick(target, null),
    },
  }
}

/** Which one you were on, for every place in the browser's history. */
const left = new Map<string, string>()

const rowOf = (list: HTMLElement, id: string) => list.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)

function isInView(row: HTMLElement): boolean {
  const { top, bottom } = row.getBoundingClientRect()
  return bottom > 48 && top < innerHeight - 48
}
