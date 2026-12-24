import { useEffect, useRef, useState } from "react"
import { QuestionRow } from "@/components/question-row"

const BATCH = 20

/** Draws the list a screenful or two ahead of you, however long it is. */
export function QuestionList({
  ids,
  shown,
  onMore,
  within,
}: {
  ids: string[]
  shown: number
  onMore: (shown: number) => void
  within: string | null
}) {
  const [end, setEnd] = useState<HTMLElement | null>(null)
  const more = useRef(() => {})
  more.current = () => onMore(shown + BATCH)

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
      <ol className="question-list">
        {ids.slice(0, shown).map((id) => (
          <QuestionRow key={id} id={id} within={within} />
        ))}
      </ol>
      {shown < ids.length && <div ref={setEnd} className="h-40" />}
    </>
  )
}

export function SkeletonRows() {
  return (
    <div className="skeleton" aria-hidden>
      <div className="skeleton-rows">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <div key={n} className="skeleton-row">
            <i />
            <i />
          </div>
        ))}
      </div>
    </div>
  )
}
