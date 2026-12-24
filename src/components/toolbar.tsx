import { ArrowUp, ChevronDown } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Tabs } from "@/components/tabs"
import { SHOWS, type Show, SORTS, type Sort } from "@/lib/arrange"
import { isWide } from "@/lib/cursor"
import { plural } from "@/lib/numbers"
import { listTop } from "@/lib/parts"
import { type Look, usePresence } from "@/lib/presence"
import { navigate } from "@/lib/router"

export const SORT_NAMES: Record<Sort, string> = {
  popular: "Popular",
  trending: "Trending",
  new: "New",
  shuffle: "Shuffle",
}
export const SHOW_NAMES: Record<Show, string> = { unanswered: "Unanswered", all: "All", answered: "Answered" }

/** The order of the list, which questions are in it, and whether there are new ones. */
export function Toolbar({
  sort,
  show,
  address,
  fresh,
  onFresh,
  searching,
}: {
  sort: Sort
  show: Show
  /** The address of the same list with something changed. */
  address: (change: Record<string, string>) => string
  fresh: number
  onFresh: () => void
  searching: boolean
}) {
  return (
    <Bar searching={searching}>
      <Tabs
        label="Sort"
        current={sort}
        choices={SORTS.map((each) => ({
          value: each,
          name: SORT_NAMES[each],
          to: address({ sort: each }),
          news: each === "new" && fresh > 0 ? plural(fresh, "new question") : undefined,
        }))}
        className="tabs-scroll no-scrollbar"
      />
      <Tabs
        label="Show"
        current={show}
        choices={SHOWS.map((each) => ({ value: each, name: SHOW_NAMES[each], to: address({ show: each }) }))}
        className="max-lg:hidden"
      />
      <Filter
        show={show}
        isChanged={show !== (searching ? "all" : "unanswered")}
        onChange={(show) => navigate(address({ show }), { replace: true })}
      />
      <Fresh count={fresh} onClick={onFresh} />
    </Bar>
  )
}

/**
 * Stays at the top while the list goes by below it, and is only set apart from it once there is something below it.
 * In a search on a phone it is the field that stays, and the toolbar goes under it: there is no room for both.
 */
function Bar({ searching, children }: { searching: boolean; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    // The list begins at a mark one pixel high. As soon as less than all of it is in view, there is something below.
    const own = Number.parseFloat(getComputedStyle(bar.current!).top)
    const top = searching && !isWide() ? own + bar.current!.offsetHeight : own
    const see = ([entry]: IntersectionObserverEntry[]) =>
      setStuck(entry!.intersectionRatio < 1 && entry!.boundingClientRect.top < top)
    const observer = new IntersectionObserver(see, { rootMargin: `${-top}px 0px 0px`, threshold: 1 })
    observer.observe(listTop()!)
    return () => observer.disconnect()
  }, [searching])
  return (
    <div
      ref={bar}
      id="toolbar"
      data-stays="toolbar"
      data-searching={searching || undefined}
      data-stuck={stuck || undefined}
      className="toolbar"
    >
      {children}
    </div>
  )
}

/**
 * On a phone, which questions there are is a menu. It has an edge, as the topics have, because it
 * picks questions as they do, while the words before it only put them in order.
 */
function Filter({
  show,
  isChanged,
  onChange,
}: {
  show: Show
  /** Whether somebody has chosen something else than what the list begins with. */
  isChanged: boolean
  onChange: (show: Show) => void
}) {
  return (
    <label className="filter" data-active={isChanged || undefined}>
      <span className="sr-only">Show</span>
      <select value={show} onChange={(event) => onChange(event.target.value as Show)}>
        {SHOWS.map((each) => (
          <option key={each} value={each}>
            {SHOW_NAMES[each]}
          </option>
        ))}
      </select>
      <span aria-hidden>{SHOW_NAMES[show]}</span>
      <ChevronDown strokeWidth={2} aria-hidden />
    </label>
  )
}

const DROP: Look = {
  opacity: (out) => 1 - out,
  transform: (out) => `translateY(${out * -14}px) scale(${1 - out * 0.05})`,
}

/**
 * New questions are announced, and not pushed in under your finger. On a wide screen there is room to say so in the
 * toolbar itself. On a phone there is none that does not cover any words, so there it is a dot on the way to them.
 */
function Fresh({ count, onClick }: { count: number; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const present = usePresence(count > 0, button, DROP, { coming: "glide", going: "swift" })
  const last = useRef(count)
  if (count > 0) last.current = count
  if (!present) return null
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-foreground max-lg:hidden">
      <button
        ref={button}
        type="button"
        inert={count === 0}
        onClick={onClick}
        className="floating pointer-events-auto flex h-8 items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-2sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"
      >
        <ArrowUp className="size-3.5 text-muted-foreground" strokeWidth={2} aria-hidden />
        <span>{plural(last.current, "new question")}</span>
      </button>
    </div>
  )
}
