import { type RefObject, useLayoutEffect, useRef, useState } from "react"
import { type Feel, type Playing, play } from "./motion"

/** What something looks like on its way out: 0 is in its place, 1 is gone. */
export type Look = Record<string, (out: number) => string | number>

/** A sheet with words on it hides what is below it from the second picture on, or you would read both at once. */
export const solid = (out: number): number => Math.min(1, (1 - out) / 0.35)

interface Way {
  coming: boolean
  playing: Playing
}

/**
 * Lets something come and go. If it is called back on its way out, or sent away before it has quite
 * arrived, it turns round where it is. Returns how long it takes to go, in milliseconds.
 */
export function useComing(
  shown: boolean,
  element: RefObject<HTMLElement | null>,
  look: Look,
  { coming = "swift", going = "vanish" }: { coming?: Feel; going?: Feel } = {},
): RefObject<number> {
  const way = useRef<Way>(null)
  const time = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the look of a thing does not change
  useLayoutEffect(() => {
    if (!element.current || (!way.current && !shown)) return
    const before = way.current
    if (before?.coming === shown) return
    // How far out it is right now.
    const { left } = before?.playing.now() ?? { left: 1 }
    const out = before && !before.coming ? 1 - left : left
    const frames = shown ? look : inverse(look)
    const options = { from: shown ? out : 1 - out, leaves: !shown }
    const playing = play(element.current, frames, shown ? coming : going, options)
    way.current = { coming: shown, playing }
    time.current = playing.lasts
  }, [shown])
  return time
}

const inverse = (look: Look): Look =>
  Object.fromEntries(Object.entries(look).map(([name, at]) => [name, (left: number) => at(1 - left)]))

/** The same for something that is only on the page while it is there. Says whether it is. */
export function usePresence(
  wanted: boolean,
  element: RefObject<HTMLElement | null>,
  look: Look,
  feels?: { coming?: Feel; going?: Feel },
): boolean {
  const [present, setPresent] = useState(wanted)
  if (wanted && !present) setPresent(true)
  const time = useComing(wanted, element, look, feels)
  useLayoutEffect(() => {
    if (wanted || !present) return
    const timer = setTimeout(() => setPresent(false), time.current)
    return () => clearTimeout(timer)
  }, [wanted, present, time])
  return present
}
