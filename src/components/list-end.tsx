import { type ReactNode, useMemo } from "react"
import { SkeletonRows } from "@/components/question-list"
import { buttonVariants } from "@/components/ui/button"
import { arrange, childrenOf, type Show, type Wanted, withDescendants } from "@/lib/arrange"
import { askPath } from "@/lib/asking"
import { plural } from "@/lib/numbers"
import { Link } from "@/lib/router"
import { store, useConnection, useSubject } from "@/sync/client"
import type { Topic } from "../../shared/protocol.ts"

/** What comes after the last question. There is always something, so that even the last one can come to your thumb. */
export function ListEnd({
  ids,
  search,
  show,
  from,
  everything,
  topicId,
}: {
  ids: string[]
  search: string
  show: Show
  from: Wanted["from"]
  /** The address of the same list with every question in it, answered or not. */
  everything: string
  topicId: string | null
}) {
  const catalogue = useSubject("catalogue")
  const { online, caughtUp } = useConnection()
  const topic = topicId === null ? null : store.topics.get(topicId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the topics live in the store
  const next = useMemo(() => (topicId === null ? undefined : nextTopic(topicId)), [topicId, catalogue])

  if (store.questions.size === 0 && !caughtUp) {
    return online ? (
      <SkeletonRows />
    ) : (
      <End title="Can’t reach Cohere">The questions will appear as soon as you are back online.</End>
    )
  }
  if (search) {
    const hidden = ids.length > 0 || show === "all" ? 0 : countAll(search)
    if (hidden > 0) {
      const title =
        show === "answered" ? "You haven’t answered any questions about" : "You’ve answered everything about"
      return (
        <End title={`${title} “${search}”`}>
          <Link
            to={everything}
            replace
            // This link goes away. Whoever uses the keyboard should go on from the top, not from behind the results.
            onClick={() => document.querySelector("main")?.focus({ preventScroll: true })}
            className={buttonVariants({ size: "lg" })}
          >
            {`See ${plural(hidden, "question")}`}
          </Link>
        </End>
      )
    }
    return (
      <End title={ids.length === 0 ? `Nothing about “${search}” yet` : "Not what you were looking for?"}>
        <Link to={askPath({ text: search })} className={buttonVariants({ size: "lg" })}>
          Ask it yourself
        </Link>
      </End>
    )
  }
  if (show === "answered") {
    return ids.length > 0 ? (
      <div className="h-24" />
    ) : (
      <End title="Nothing here yet">Answer a few questions and they will show up here.</End>
    )
  }
  return (
    <End title={from ? "That’s all of them" : topic ? `That’s all of ${topic.name}` : "That’s every question"}>
      {next ? (
        <Link to={`/t/${next.id}`} className={buttonVariants({ size: "lg" })}>
          {`Next: ${next.name}`}
        </Link>
      ) : (
        <Link to="/topics" className={buttonVariants({ size: "lg" })}>
          Pick a topic
        </Link>
      )}
      <Link to="/you" className={buttonVariants({ size: "lg", variant: "outline" })}>
        See how you compare
      </Link>
    </End>
  )
}

const countAll = (search: string) =>
  arrange(store, { topicId: null, sort: "popular", show: "all", search, seed: 0 }).ids.length

/** The next one along that you have not finished. */
function nextTopic(id: string): Topic | undefined {
  const siblings = childrenOf(store.topics, store.topics.get(id)?.parentId ?? null)
  const here = siblings.findIndex((topic) => topic.id === id)
  return [...siblings.slice(here + 1), ...siblings.slice(0, Math.max(0, here))].find((topic) => {
    const inTopic = withDescendants(store.topics, topic.id)
    return [...store.questions.values()].some(({ id, topicId }) => inTopic.has(topicId) && !store.isAnswered(id))
  })
}

function End({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-moves data-end className="min-h-[55dvh] px-6 py-16 text-center text-muted-foreground">
      <p className="mb-4 text-lg font-semibold text-foreground">{title}</p>
      <div className="flex flex-wrap justify-center gap-2">{children}</div>
    </div>
  )
}
