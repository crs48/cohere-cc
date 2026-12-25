import { type CSSProperties, useLayoutEffect, useRef } from "react"
import { Glyph } from "@/components/glyph"
import { answer } from "@/lib/answering"
import { formatCount, percent, shares } from "@/lib/numbers"
import { titleOf } from "@/lib/parts"
import { choiceOf, clipOf, perform, SIDES, segments } from "@/lib/reveal"
import { useView } from "@/sync/client"

export const LABELS = { agree: "Agree", pass: "Pass", disagree: "Disagree" }
export const KEYS = { agree: "A", pass: "S", disagree: "D" }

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
  const caring = { agree: view.agreeCare, pass: null, disagree: view.disagreeCare }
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
            // Where a question has room for it, this is there to be read.
            data-tip={answered && !exact && caring[side] ? `${caring[side]}% of them care a lot` : undefined}
            onClick={() => answer(id, choice)}
          >
            <span className="mark" aria-hidden>
              <Glyph side={side} />
              <span className="dot" />
            </span>
            {answered && (
              <span className="share">
                <span className="value">{`${percent(share[side])} `}</span>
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
