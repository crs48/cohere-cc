import { Fragment, type MouseEvent, memo } from "react"
import { Answers } from "@/components/answers"
import { Status } from "@/components/glyph"
import { open } from "@/lib/answering"
import { trail } from "@/lib/arrange"
import { cursor, isWide, useIsCurrent } from "@/lib/cursor"
import { plural } from "@/lib/numbers"
import { Link, navigate } from "@/lib/router"
import { store, useQuestion, useView } from "@/sync/client"

/** One question in a list. Each row follows only its own question, so an answer redraws two rows, not the list. */
export const QuestionRow = memo(function QuestionRow({ id, within = null }: { id: string; within?: string | null }) {
  const question = useQuestion(id)
  const { choice } = useView(id)
  const current = useIsCurrent(id)
  if (!question) return null
  const waiting = choice === null

  const click = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element
    if (event.defaultPrevented || target.closest(".answers, .meta a")) return
    // Whoever listens to the page or goes by keys gets what the link says it is.
    const byHand = event.detail > 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey
    if (byHand && waiting && !current) {
      event.preventDefault()
      open(id)
      return
    }
    // The one you open is the one you are on when you come back.
    if (byHand && isWide()) cursor.set(id)
    if (!target.closest("a") && getSelection()?.isCollapsed) navigate(`/q/${id}`)
  }

  return (
    // Its text is a link, which does the same for the keyboard.
    <li
      className="question-row"
      data-question={id}
      data-current={current || undefined}
      data-answered={!waiting || undefined}
      onClickCapture={click}
    >
      <div className="card">
        <span className="lens" aria-hidden />
        <div className="face">
          <Status choice={choice} />
          <h3 data-shared={`q/${id}`}>
            <Link to={`/q/${id}`}>{question.body}</Link>
          </h3>
          <p className="meta">
            <Topic topicId={question.topicId} within={within} />
            <Count id={id} />
          </p>
          <Answers id={id} open={current} />
        </div>
      </div>
    </li>
  )
})

/** The topic a question belongs to, unless you are in it already. */
function Topic({ topicId, within }: { topicId: string; within: string | null }) {
  const topic = store.topics.get(topicId)
  if (!topic || topicId === within) return null
  return <Link to={`/t/${topicId}`}>{topic.name}</Link>
}

/** Breadcrumbs, leaving out what the page you are on already says. */
export function Trail({ topicId, within }: { topicId: string; within: string | null }) {
  const path = trail(store.topics, topicId)
  const shown = path.slice(path.findIndex((topic) => topic.id === within) + 1)
  if (shown.length === 0) return null
  return (
    <span className="block min-w-0 truncate">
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
