import { ChevronRight } from "lucide-react"
import { Fragment, type ReactNode, useLayoutEffect, useRef } from "react"
import { Title } from "@/components/chrome"
import { childrenOf, trail, withDescendants } from "@/lib/arrange"
import { Link } from "@/lib/router"
import { store, useSubject, useSubjectLater } from "@/sync/client"

interface Props {
  topicId: string | null
  /** The address of the same kind of list on another page. */
  address: (change: Record<string, string>, base: string) => string
}

/** On a wide screen: where you are, with a way up, and how far you have got. */
export function Where({ topicId, address }: Props) {
  useSubject("catalogue")
  const path = topicId === null ? [] : trail(store.topics, topicId)
  if (path.length === 0) return <Title>Questions</Title>
  return (
    <>
      <nav aria-label="Breadcrumb" className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
        {path.slice(0, -1).map(({ id, name }) => (
          <Fragment key={id}>
            <Link to={address({}, `/t/${id}`)} className="rounded hover:text-foreground">
              {name}
            </Link>
            <ChevronRight className="size-3.5 opacity-60" aria-hidden />
          </Fragment>
        ))}
      </nav>
      <Title>{path.at(-1)!.name}</Title>
      <span className="ml-1.5 shrink-0">
        <Progress topicId={topicId!} />
      </span>
    </>
  )
}

/**
 * On a phone: breadcrumbs for where you are, and one tap to anywhere next to it or below it. The
 * topic you tap becomes the heading, and what is there before and after stays where it is.
 */
export function TopicPicker({ topicId, address }: Props) {
  useSubject("catalogue")
  const path = topicId === null ? [] : trail(store.topics, topicId)
  const topic = path.at(-1)
  const below = childrenOf(store.topics, topicId)
  const above = below.length > 0 ? topicId : (topic?.parentId ?? null)
  const choices = below.length > 0 ? below : childrenOf(store.topics, above)

  return (
    <div className="pb-1 lg:hidden">
      {topic ? (
        <div className="px-5 pb-2.5">
          <nav aria-label="Breadcrumb" className="text-[0.8125rem] text-muted-foreground">
            {[{ id: null, name: "All topics" }, ...path.slice(0, -1)].map(({ id, name }) => (
              <span key={id} data-stays={`crumb/${id}`} className="inline-block">
                <Link
                  to={address({}, id ? `/t/${id}` : "/")}
                  className="-mx-1 rounded px-1 py-1.5 hover:text-foreground hover:underline"
                >
                  <span data-shared={id && `t/${id}`} className="inline-block">
                    {name}
                  </span>
                </Link>
                <span className="mx-1" aria-hidden>
                  ›
                </span>
              </span>
            ))}
          </nav>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h1
              data-shared={`t/${topic.id}`}
              className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em]"
            >
              {topic.name}
            </h1>
            <Progress topicId={topic.id} />
          </div>
        </div>
      ) : (
        <h1 className="sr-only">Questions</h1>
      )}
      <Chips key={above} name={`chips/${above}`} count={choices.length}>
        {choices.map(({ id, name }) => (
          <Link
            key={id}
            // Another tap on the topic you are in leads out of it again.
            to={address({}, id === topicId ? (topic?.parentId ? `/t/${topic.parentId}` : "/") : `/t/${id}`)}
            aria-current={id === topicId ? "page" : undefined}
            className="chip"
          >
            <span data-shared={`t/${id}`}>{name}</span>
          </Link>
        ))}
      </Chips>
    </div>
  )
}

/** Topics next to each other. The one you are in is in the middle, as far as that is possible. */
function Chips({ name, count, children }: { name: string; count: number; children: ReactNode }) {
  const row = useRef<HTMLElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when they come later than the page
  useLayoutEffect(() => {
    const [chips, current] = [row.current!, row.current!.querySelector<HTMLElement>("[aria-current]")]
    if (current) chips.scrollLeft = current.offsetLeft - (chips.clientWidth - current.offsetWidth) / 2
  }, [count])
  return (
    <nav
      ref={row}
      aria-label="Topics"
      data-stays={name}
      className="no-scrollbar min-h-8 overflow-x-auto overscroll-x-contain"
    >
      <div className="chips">{children}</div>
    </nav>
  )
}

function Progress({ topicId }: { topicId: string }) {
  useSubjectLater("answers")
  useSubject("catalogue")
  const inTopic = withDescendants(store.topics, topicId)
  const questions = [...store.questions.values()].filter((question) => inTopic.has(question.topicId))
  const answered = questions.filter((question) => store.isAnswered(question.id)).length
  return (
    <p className="shrink-0 text-[0.8125rem] text-muted-foreground tabular-nums">
      {`${answered} of ${questions.length} answered`}
    </p>
  )
}
