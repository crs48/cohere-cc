import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import { QuestionRow } from "@/components/question-row"
import { useMatching } from "@/lib/matching"

const BATCH = 20
/** Questions further away than this many screens are not drawn, though they keep their place and their height. */
const FAR = 1.5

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
  useFarAway(list, rows)
  useMatching("in-list", list, "h3 a", search, rows)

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
      {shown < ids.length && <div ref={setEnd} className="h-40" />}
    </>
  )
}

/** Marks the questions that nobody is going to see soon, so that the hundredth answer costs no more than the first. */
function useFarAway(list: RefObject<HTMLOListElement | null>, rows: string[]): void {
  const observer = useRef<IntersectionObserver>(undefined)
  useEffect(() => {
    const mark = (entries: IntersectionObserverEntry[]) => {
      for (const { target, isIntersecting } of entries) target.toggleAttribute("data-far", !isIntersecting)
    }
    observer.current = new IntersectionObserver(mark, { rootMargin: `${FAR * 100}% 0px` })
    return () => observer.current?.disconnect()
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when there are others
  useEffect(() => {
    for (const row of list.current!.children) observer.current!.observe(row)
  }, [rows])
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
