import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react"
import { type Spot, slideFrom } from "@/lib/highlight"
import { between, type Feel, isMoving } from "@/lib/motion"
import { type Look, usePresence } from "@/lib/presence"
import { Link } from "@/lib/router"
import { cn } from "@/lib/utils"

/** A few choices next to each other. The highlight goes from the one you were on to the one you pick. */
export function Tabs({
  label,
  choices,
  current,
  className,
}: {
  label: string
  /** If there is `news` behind one of them, it has a dot. */
  choices: { value: string; name: ReactNode; to: string; news?: string | undefined }[]
  current: string
  className?: string
}) {
  const nav = useRef<HTMLElement>(null)
  useSlidingPill(nav, current, "swift")
  return (
    <nav ref={nav} aria-label={label} className={cn("relative flex items-center sm:gap-0.5", className)}>
      {choices.map(({ value, name, to, news }) => (
        <Link
          key={value}
          to={to}
          replace
          aria-current={value === current ? "true" : undefined}
          className="tab roomy relative isolate flex h-7.5 shrink-0 items-center rounded-full px-[0.3125rem] pb-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring-soft min-[24.375rem]:px-[0.4375rem] sm:px-2.5 lg:h-7 lg:pb-0"
        >
          {value === current && <span className="pill" aria-hidden />}
          {/* Not beside the others on its own: a browser that translates the page puts something else in its place. */}
          <span>{name}</span>
          <News text={news} />
        </Link>
      ))}
    </nav>
  )
}

const DOT: Look = { opacity: (out) => 1 - out, transform: (out) => `scale(${1 - out * 0.7})` }

function News({ text }: { text: string | undefined }) {
  const dot = useRef<HTMLSpanElement>(null)
  const last = useRef(text)
  if (text) last.current = text
  if (!usePresence(text !== undefined, dot, DOT, { coming: "pop" })) return null
  return (
    <span ref={dot} className="news lg:hidden">
      <span className="sr-only">{`, ${last.current}`}</span>
    </span>
  )
}

/**
 * Slides the pill in a container from where you last saw it to the one it is in now, and scrolls
 * the container so far that all of it is in view. Without a feel, it is just there. If it `passes`
 * something that stays in its place while the others go by below it, it does so above that.
 */
export function useSlidingPill(
  container: RefObject<HTMLElement | null>,
  current: string,
  feel: Feel | null = "glide",
  { scrolls = true, passes = false } = {},
): void {
  const last = useRef<{ current: string; seen: () => Spot }>(undefined)
  useLayoutEffect(() => {
    const [box, pill] = [container.current, container.current?.querySelector<HTMLElement>(".pill")]
    if (!box || !pill) {
      last.current = undefined
      return
    }
    const moved = last.current?.current !== current
    if (!moved && isMoving(pill)) return
    const from = last.current?.seen()
    const [x, y] = moved && scrolls ? reveal(box, pill) : [0, 0]
    const spot = spotOf(pill, box)
    let seen = () => spot
    if (moved && from && feel) {
      // What you have seen last, before the container was scrolled.
      const start = { ...from, left: from.left + x, top: from.top + y }
      const { now, lasts } = slideFrom(pill, start, spot, feel)
      if (passes) passOver(pill.parentElement!, lasts)
      seen = () => mix(start, spot, now().left)
    }
    last.current = { current, seen }
  })
}

/** Lifts what holds the pill above everything else for so long, in milliseconds. */
const lifted = new WeakMap<HTMLElement, number>()
function passOver(holder: HTMLElement, time: number): void {
  clearTimeout(lifted.get(holder))
  holder.style.zIndex = "11"
  lifted.set(
    holder,
    window.setTimeout(() => holder.style.removeProperty("z-index"), time),
  )
}

function spotOf(element: HTMLElement, container: HTMLElement): Spot {
  const [box, from] = [element.getBoundingClientRect(), container.getBoundingClientRect()]
  const { scrollLeft, scrollTop } = container
  const [left, top] = [box.left - from.left + scrollLeft, box.top - from.top + scrollTop]
  return { left, top, width: box.width, height: box.height }
}

const mix = (from: Spot, to: Spot, left: number): Spot => ({
  left: between(from.left, to.left, left),
  top: between(from.top, to.top, left),
  width: between(from.width, to.width, left),
  height: between(from.height, to.height, left),
})

/** Scrolls a container, and nothing but the container, until all of an element is in view. Says how far. */
function reveal(container: HTMLElement, element: HTMLElement): [number, number] {
  const [box, view] = [element.getBoundingClientRect(), container.getBoundingClientRect()]
  const { scrollLeft, scrollTop } = container
  const x = Math.min(0, box.left - view.left) || Math.max(0, box.right - view.right)
  const y = Math.min(0, box.top - view.top) || Math.max(0, box.bottom - view.bottom)
  if (x || y) container.scrollBy({ left: x, top: y, behavior: "instant" })
  return [container.scrollLeft - scrollLeft, container.scrollTop - scrollTop]
}
