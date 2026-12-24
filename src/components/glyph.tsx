import { useLayoutEffect, useRef } from "react"
import { play } from "@/lib/motion"
import { placeAmong, SIDES, type Side } from "@/lib/reveal"
import type { Choice } from "../../shared/protocol.ts"

const PATHS: Record<Side, string> = {
  disagree: "M5.7 5.7 12.3 12.3M12.3 5.7 5.7 12.3",
  pass: "M5 9H13",
  agree: "M4.9 9.4 7.7 12.2 13.1 6.3",
}

/** A cross, a dash or a tick. */
export function Glyph({ side }: { side: Side }) {
  return (
    <svg viewBox="0 0 18 18" className="glyph" data-side={side} fill="none" aria-hidden>
      <path d={PATHS[side]} pathLength={1} />
    </svg>
  )
}

/** The circle in front of a question: empty as long as it is waiting for you, and then filled with your answer. */
export function Status({ choice }: { choice: Choice | null }) {
  const icon = useRef<SVGSVGElement>(null)
  const last = useRef(choice)
  useLayoutEffect(() => {
    const before = last.current
    last.current = choice
    if (choice === before || choice === null) return
    const [, disc, glyph] = icon.current!.children as unknown as SVGElement[]
    play(disc!, { transform: (left) => `scale(${1 - left * 0.75})` }, "pop", { delay: 0.02 })
    play(glyph!, { strokeDashoffset: (left) => left * 1.15 }, "glide", { delay: 0.08 })
  }, [choice])
  const side = choice === null ? null : SIDES[placeAmong(choice)]!
  return (
    <svg ref={icon} viewBox="0 0 18 18" className="status" data-side={side ?? undefined} fill="none" aria-hidden>
      <circle className="ring" cx="9" cy="9" r="7.25" />
      <circle className="disc" cx="9" cy="9" r="8" />
      <path className="tick" d={side ? PATHS[side] : ""} pathLength={1} />
    </svg>
  )
}
