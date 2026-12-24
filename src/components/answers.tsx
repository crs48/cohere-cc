import { type CSSProperties, useLayoutEffect, useRef } from "react"
import { Glyph } from "@/components/glyph"
import { answer } from "@/lib/answering"
import { formatCount, shares } from "@/lib/numbers"
import { choiceOf, clipOf, perform, SIDES, segments } from "@/lib/reveal"
import { useView } from "@/sync/client"

const LABELS = { agree: "Agree", pass: "Pass", disagree: "Disagree" }
const KEYS = { agree: "A", pass: "S", disagree: "D" }

/** The id of a question's words on the page. They are what its answers are called for those who listen to it. */
export const titleOf = (id: string): string => `title/${id}`

/**
 * Agree, pass, disagree, and once you have chosen, how everybody else chose. They are the same
 * three buttons all along, so changing your mind is one more tap in a place you know. While you
 * are on another question they cannot be seen, but whoever listens to the page still finds them.
 * `exact` says how many people each number stands for.
 */
export function Answers({ id, open, exact = false }: { id: string; open: boolean; exact?: boolean }) {
  const view = useView(id)
  const answered = view.choice !== null
  const share = shares(view)
  const block = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => perform(block.current!, { open, view }), [open, view])

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a grid in every browser
    <div
      ref={block}
      role="group"
      aria-labelledby={titleOf(id)}
      className="answers"
      data-open={(open && !answered) || undefined}
      data-answered={answered || undefined}
    >
      <span className="bar" aria-hidden>
        {answered &&
          segments(view).map((segment, i) => (
            <span
              key={SIDES[i]}
              className="part"
              data-side={SIDES[i]}
              style={{ "--clip": clipOf(segment) } as CSSProperties}
            />
          ))}
      </span>
      {SIDES.map((side) => {
        const choice = choiceOf(side)
        return (
          <button
            key={side}
            type="button"
            className="answer"
            data-side={side}
            aria-pressed={view.choice === choice}
            onClick={() => answer(id, choice)}
          >
            <span className="mark" aria-hidden>
              <Glyph side={side} />
              <span className="dot" />
            </span>
            {answered && (
              <span className="share">
                <span className="value">{`${share[side]}% `}</span>
                <span className="roll" aria-hidden />
              </span>
            )}
            <span className="word">{LABELS[side]}</span>
            {answered && exact && (
              <span className="count">
                <span>{` ${formatCount(view[side])}`}</span>
                <span className="sr-only">{view[side] === 1 ? " answer" : " answers"}</span>
              </span>
            )}
            <kbd aria-hidden data-key={KEYS[side]} />
          </button>
        )
      })}
    </div>
  )
}
