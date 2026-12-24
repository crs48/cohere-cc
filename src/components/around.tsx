import { type RefObject, useLayoutEffect, useRef } from "react"
import { Glyph } from "@/components/glyph"
import { useCompanion } from "@/lib/companion"
import { isWide } from "@/lib/cursor"
import { play } from "@/lib/motion"
import { formatCount } from "@/lib/numbers"
import { store, useCircle, useCircleSize, useView } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"
import type { Tally } from "../sync/circle.ts"

/** Those of them who said the same as you. Whoever has passed has taken no side, so then it is how many agree. */
const sameAs = (choice: Choice, { agree, disagree }: Tally): number => (choice === -1 ? disagree : agree)

/** Whether there is anything to say about the people around you. A question is higher with a line about them. */
export function useHasAround(id: string): boolean {
  const { following, followers } = useCircle(id)
  const companion = useCompanion()
  return companion ? companion.said.has(id) : following !== null || followers !== null
}

/**
 * Below a result: how many of the people around you said the same as you. It says how many and never who,
 * because a question is no place to find out whom to be angry with. On somebody's own page it says what that
 * person thinks, once you have said what you think.
 */
export function WithYou({ id }: { id: string }) {
  const { choice } = useView(id)
  const { following, followers } = useCircle(id)
  const companion = useCompanion()
  const line = useRef<HTMLParagraphElement>(null)
  const said = companion?.said.get(id)
  const around = companion
    ? []
    : [following && { tally: following, who: "you follow" }, followers && { tally: followers, who: "followers" }]
        .filter((each) => each !== null)
        .map(({ tally, who }) => ({ tally, who, text: `${sameAs(choice ?? 0, tally)} of ${tally.total} ${who}` }))
  const isThere = choice !== null && (said !== undefined || around.length > 0)
  const text = isThere ? `${said ?? ""} ${around.map(({ text }) => text).join()}` : null
  useArrival(line, text)

  if (!isThere) return null
  if (companion && said) {
    const side = said === 1 ? "agree" : "disagree"
    return (
      <p ref={line} data-result className="with flex-nowrap">
        <span className="with-sign">
          <Glyph side={side} />
        </span>
        <span className="min-w-0 wrap-anywhere">{`${companion.name} ${side}s`}</span>
      </p>
    )
  }
  return (
    <p ref={line} data-result className="with">
      <span>{choice === 0 ? "Agree:" : "With you:"}</span>
      {around.map(({ tally: { agree, disagree }, who, text }) => (
        <span
          key={who}
          className="with-part"
          data-tip={`${formatCount(agree)} agree, ${formatCount(disagree)} disagree`}
        >
          {text}
        </span>
      ))}
    </p>
  )
}

/** The result is there first, and then what it means among the people you know, and what else there is to say. */
export const AFTER_RESULT = 0.14

/** Lets a line come up once there is something to say. */
function useArrival(line: RefObject<HTMLElement | null>, text: string | null): void {
  // Nobody has seen this question before the first time it is drawn.
  const last = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    const before = last.current
    last.current = text
    if (before === undefined || before === text || !line.current) return
    play(line.current, { opacity: (left) => 1 - left }, "swift", { delay: before === null ? AFTER_RESULT : 0 })
    if (before === null) makeRoom(line.current)
  }, [text, line])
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

/** On a question's own page: its result once more, among the people you follow and among your followers. */
export function AroundYou({ id }: { id: string }) {
  const { choice } = useView(id)
  const { following, followers } = useCircle(id)
  const { ready, following: here, followers: there } = useCircleSize()
  const block = useRef<HTMLElement>(null)
  const isThere = choice !== null && store.who !== null
  // Whoever comes to a question they have answered finds all of it there.
  const last = useRef(isThere)
  useLayoutEffect(() => {
    const appeared = isThere && !last.current
    last.current = isThere
    if (appeared && block.current)
      play(block.current, { opacity: (left) => 1 - left }, "glide", { delay: AFTER_RESULT * 2 })
  }, [isThere])
  if (!isThere) return null

  return (
    <section ref={block} data-rise data-result aria-label="People around you" className="mt-9 flex flex-col gap-5">
      {here > 0 || following ? <Sum title="People you follow" tally={following} choice={choice} /> : null}
      {there > 0 || followers ? <Sum title="Your followers" tally={followers} choice={choice} /> : null}
      {here + there === 0 && !following && !followers && (
        <p className="text-sm text-pretty text-muted-foreground lg:text-2sm">
          {ready
            ? "Nobody you follow on Bluesky, and none of your followers, is on Cohere yet."
            : "Looking up who you follow on Bluesky…"}
        </p>
      )}
    </section>
  )
}

function Sum({ title, tally, choice }: { title: string; tally: Tally | null; choice: Choice }) {
  const bar = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (bar.current)
      play(bar.current, { clipPath: (left) => `inset(0 ${left * 100}% 0 0 round 99px)` }, "glide", {
        delay: AFTER_RESULT * 2,
      })
  }, [])
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-2sm lg:text-xs">
        <h2 className="text-sm font-medium lg:text-2sm">{title}</h2>
        {tally && choice !== 0 && (
          <span className="text-muted-foreground tabular-nums">
            {`${formatCount(sameAs(choice, tally))} of ${formatCount(tally.total)} with you`}
          </span>
        )}
      </div>
      {tally ? (
        <>
          <span ref={bar} className="sum" aria-hidden>
            {(["agree", "disagree"] as const).map((side) =>
              tally[side] > 0 ? <span key={side} data-side={side} style={{ flexGrow: tally[side] }} /> : null,
            )}
          </span>
          <p className="flex gap-4 text-2sm text-muted-foreground tabular-nums lg:text-xs">
            <span>{`${formatCount(tally.agree)} agree`}</span>
            <span>{`${formatCount(tally.disagree)} disagree`}</span>
          </p>
        </>
      ) : (
        <p className="mt-1 text-2sm text-muted-foreground">None of them has answered this yet.</p>
      )}
    </div>
  )
}
