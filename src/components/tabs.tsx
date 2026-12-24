import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react"
import { type Spot, slideFrom } from "@/lib/highlight"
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
  choices: { value: string; name: ReactNode; to: string }[]
  current: string
  className?: string
}) {
  const nav = useRef<HTMLElement>(null)
  useSlidingPill(nav, current)
  return (
    <nav ref={nav} aria-label={label} className={cn("relative flex items-center gap-0.5", className)}>
      {choices.map(({ value, name, to }) => (
        <Link
          key={value}
          to={to}
          replace
          aria-current={value === current ? "true" : undefined}
          className="tab relative isolate flex h-7.5 shrink-0 items-center rounded-full px-[0.4375rem] outline-none focus-visible:ring-3 focus-visible:ring-ring-soft min-[24.375rem]:px-2 sm:px-2.5 lg:h-7"
        >
          {value === current && <span className="pill" aria-hidden />}
          {name}
        </Link>
      ))}
    </nav>
  )
}

/** Slides the pill in a container to where it is now, whenever it has moved to somewhere else. */
export function useSlidingPill(container: RefObject<HTMLElement | null>, current: string): void {
  const last = useRef<{ current: string; spot: Spot }>(undefined)
  useLayoutEffect(() => {
    const pill = container.current?.querySelector<HTMLElement>(".pill")
    if (!pill) {
      last.current = undefined
      return
    }
    const [box, from] = [pill.getBoundingClientRect(), container.current!.getBoundingClientRect()]
    const { scrollLeft, scrollTop } = container.current!
    const spot = {
      left: box.left - from.left + scrollLeft,
      top: box.top - from.top + scrollTop,
      width: box.width,
      height: box.height,
    }
    if (last.current && last.current.current !== current) slideFrom(pill, last.current.spot, spot, "glide")
    last.current = { current, spot }
  }, [container, current])
}
