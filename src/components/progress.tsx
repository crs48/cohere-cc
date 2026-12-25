import { useLayoutEffect, useRef } from "react"
import { play } from "@/lib/motion"
import { percent } from "@/lib/numbers"
import { countOn, roll } from "@/lib/reveal"
import { cn } from "@/lib/utils"

/** How far you have got with a topic: a ring that closes, and a tick once there is nothing left. */
export function Ring({ part, className }: { part: number; className?: string }) {
  const done = part >= 1
  return (
    <svg viewBox="0 0 14 14" fill="none" className={className} data-done={done || undefined} aria-hidden>
      <circle cx="7" cy="7" r="5.25" className="progress-track" />
      <circle
        cx="7"
        cy="7"
        r="5.25"
        pathLength={1}
        strokeDasharray="1 2"
        strokeDashoffset={1 - part}
        transform="rotate(-90 7 7)"
        className="progress-part"
        opacity={part > 0 ? 1 : 0}
      />
      <path d="M4.6 7.2 6.3 8.9 9.5 5.3" pathLength={1} className="progress-tick" />
    </svg>
  )
}

/** A part of a whole, and never less of it than a dot, or it would look like a mistake. When it comes into being, it fills up. */
export function Meter({ part, delay = 0, className }: { part: number; delay?: number; className?: string }) {
  const fill = useRef<HTMLSpanElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only once
  useLayoutEffect(() => {
    play(fill.current!, { transform: (left) => `translateX(${-100 * left}%)` }, "glide", { delay })
  }, [])
  return (
    <span className={cn("block h-1 overflow-hidden rounded-full bg-lens-edge", className)} aria-hidden>
      <span
        ref={fill}
        className="block h-full rounded-full bg-foreground transition-[width] duration-300"
        style={{ width: part > 0 ? `max(${part * 100}%, 0.375rem)` : 0 }}
      />
    </span>
  )
}

/** A line that says how many there are. One more, and it counts on. */
export function Tally({ text, className }: { text: string; className?: string }) {
  const line = useRef<HTMLSpanElement>(null)
  const last = useRef(text)
  useLayoutEffect(() => {
    if (last.current !== text) countOn(line.current!, last.current, text)
    last.current = text
  }, [text])
  return (
    <span ref={line} className={cn("tabular-nums", className)}>
      {text}
    </span>
  )
}

/** A percentage. It counts up when it comes into being, and goes on from there when it changes. */
export function Percent({ value }: { value: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const last = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (last.current !== value) roll(box.current!, last.current, value, 0)
    last.current = value
  }, [value])
  return (
    <span ref={box} className="share">
      <span className="value">{percent(value)}</span>
      <span className="roll" aria-hidden />
    </span>
  )
}
