import { useLayoutEffect, useRef } from "react"
import { isWide } from "@/lib/cursor"
import { play } from "@/lib/motion"
import { useCircle, useView } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"
import type { Tally } from "../sync/circle.ts"

const sameAs = (choice: Choice, { agree, pass, disagree }: Tally): number =>
  choice === 1 ? agree : choice === 0 ? pass : disagree

/** Whether there is anything to say about the people around you. A question is higher with a line about them. */
export function useHasAround(id: string): boolean {
  const { following, followers } = useCircle(id)
  return following !== null || followers !== null
}

/** The result is there first, and then what it means among the people you know. */
const AFTER_RESULT = 0.14

/**
 * How many of the people around you said the same as you. It says how many and never who: a question is no
 * place to find out whom to be angry with.
 */
export function WithYou({ id }: { id: string }) {
  const { choice } = useView(id)
  const { following, followers } = useCircle(id)
  const line = useRef<HTMLParagraphElement>(null)
  const what =
    choice === null || !(following || followers)
      ? null
      : [following && { tally: following, who: "you follow" }, followers && { tally: followers, who: "followers" }]
          .filter((each) => each !== null)
          .map(({ tally, who }) => ({ tally, text: `${sameAs(choice, tally)} of ${tally.total} ${who}` }))
  const text = what?.map(({ text }) => text).join() ?? null

  // Nobody has seen this question before the first time it is drawn.
  const last = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    const before = last.current
    last.current = text
    if (before === undefined || before === text || !line.current) return
    play(line.current, { opacity: (left) => 1 - left }, "swift", { delay: before === null ? AFTER_RESULT : 0 })
    if (before === null) makeRoom(line.current)
  }, [text])

  if (!what) return null
  return (
    <p ref={line} className="with">
      <span>With you:</span>
      {what.map(({ tally: { agree, pass, disagree }, text }, i) => (
        <span key={i ? "followers" : "following"} data-tip={`${agree} agree, ${pass} passed, ${disagree} disagree`}>
          {text}
        </span>
      ))}
    </p>
  )
}

/** On a wide screen it goes below the question, which moves up a little for it. */
function makeRoom(line: HTMLElement): void {
  const title = line.closest(".face")?.querySelector<HTMLElement>("h3")
  if (!isWide() || !title) return
  const now = title.offsetTop
  line.style.display = "none"
  const by = title.offsetTop - now
  line.style.removeProperty("display")
  play(title, { transform: (left) => `translateY(${left}px)` }, "glide", { from: by })
}
