import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react"
import { Keys } from "@/components/kbd"
import { Ring } from "@/components/progress"
import { SkeletonRows } from "@/components/question-list"
import { buttonVariants } from "@/components/ui/button"
import { arrange, childrenOf, type Show, type Wanted, withDescendants } from "@/lib/arrange"
import { askPath } from "@/lib/asking"
import { isCalm, play } from "@/lib/motion"
import { plural } from "@/lib/numbers"
import { Link } from "@/lib/router"
import { cn } from "@/lib/utils"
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
  useSubject("answers")
  const { online, caughtUp } = useConnection()
  const topic = topicId === null ? null : store.topics.get(topicId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the topics live in the store
  const next = useMemo(() => (topicId === null ? undefined : nextTopic(topicId)), [topicId, catalogue])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the questions live in the store
  const all = useMemo(
    () => arrange(store, { topicId, from, sort: "popular", show: "all", search: "", seed: 0 }).ids,
    [topicId, from, catalogue],
  )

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
      return (
        <End title={`${NOTHING_ABOUT[show]} “${search}”`}>
          <Link
            to={everything}
            replace
            // This link goes away. Whoever uses the keyboard should go on from the top, not from behind the results.
            onClick={() => document.querySelector("main")?.focus({ preventScroll: true })}
            className={buttonVariants({ size: "main" })}
          >
            {`See ${plural(hidden, "question")}`}
          </Link>
        </End>
      )
    }
    return (
      <End title={ids.length === 0 ? `Nothing about “${search}” yet` : "Not what you were looking for?"}>
        <Link to={askPath({ text: search })} className={buttonVariants({ size: "main" })}>
          Ask it yourself
        </Link>
      </End>
    )
  }
  if (show === "answered" || show === "revisit") {
    if (ids.length > 0) return <div className="h-24" />
    return show === "answered" ? (
      <End title="Nothing here yet">Answer a few questions and they will show up here.</End>
    ) : (
      <End title="Nothing to revisit">
        Once you have answered a question, the bookmark next to it keeps it here for another look. Only you can see
        that.
      </End>
    )
  }
  const answered = all.filter((id) => store.isAnswered(id)).length
  const isDone = answered === all.length
  const them = from ? "all of them" : topic ? topic.name : "every question"
  const [to, name] = next ? [`/t/${next.id}`, `Next: ${next.name}`] : ["/topics", "Pick a topic"]
  return (
    <End
      part={all.length > 0 ? answered / all.length : 0}
      title={isDone ? `You’ve ${topic ? "finished" : "answered"} ${them}` : `That’s ${topic ? "all of " : ""}${them}`}
    >
      <Link to={to} data-goes-on className={cn(buttonVariants({ size: "main" }), "group/on")}>
        <span>{name}</span>
        {/* Whoever answers the last question by keys is here already, and one more goes on. */}
        <span className="hidden lg:group-focus-visible/on:contents" aria-hidden>
          <Keys of={["Enter"]} className="on-primary" />
        </span>
      </Link>
      <Link to="/you" className={buttonVariants({ size: "main", variant: "outline" })}>
        See how you compare
      </Link>
    </End>
  )
}

/** What to say if a search finds something, but nothing of what somebody wants to see. */
const NOTHING_ABOUT: Record<Show, string> = {
  unanswered: "You’ve answered everything about",
  all: "",
  answered: "You haven’t answered any questions about",
  revisit: "You haven’t saved any questions about",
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

/** `part` is how far you have got with all of it. */
function End({ title, part, children }: { title: string; part?: number; children: ReactNode }) {
  return (
    <div data-moves id="end" className="min-h-[55dvh] px-5 py-16 text-center text-muted-foreground">
      {part !== undefined && <Finish part={part} />}
      <p className="mb-4 text-lg font-semibold text-balance text-foreground">{title}</p>
      {typeof children === "string" ? (
        <p className="mx-auto max-w-sm text-base text-balance">{children}</p>
      ) : (
        // On a phone they are below each other, and as wide as the answers, so that every thumb finds them.
        <div className="mx-auto grid max-w-sm gap-2 lg:flex lg:max-w-none lg:justify-center">{children}</div>
      )}
    </div>
  )
}

/** The ring closes with your last answer, and says that you are done. */
function Finish({ part }: { part: number }) {
  const ring = useRef<HTMLSpanElement>(null)
  const isDone = part >= 1
  const was = useRef(isDone)
  useLayoutEffect(() => {
    if (isDone && !was.current && !isCalm())
      play(ring.current!, { transform: (left) => `scale(${1 + left * 0.18})` }, "pop", { delay: 0.3 })
    was.current = isDone
  }, [isDone])
  return (
    <span ref={ring} className="mx-auto mb-3.5 block size-8 text-foreground *:*:[stroke-width:1.1]">
      <Ring part={part} className="size-full" />
    </span>
  )
}
