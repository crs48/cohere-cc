import { type ReactNode, useRef } from "react"
import { Column, Header, PageTitle, Title } from "@/components/chrome"
import { Meter, Ring } from "@/components/progress"
import { SkeletonRows } from "@/components/question-list"
import { childrenOf } from "@/lib/arrange"
import { Link, usePlace } from "@/lib/router"
import { useRows } from "@/lib/rows"
import { summarize, type TopicSummary } from "@/lib/summary"
import { useTitle } from "@/lib/title"
import { cn } from "@/lib/utils"
import { store, useSubject } from "@/sync/client"
import { askedByVisitor } from "../../shared/ask.ts"

const NOTHING: TopicSummary = { questions: 0, answered: 0, coherence: null, compared: 0, withMajority: 0 }
const COHERENCE =
  "How much people agree with each other: 100% when everybody is on the same side, 0% when it is an even split. It counts the questions you have answered."

/** Everything there is to talk about, and how far you have got. */
export function Topics() {
  useSubject("catalogue")
  useSubject("answers")
  useSubject("tallies")
  useTitle("Topics")
  const { byTopic } = summarize(store)
  const areas = childrenOf(store.topics, null)
  const hasValue = ({ id }: { id: string }) => byTopic.get(id)?.coherence != null
  const comparable = areas.some(hasValue)
  const visitors = [...store.questions.keys()].filter(askedByVisitor)
  const list = useRef<HTMLDivElement>(null)
  const { current, handlers } = useRows(list, usePlace().key)
  const row = (to: string) => ({ to, current: current === to, isColumn: comparable })

  return (
    <>
      <Header title={<Title>Topics</Title>} />
      <Column>
        <div data-moves data-rise className="px-5 pt-1 pb-3 lg:hidden">
          <PageTitle>Topics</PageTitle>
          {/* There is no use in explaining what nobody can see yet. */}
          {areas.slice(0, 2).some(hasValue) && (
            <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
              Coherence is how much people agree with each other, on the questions you have answered.
            </p>
          )}
        </div>
        {areas.length === 0 && <SkeletonRows />}
        {areas.length > 0 && (
          <div data-moves data-rise className="flex gap-3 px-5 pt-6 pb-1.5 text-xs text-muted-foreground max-lg:hidden">
            <span className="mr-auto">Topic</span>
            {comparable && (
              <span className={COHERENCE_COLUMN}>
                <span data-tip={COHERENCE} data-tip-above className="explained">
                  Coherence
                </span>
                <span className="sr-only">{COHERENCE}</span>
              </span>
            )}
            <span className={ANSWERED_COLUMN}>Answered</span>
          </div>
        )}
        <div ref={list} {...handlers} className="relative pb-8">
          {visitors.length > 0 && (
            <div data-rise className="pb-2">
              <TopicRow
                {...row("/?from=visitors")}
                sum={{
                  ...NOTHING,
                  questions: visitors.length,
                  answered: visitors.filter((id) => store.isAnswered(id)).length,
                }}
              >
                Asked by visitors
              </TopicRow>
            </div>
          )}
          {areas.map((area) => (
            <section key={area.id} data-rise className="pb-3">
              <div data-moves className="sticky top-0 z-10 bg-background px-2 py-1 lg:top-14">
                <AreaRow id={area.id} {...row(`/t/${area.id}`)} sum={byTopic.get(area.id) ?? NOTHING}>
                  {area.name}
                </AreaRow>
              </div>
              <ul>
                {childrenOf(store.topics, area.id).map((topic) => (
                  <li key={topic.id}>
                    <TopicRow id={topic.id} {...row(`/t/${topic.id}`)} sum={byTopic.get(topic.id) ?? NOTHING}>
                      {topic.name}
                    </TopicRow>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Column>
    </>
  )
}

interface RowProps {
  /** The topic it leads to, if it is one. */
  id?: string
  to: string
  current: boolean
  /** Whether there is a column for how much people agree. */
  isColumn: boolean
  sum: TopicSummary
  children: ReactNode
}

const ROW =
  "relative isolate flex items-center gap-x-3 rounded-xl px-3 outline-none active:bg-lens lg:rounded-lg scroll-mt-14 scroll-mb-20 lg:scroll-mt-26 lg:scroll-mb-8"
/** On a wide screen the numbers are below each other, and below what they are about. */
const COHERENCE_COLUMN = "shrink-0 lg:w-26"
const ANSWERED_COLUMN = "shrink-0 text-right lg:w-16"

function AreaRow({ id, to, current, isColumn, sum: { answered, questions, coherence }, children }: RowProps) {
  return (
    <Link to={to} data-row={to} className={cn(ROW, "min-h-10 flex-wrap bg-lens-soft py-2 text-[0.8125rem] lg:min-h-9")}>
      {current && <span className="pill -z-1" aria-hidden />}
      <h2 data-shared={`t/${id}`} className="mr-auto min-w-0 truncate font-semibold">
        {children}
      </h2>
      <Coherence of={coherence} says="coherence" isColumn={isColumn} />
      <Answered answered={answered} questions={questions} />
    </Link>
  )
}

/** Some questions, and how many of them you have answered. */
function TopicRow({ id, to, current, isColumn, sum: { answered, questions, coherence }, children }: RowProps) {
  return (
    <Link
      to={to}
      data-row={to}
      className={cn(ROW, "mx-2 min-h-12 text-[0.9375rem] font-medium lg:min-h-9 lg:text-[0.8125rem]")}
    >
      {current && <span className="pill -z-1" aria-hidden />}
      <Ring part={questions > 0 ? answered / questions : 0} className="size-4.5 shrink-0 lg:size-4" />
      <span data-shared={id && `t/${id}`} className="mr-auto min-w-0 truncate">
        {children}
      </span>
      <span className="max-lg:hidden">
        <Coherence of={coherence} isColumn={isColumn} />
      </span>
      <Answered answered={answered} questions={questions} />
    </Link>
  )
}

/** On a phone it says what it is, because there is no room for a word above it. */
function Coherence({ of: value, says, isColumn }: { of: number | null; says?: string; isColumn: boolean }) {
  // Not yet: you have not answered anything here, or nobody else has.
  if (value === null) {
    return isColumn && <span className={cn("hidden text-faint lg:block", COHERENCE_COLUMN)}>–</span>
  }
  return (
    <span
      className={cn(
        "flex items-center gap-2 text-[0.8125rem] font-normal text-muted-foreground tabular-nums",
        COHERENCE_COLUMN,
      )}
    >
      <Meter part={value} className="w-14 max-lg:hidden" />
      <span>
        {`${Math.round(value * 100)}%`}
        {says && <span className="lg:sr-only">{` ${says}`}</span>}
      </span>
    </span>
  )
}

const Answered = ({ answered, questions }: { answered: number; questions: number }) => (
  <span className={cn("text-[0.8125rem] font-normal text-muted-foreground tabular-nums", ANSWERED_COLUMN)}>
    {`${answered} of ${questions}`}
  </span>
)
