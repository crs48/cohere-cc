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
      data-rise
      className="mx-5 mt-4 mb-1 flex min-h-11 items-center gap-2 rounded-xl px-4 text-[0.9375rem] font-medium shadow-(--raised-edge) outline-none hover:bg-raised-hover focus-visible:ring-3 focus-visible:ring-ring-soft lg:mt-0 lg:mb-6 lg:text-[0.8125rem]"
    >
      <span className="min-w-0 flex-1 truncate">Questions to review</span>
      {waiting && <span className="text-muted-foreground tabular-nums">{formatCount(waiting.total)}</span>}
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}
