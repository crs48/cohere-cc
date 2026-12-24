import type { ReactNode } from "react"
import { Header, Title } from "@/components/chrome"
import { SkeletonRows } from "@/components/question-list"
import { childrenOf } from "@/lib/arrange"
import { Link } from "@/lib/router"
import { summarize } from "@/lib/summary"
import { useTitle } from "@/lib/title"
import { store, useSubject } from "@/sync/client"
import { askedByVisitor } from "../../shared/ask.ts"

/** Everything there is to talk about, and how far you have got. */
export function Topics() {
  useSubject("catalogue")
  useSubject("answers")
  useSubject("tallies")
  useTitle("Topics")
  const { byTopic } = summarize(store)
  const areas = childrenOf(store.topics, null)
  const comparable = areas.some((area) => byTopic.get(area.id)?.coherence != null)
  const visitors = [...store.questions.keys()].filter(askedByVisitor)

  return (
    <>
      <Header title={<Title>Topics</Title>} />
      <div className="px-4 pt-1 pb-5 lg:px-5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] lg:hidden">Topics</h1>
        {comparable && (
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            Coherence says how much people agree with each other: 100% when everybody is on the same side, 0% when it is
            an even split. It counts the questions you have answered.
          </p>
        )}
      </div>
      {areas.length === 0 && <SkeletonRows />}
      {visitors.length > 0 && (
        <div className="border-t py-2">
          <Row
            to="/?from=visitors"
            answered={visitors.filter((id) => store.votes.has(id)).length}
            questions={visitors.length}
          >
            Asked by visitors
          </Row>
        </div>
      )}
      {areas.map((area) => {
        const { answered = 0, questions = 0, coherence = null } = byTopic.get(area.id) ?? {}
        return (
          <section key={area.id} className="border-t pt-4 pb-3">
            <Link to={`/t/${area.id}`} className="block px-4 hover:underline lg:px-5">
              <h2 className="text-[1.0625rem] font-semibold">{area.name}</h2>
            </Link>
            <p className="px-4 text-[0.8125rem] text-muted-foreground tabular-nums lg:px-5">
              {[
                `${answered} of ${questions} answered`,
                ...(coherence === null ? [] : [`${Math.round(coherence * 100)}% coherence`]),
              ].join(" · ")}
            </p>
            <ul className="mt-1.5">
              {childrenOf(store.topics, area.id).map((topic) => {
                const { answered = 0, questions = 0 } = byTopic.get(topic.id) ?? {}
                return (
                  <li key={topic.id}>
                    <Row to={`/t/${topic.id}`} answered={answered} questions={questions}>
                      {topic.name}
                    </Row>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </>
  )
}

/** Some questions, and how many of them you have answered. */
function Row({
  to,
  answered,
  questions,
  children,
}: {
  to: string
  answered: number
  questions: number
  children: ReactNode
}) {
  return (
    <Link
      to={to}
      className="flex h-11 items-center gap-3 px-4 text-[0.9375rem] outline-none hover:bg-muted focus-visible:bg-muted lg:px-5"
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="h-1 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className="block h-full rounded-full bg-foreground"
          style={{ width: `${questions ? (answered / questions) * 100 : 0}%` }}
        />
      </span>
      <span className="w-10 text-right text-[0.8125rem] text-muted-foreground tabular-nums">
        {`${answered}/${questions}`}
      </span>
    </Link>
  )
}
