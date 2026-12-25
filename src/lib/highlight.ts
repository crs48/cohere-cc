import { between, type Feel, type Playing, play } from "./motion"

/** Where something is, seen from any corner you like, as long as it is always the same one. */
export interface Spot {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Shows a highlight on its way from where it was. It is never stretched, which would spoil its
 * round corners, but as large as the larger of the two and cut to size on the way.
 */
export function slideFrom(
  element: HTMLElement,
  then: Spot,
  now: Spot,
  feel: Feel,
  {
    round = getComputedStyle(element).borderRadius,
    ...options
  }: { delay?: number; speed?: number; round?: string } = {},
): Playing {
  const [x, y] = [then.left - now.left, then.top - now.top]
  const [width, height] = [Math.max(then.width, now.width), Math.max(then.height, now.height)]
  const { style } = element
  style.width = `${width}px`
  style.height = `${height}px`
  const playing = play(
    element,
    {
      transform: (left) => `translate(${x * left}px, ${y * left}px)`,
      clipPath(left) {
        // It may shoot past where it is going, but it does not become larger or smaller than either of the two.
        const size = Math.min(1, Math.max(0, left))
        const [right, bottom] = [between(then.width, now.width, size), between(then.height, now.height, size)]
        return `inset(0px ${width - right}px ${height - bottom}px 0px round ${round})`
      },
    },
    feel,
    options,
  )
  const clean = () => {
    style.removeProperty("width")
    style.removeProperty("height")
  }
  const timer = setTimeout(clean, playing.lasts)
  return {
    ...playing,
    cancel() {
      clearTimeout(timer)
      playing.cancel()
      clean()
    },
  }
}
