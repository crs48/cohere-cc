import { Check } from "lucide-react"
import { type MouseEvent, useRef } from "react"
import { flushSync } from "react-dom"
import { advance } from "@/lib/advance"
import { shares } from "@/lib/numbers"
import { autoAdvance } from "@/lib/settings"
import { engine, useView } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"

const CHOICES = [
  { choice: -1, id: "disagree", name: "Disagree" },
  { choice: 0, id: "pass", name: "Pass" },
  { choice: 1, id: "agree", name: "Agree" },
] as const satisfies { choice: Choice; id: string; name: string }[]

/** Disagree, pass, agree. Once you have chosen, how everybody else chose. */
export function Answers({ id }: { id: string }) {
  const view = useView(id)
  const wasAnswered = useRef(view.choice !== null)
  const answered = view.choice !== null
  const share = shares(view)

  const answer = (event: MouseEvent<HTMLButtonElement>, choice: Choice) => {
    // Safari does not do this by itself, and the letter keys go on from here.
    event.currentTarget.focus({ preventScroll: true })
    // Drawn at once, because a row can grow when it is answered, and the list moves on by what it measures then.
    flushSync(() => engine.answer(id, choice))
    if (answered) return
    navigator.vibrate?.(8)
    if (autoAdvance.get()) advance(event.currentTarget.parentElement!)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a grid in every browser
    <div role="group" aria-label="Your answer" className="answers" data-answered={answered || undefined}>
      {answered && (
        <span className="bar" data-fresh={!wasAnswered.current || undefined} aria-hidden>
          {CHOICES.map(
            (each) =>
              view[each.id] > 0 && (
                <span key={each.id} style={{ flexGrow: view[each.id], background: `var(--${each.id})` }} />
              ),
          )}
        </span>
      )}
      {CHOICES.map(({ choice, id: name, name: label }) => {
        const mine = view.choice === choice
        return (
          <button
            key={name}
            type="button"
            className="answer"
            data-choice={name}
            aria-pressed={mine}
            onClick={(event) => answer(event, choice)}
          >
            {answered ? (
              <span>
                <span className="whitespace-nowrap">
                  {mine ? <MyDot /> : <span className="answer-dot" aria-hidden />}
                  <span>{`${share[name]}%`}</span>
                </span>{" "}
                <span>{label}</span>
              </span>
            ) : (
              label
            )}
          </button>
        )
      })}
    </div>
  )
}

function MyDot() {
  return (
    <span className="answer-dot mr-1 inline-flex size-3.5 items-center justify-center text-white">
      <Check strokeWidth={4} className="size-2.5" aria-hidden />
    </span>
  )
}
