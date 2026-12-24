import { type KeyboardEvent, type ReactNode, useId } from "react"
import { TopicSelect } from "@/components/topic-select"
import { bodyLength, MAX_BODY, tidyBody } from "../../shared/ask.ts"

/** Nobody has to think about how long a question may be until it is about to get too long. */
const FEW = 40

/** Where a question is written: what it says, the topic it belongs to, and what is to be done with it. */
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
  children,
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
  enterKeyHint?: "send"
  "data-shared"?: string
  children?: ReactNode
}) {
  const id = useId()
  const left = MAX_BODY - bodyLength(tidyBody(text))
  return (
    <>
      <div className="composer">
        <textarea
          enterKeyHint="done"
          {...field}
          aria-label={label}
          rows={2}
          value={text}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onEnter(event)
          }}
          aria-describedby={`${describedBy} ${id}-problem`.trim()}
          aria-invalid={isWrong || left < 0 || undefined}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2.5 pt-1 pb-2.5">
          <div className="min-w-0 flex-[1_1_8rem]">
            <TopicSelect
              aria-label="Topic"
              value={topicId}
              onChange={(event) => onTopic(event.target.value)}
              aria-invalid={isTopicMissing || undefined}
              aria-describedby={isTopicMissing ? `${id}-topic` : undefined}
            />
          </div>
          <div className="ml-auto flex flex-none items-center gap-3">
            {left <= FEW && (
              <p
                className="animate-in fade-in text-[0.8125rem] text-muted-foreground data-wrong:text-destructive"
                data-wrong={left < 0 || undefined}
              >
                <span className="tabular-nums">{Math.abs(left)}</span> <span className="sr-only">characters </span>
                <span>{left < 0 ? "too many" : "left"}</span>
              </p>
            )}
            {children}
          </div>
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
