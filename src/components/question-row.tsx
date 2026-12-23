import { Fragment, memo } from "react"
import { Answers } from "@/components/answers"
import { trail } from "@/lib/arrange"
import { plural } from "@/lib/numbers"
import { Link } from "@/lib/router"
import { store, useQuestion, useView } from "@/sync/client"

/** One question in a list. Each row follows only its own question, so an answer redraws one row. */
export const QuestionRow = memo(function QuestionRow({ id, within = null }: { id: string; within?: string | null }) {
  const question = useQuestion(id)
  if (!question) return null
  return (
    <li className="question-row border-b px-4 pt-3.5 pb-4 lg:px-5">
      {/* As high without words as with them: nothing may move when you become the first to answer. */}
      <div className="mb-1 flex min-h-5 items-baseline justify-between gap-3 text-[0.8125rem] leading-5 text-muted-foreground">
        <Trail topicId={question.topicId} within={within} />
        <Count id={id} />
      </div>
      <h3 className="mb-3 text-[1.0625rem] leading-snug font-medium text-pretty">
        <Link to={`/q/${id}`} className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          {question.body}
        </Link>
      </h3>
      <Answers id={id} />
    </li>
  )
})

/** Breadcrumbs, leaving out what the page you are on already says. */
export function Trail({ topicId, within }: { topicId: string; within: string | null }) {
  const path = trail(store.topics, topicId)
  const shown = path.slice(path.findIndex((topic) => topic.id === within) + 1)
  if (shown.length === 0) return null
  return (
    <span className="min-w-0 truncate">
      {shown.map((topic, i) => (
        <Fragment key={topic.id}>
          {i > 0 && <span aria-hidden> › </span>}
          <Link to={`/t/${topic.id}`} className="-my-1 py-1 hover:text-foreground hover:underline">
            {topic.name}
          </Link>
        </Fragment>
      ))}
    </span>
  )
}

export function Count({ id }: { id: string }) {
  const { total, choice } = useView(id)
  const asked = store.asked.get(id)
  let text = total > 0 ? plural(total, "answer") : ""
  if (asked) text = asked.status === "review" ? "Waiting for approval" : "Sending…"
  else if (total === 1 && choice !== null) text = "You’re the first"
  return <span className="shrink-0 tabular-nums">{text}</span>
}
