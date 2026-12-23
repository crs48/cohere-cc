import { cn } from "@/lib/utils"

/** Two waves in step, which is what coherence means: agree above, disagree below. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth="3.4" strokeLinecap="round" aria-hidden className={className}>
      <path d="M2.7 9.3c3.1-4.1 6.2-4.1 9.3 0s6.2 4.1 9.3 0" className="stroke-agree" />
      <path d="M2.7 16.3c3.1-4.1 6.2-4.1 9.3 0s6.2 4.1 9.3 0" className="stroke-disagree" />
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        // With very large text it stops growing, because the buttons next to it need the room.
        "flex items-center gap-[0.38em] text-[min(1.3125rem,7vw)] font-extrabold tracking-[-0.035em]",
        className,
      )}
    >
      <Mark className="size-[1.24em] shrink-0" />
      Cohere
    </span>
  )
}
