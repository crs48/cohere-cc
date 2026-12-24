import { type KeyboardEvent, type ReactNode, useId } from "react"
import { TopicSelect } from "@/components/topic-select"
import { bodyLength, MAX_BODY, tidyBody } from "../../shared/ask.ts"

/** Where a question is written: what it says, the topic it belongs to, and how much room is left. */
export function Composer({
  label,
  text,
  onText,
  topicId,
  onTopic,
  onEnter,
  problem,
  describedBy = "",
  isWrong = false,
  isTopicMissing = false,
  ...field
}: {
  label: string
  text: string
  onText: (text: string) => void
  topicId: string
  onTopic: (id: string) => void
  /** A question is one line, so this key never makes a second one. */
  onEnter: (event: KeyboardEvent) => void
  problem: ReactNode
  describedBy?: string
  isWrong?: boolean
  isTopicMissing?: boolean
  placeholder?: string
  autoFocus?: boolean
}) {
  const id = useId()
  const left = MAX_BODY - bodyLength(tidyBody(text))
  return (
    <>
      <div className="composer">
        <textarea
          {...field}
          aria-label={label}
          rows={2}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onEnter(event)
          }}
          enterKeyHint="done"
          aria-describedby={`${describedBy} ${id}-problem`.trim()}
          aria-invalid={isWrong || left < 0 || undefined}
        />
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2.5 pt-1 pb-2.5">
          <TopicSelect
            aria-label="Topic"
            value={topicId}
            onChange={(event) => onTopic(event.target.value)}
            aria-invalid={isTopicMissing || undefined}
            aria-describedby={isTopicMissing ? `${id}-topic` : undefined}
          />
          <p className={`ml-auto pr-1.5 text-[0.8125rem] ${left < 0 ? "text-destructive" : "text-muted-foreground"}`}>
            <span className="tabular-nums">{left}</span> <span className="sr-only">characters </span>left
          </p>
        </div>
      </div>
      <p id={`${id}-problem`} role="alert" className="composer-problem">
        {problem}
      </p>
      {isTopicMissing && (
        <p id={`${id}-topic`} role="alert" className="composer-problem">
          Pick a topic for it.
        </p>
      )}
    </>
  )
}
