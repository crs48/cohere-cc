import { ChevronRight } from "lucide-react"
import { useEffect } from "react"
import { formatCount } from "@/lib/numbers"
import { queue, refresh, reviewKey } from "@/lib/review"
import { Link } from "@/lib/router"
import { useSignal } from "@/lib/signal"

/** The way to the questions that wait, on the devices of those who can approve them. */
export function ToReview() {
  const key = useSignal(reviewKey)
  const waiting = useSignal(queue)
  useEffect(() => void refresh(), [])

  if (!key) return null
  return (
    <Link
      to="/review"
      className="mb-5 flex h-12 items-center gap-2 border-y px-4 text-[0.9375rem] font-medium outline-none hover:bg-muted focus-visible:bg-muted lg:px-5"
    >
      <span className="min-w-0 flex-1 truncate">Questions to review</span>
      {waiting && <span className="text-muted-foreground tabular-nums">{formatCount(waiting.total)}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}
