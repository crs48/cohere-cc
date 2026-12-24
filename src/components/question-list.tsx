import { useEffect, useMemo, useRef, useState } from "react"
import { QuestionRow } from "@/components/question-row"
import { useMatching } from "@/lib/matching"

const BATCH = 20

/** Draws the list a screenful or two ahead of you, however long it is. */
export function QuestionList({
  ids,
  shown,
  onMore,
  within,
  search,
}: {
  ids: string[]
  shown: number
  onMore: (shown: number) => void
  within: string | null
  search: string
}) {
  const [end, setEnd] = useState<HTMLElement | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const more = useRef(() => {})
  more.current = () => onMore(shown + BATCH)
  const rows = useMemo(() => ids.slice(0, shown), [ids, shown])
  // It may be the topic that somebody was looking for.
  useMatching("in-list", list, "h3 a, .meta a", search, rows)

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new observer reports at once if the end is still in sight
  useEffect(() => {
    if (!end) return
    const observer = new IntersectionObserver(([entry]) => entry!.isIntersecting && more.current(), {
      rootMargin: "0px 0px 1600px",
    })
    observer.observe(end)
    return () => observer.disconnect()
  }, [end, shown])

  return (
    <>
      <ol ref={list} data-search={search || undefined} className="question-list">
        {rows.map((id) => (
          <QuestionRow key={id} id={id} within={within} />
        ))}
      </ol>
      {/* If the browser held on to this one, it would run after it as the list grows above it, all the way to the end. */}
      {shown < ids.length && <div ref={setEnd} className="h-40 [overflow-anchor:none]" />}
    </>
  )
}

export function SkeletonRows() {
  return (
    <div className="skeleton-rows" aria-hidden>
      {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
        <div key={n} className="skeleton-row">
          <i />
          <i />
        </div>
      ))}
    </div>
  )
}
