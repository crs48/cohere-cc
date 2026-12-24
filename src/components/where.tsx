import { ChevronRight } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef } from "react"
import { Title } from "@/components/chrome"
import { childrenOf, trail, withDescendants } from "@/lib/arrange"
import { Link } from "@/lib/router"
import { store, useSubject, useSubjectLater } from "@/sync/client"
import type { Topic } from "../../shared/protocol.ts"

/** The address of the same kind of list on another page. */
type Address = (change: Record<string, string>, base: string) => string
interface Props {
  topicId: string | null
  address: Address
}
const plainly: Address = (_, base) => base

/** On a wide screen: where you are, with a way up, and how far you have got. */
export function Where({ topicId, address }: Props) {
  useSubject("catalogue")
  const path = topicId === null ? [] : trail(store.topics, topicId)
  if (path.length === 0) return <Title>Questions</Title>
  return (
    <>
      {path.length > 1 && (
        <nav aria-label="Breadcrumb" data-apart className="crumbs">
          <Crumbs path={path.slice(0, -1)} address={address} inBar />
        </nav>
      )}
      <Title>{path.at(-1)!.name}</Title>
      <span className="ml-1.5 shrink-0">
        <Progress topicId={topicId!} />
      </span>
    </>
  )
}

/** The topic a question belongs to, and what is above that. In the bar at the top, it stands where that topic has its own name. */
export function TopicPath({ topicId, inBar = false }: { topicId: string; inBar?: boolean }) {
  const path = trail(store.topics, topicId)
  const topic = path.at(-1)
  if (!topic) return null
  return (
    <nav aria-label="Breadcrumb" data-apart={inBar || undefined} className="crumbs">
      <Crumbs path={path.slice(0, -1)} inBar={inBar} />
      <Link
        to={`/t/${topic.id}`}
        data-same={inBar ? `title/${topic.name}` : undefined}
        className="lg:truncate lg:font-medium lg:text-foreground"
      >
        <span data-shared={`t/${topic.id}`} className="max-lg:inline-block">
          {topic.name}
        </span>
      </Link>
    </nav>
  )
}

/** What is above something, from the outside in, each with a way to get there. */
function Crumbs({
  path,
  address = plainly,
  stay = false,
  inBar = false,
}: {
  path: (Pick<Topic, "id" | "name"> | { id: null; name: string })[]
  address?: Address
  /** For a page that is one of a few that have them all in the same place. */
  stay?: boolean
  inBar?: boolean
}) {
  return path.map(({ id, name }) => (
    <span
      key={id}
      data-stays={stay ? `crumb/${id}` : undefined}
      data-same={inBar ? `crumb/${name}` : undefined}
      className="crumb"
    >
      <Link to={address({}, id ? `/t/${id}` : "/")}>
        <span data-shared={id ? `t/${id}` : undefined} className="inline-block">
          {name}
        </span>
      </Link>
      <ChevronRight strokeWidth={2} aria-hidden />
    </span>
  ))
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
          <nav aria-label="Breadcrumb" className="crumbs">
            <Crumbs path={[{ id: null, name: "All topics" }, ...path.slice(0, -1)]} address={address} stay />
          </nav>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h1 data-shared={`t/${topic.id}`} className="text-[1.375rem] leading-7 font-semibold tracking-[-0.02em]">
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
            className="chip roomy"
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
      className="no-scrollbar -my-1.75 min-h-11.5 overflow-x-auto overscroll-x-contain py-1.75"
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
