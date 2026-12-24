import { type RefObject, useId, useLayoutEffect, useRef } from "react"
import { AFTER_RESULT } from "@/components/around"
import { useSlidingPill } from "@/components/tabs"
import { care, revisit } from "@/lib/caring"
import { play } from "@/lib/motion"
import { titleOf } from "@/lib/parts"
import { useView } from "@/sync/client"
import type { Care } from "../../shared/protocol.ts"

const CARES: Record<Care, string> = { "-1": "A little", 0: "Normal", 1: "A lot" }

/** One bar for a little, and all three for a lot. As long as nobody has said anything, none of them stands out. */
export const Bars = ({ care }: { care: Care }) => (
  <svg viewBox="0 0 18 18" className="bars" data-care={care} fill="currentColor" aria-hidden>
    <rect x="2.25" y="10.5" width="3.25" height="5" rx="1" />
    <rect x="7.375" y="6.75" width="3.25" height="8.75" rx="1" />
    <rect x="12.5" y="3" width="3.25" height="12.5" rx="1" />
  </svg>
)

export const Bookmark = ({ filled }: { filled: boolean }) => (
  <svg viewBox="0 0 18 18" className="bookmark" data-filled={filled || undefined} fill="none" aria-hidden>
    <path d="M5.75 2.75h6.5a1.5 1.5 0 0 1 1.5 1.5v11L9 12.4l-4.75 2.85v-11a1.5 1.5 0 0 1 1.5-1.5Z" />
  </svg>
)

/**
 * What else there is to say about a question in a list once you have answered it: how much you care, and that you
 * want to come back to it. There is room for that where nothing has to move for it, and whoever does not care for
 * it never has to touch it.
 */
export function Signs({ id }: { id: string }) {
  const { choice, care: much, revisit: isMarked } = useView(id)
  const signs = useRef<HTMLDivElement>(null)
  const isThere = choice !== null
  useAfterResult(signs, isThere, AFTER_RESULT)
  if (!isThere) return null
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out like this in every browser
    <div ref={signs} role="group" aria-labelledby={titleOf(id)} data-result className="signs">
      {/* Whoever has passed has taken no side to care about. */}
      {choice !== 0 && (
        <Sign
          name="care"
          label={`How much you care: ${CARES[much].toLowerCase()}`}
          tip={much === 0 ? "Care a lot" : `You care ${CARES[much].toLowerCase()}`}
          keys="W"
          state={much}
          onClick={() => care(id)}
        >
          <Bars care={much} />
        </Sign>
      )}
      <Sign
        name="revisit"
        label="Revisit later"
        tip={isMarked ? "Saved under Revisit" : "Revisit later"}
        keys="R"
        state={isMarked}
        onClick={() => revisit(id)}
      >
        <Bookmark filled={isMarked} />
      </Sign>
    </div>
  )
}

function Sign({
  name,
  label,
  tip,
  keys,
  state,
  onClick,
  children,
}: {
  name: string
  label: string
  tip: string
  keys: string
  state: Care | boolean
  onClick: () => void
  children: React.ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const last = useRef(state)
  useLayoutEffect(() => {
    if (last.current === state) return
    last.current = state
    play(button.current!.firstElementChild!, { transform: (left) => `scale(${1 - left * 0.3})` }, "pop")
  }, [state])
  return (
    <button
      ref={button}
      type="button"
      className="sign"
      data-sign={name}
      data-set={(state !== 0 && state !== false) || undefined}
      aria-label={label}
      aria-pressed={typeof state === "boolean" ? state : undefined}
      data-tip={tip}
      data-tip-above
      data-keys={keys}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** The same on a question's own page, where there is room to say it in words, and to say how others feel about it. */
export function Caring({ id }: { id: string }) {
  const { choice, care: much, revisit: isMarked, agreeCare, disagreeCare } = useView(id)
  const [block, choices] = [useRef<HTMLElement>(null), useRef<HTMLDivElement>(null)]
  const title = useId()
  const isThere = choice !== null
  useAfterResult(block, isThere, AFTER_RESULT)
  useSlidingPill(choices, `${choice} ${much}`, "swift")
  if (!isThere) return null
  const others = howMuchOthersCare(agreeCare, disagreeCare)
  return (
    <section ref={block} data-rise data-result aria-label="More about your answer" className="mt-4">
      {others && <p className="text-2sm text-pretty text-muted-foreground">{others}</p>}
      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        {choice !== 0 && (
          <div>
            <h2 id={title} className="text-sm font-medium lg:text-2sm">
              How much do you care?
            </h2>
            {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a line in every browser */}
            <div
              ref={choices}
              role="group"
              aria-labelledby={title}
              className="choices relative mt-1.5 -ml-2.5 flex items-center"
            >
              {([-1, 0, 1] as const).map((each) => (
                <button
                  key={each}
                  type="button"
                  aria-pressed={each === much}
                  onClick={() => care(id, each)}
                  className="tab roomy relative isolate flex h-7.5 shrink-0 items-center rounded-full px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring-soft lg:h-7"
                >
                  {each === much && <span className="pill" aria-hidden />}
                  {CARES[each]}
                </button>
              ))}
            </div>
          </div>
        )}
        <button
          type="button"
          aria-pressed={isMarked}
          data-tip={isMarked ? "Saved under Revisit" : undefined}
          onClick={() => revisit(id)}
          className="choices tab roomy relative -mx-2 flex h-7.5 shrink-0 items-center gap-1.5 rounded-full px-2 whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring-soft lg:h-7"
        >
          <Bookmark filled={isMarked} />
          Revisit later
        </button>
      </div>
    </section>
  )
}

/** Only ever a number, and only once there are enough people that it says nothing about any one of them. */
function howMuchOthersCare(agree: number | null, disagree: number | null): string | null {
  if (agree)
    return `${agree}% of those who agree care a lot${disagree ? `, and ${disagree}% of those who disagree` : ""}.`
  return disagree ? `${disagree}% of those who disagree care a lot.` : null
}

/** It comes up a moment after the result. Whoever comes back to what they have answered finds it there. */
function useAfterResult(element: RefObject<HTMLElement | null>, isThere: boolean, delay: number): void {
  const last = useRef(isThere)
  useLayoutEffect(() => {
    const appeared = isThere && !last.current
    last.current = isThere
    if (appeared && element.current) play(element.current, { opacity: (left) => 1 - left }, "swift", { delay })
  }, [element, isThere, delay])
}
