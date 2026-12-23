import { ChevronDown, Search, X } from "lucide-react"
import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Header } from "@/components/chrome"
import { QuestionList, SkeletonRows } from "@/components/question-list"
import { Button, buttonVariants } from "@/components/ui/button"
import {
  arrange,
  childrenOf,
  SHOWS,
  type Show,
  SORTS,
  type Sort,
  trail,
  type Wanted,
  withDescendants,
} from "@/lib/arrange"
import { askPath } from "@/lib/asking"
import { useListKeys } from "@/lib/keys"
import { plural } from "@/lib/numbers"
import { describe, Link, navigate, usePlace } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { store, useConnection, useSubject } from "@/sync/client"
import type { Topic } from "../../shared/protocol.ts"

const SORT_NAMES: Record<Sort, string> = { popular: "Popular", trending: "Trending", new: "New", shuffle: "Shuffle" }
const SHOW_NAMES = { unanswered: "Unanswered", all: "All", answered: "Answered" }

/** The heart of it: a list of questions, sorted and filtered, to go through as fast as you like. */
export function Questions({ topicId }: { topicId: string | null }) {
  const { key, path, query } = usePlace()
  const [search, setSearch] = useState(query.get("q") ?? "")
  const [searching, setSearching] = useState(search !== "")
  const searchButton = useRef<HTMLButtonElement>(null)
  const term = useDeferredValue(search.trim())

  const sort = SORTS.find((each) => each === query.get("sort")) ?? "popular"
  // Somebody who searches is looking for a question, whether or not they have answered it.
  const usual = term ? "all" : "unanswered"
  const show = SHOWS.find((each) => each === query.get("show")) ?? usual
  const address = (change: Record<string, string>, base = path) => {
    const next = new URLSearchParams()
    for (const [name, value] of Object.entries({ sort, show, q: term, ...change })) {
      if (value && value !== "popular" && !(name === "show" && value === usual)) next.set(name, value)
    }
    const added = next.toString()
    return added ? `${base}?${added}` : base
  }

  const [newcomer] = useState(() => store.votes.size === 0)
  // A search looks everywhere, wherever you start it.
  const within = term ? null : topicId
  const { ids, shown, showMore, fresh, refresh } = useArrangement(key, { topicId: within, sort, show, search: term })
  const topic = topicId === null ? null : store.topics.get(topicId)
  useTitle(topic?.name)
  useListKeys(() => setSearching(true))

  // Keep the address right for sharing and reloading, without a word per keystroke in the history.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the search term changes by itself
  useEffect(() => {
    const timer = setTimeout(() => describe(key, address({})), 400)
    return () => clearTimeout(timer)
  }, [term])

  return (
    <>
      <Header>
        {searching ? (
          <SearchField
            value={search}
            onChange={setSearch}
            onClose={() => {
              flushSync(() => {
                setSearch("")
                setSearching(false)
              })
              searchButton.current?.focus()
            }}
          />
        ) : (
          <Button
            ref={searchButton}
            variant="ghost"
            size="icon-lg"
            aria-label="Search"
            className="size-11"
            onClick={() => setSearching(true)}
          >
            <Search className="size-5.5" />
          </Button>
        )}
      </Header>
      {newcomer && !term && topicId === null && (
        <p className="px-4 pb-4 text-[1.3125rem] leading-snug font-semibold tracking-tight text-balance lg:px-5">
          Agree, disagree or pass, <span className="text-muted-foreground">and see where everyone stands.</span>
        </p>
      )}
      {!term && <TopicPicker topicId={topicId} address={address} />}

      <div data-list />
      <div
        data-toolbar
        className="sticky top-0 z-10 flex h-12 items-stretch justify-between gap-1 border-b bg-background pr-2 pl-4 text-sm font-medium text-muted-foreground min-[24.375rem]:text-[0.9375rem] lg:pl-5"
      >
        <nav
          aria-label="Sort"
          className="no-scrollbar flex max-w-64 min-w-0 flex-1 justify-between gap-2 overflow-x-auto"
        >
          {SORTS.map((each) => (
            <Link
              key={each}
              to={address({ sort: each })}
              replace
              aria-current={each === sort ? "true" : undefined}
              className="flex items-center border-y-2 border-transparent outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline aria-[current]:border-b-foreground aria-[current]:text-foreground"
            >
              {SORT_NAMES[each]}
            </Link>
          ))}
        </nav>
        <label className="relative flex shrink-0 items-center font-normal hover:text-foreground">
          <span className="sr-only">Show</span>
          <select
            value={show}
            onChange={(event) => navigate(address({ show: event.target.value }), { replace: true })}
            className="h-full appearance-none rounded-md bg-transparent pr-6 pl-2 text-right outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {SHOWS.map((each) => (
              <option key={each} value={each}>
                {SHOW_NAMES[each]}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-1.5 size-4" aria-hidden />
        </label>
      </div>

      {fresh.length > 0 && (
        <div className="pointer-events-none sticky top-14 z-10 -mb-10 flex h-10 justify-center">
          <Button size="sm" className="pointer-events-auto h-8 rounded-full px-4 shadow-md" onClick={refresh}>
            {plural(fresh.length, "new question")}
          </Button>
        </div>
      )}
      <h2 className="sr-only">Questions</h2>
      <p role="status" className="sr-only">
        {term && `${plural(ids.length, "question")} found`}
      </p>
      <QuestionList ids={ids} shown={shown} onMore={showMore} within={within} />
      {shown >= ids.length && <ListEnd ids={ids} search={term} show={show} topicId={topicId} />}
    </>
  )
}

interface Arrangement {
  signature: string
  revision: number
  ids: string[]
  shown: number
}
const FIRST_BATCH = 12
const arrangements = new Map<string, Arrangement>()

/**
 * The list stays exactly as it is while you answer, however the numbers move. It is put
 * together when you arrive or ask for something else, and remembered for when you come back.
 */
function useArrangement(key: string, wanted: Omit<Wanted, "seed">) {
  const revision = useSubject("catalogue")
  const [, redraw] = useState(0)
  const signature = JSON.stringify(wanted)

  let current = arrangements.get(key)
  const outdated = current?.signature !== signature || (current.ids.length === 0 && current.revision !== revision)
  if (!current || outdated) {
    const ids = arrange(store, { ...wanted, seed: Math.random() })
    current = { signature, revision, ids, shown: FIRST_BATCH }
    arrangements.set(key, current)
  }
  const arrangement = current

  let fresh: string[] = []
  if (arrangement.revision !== revision && wanted.show !== "answered") {
    const known = new Set(arrangement.ids)
    fresh = arrange(store, { ...wanted, sort: "new", show: "unanswered", seed: 0 }).filter((id) => !known.has(id))
  }
  return {
    ids: arrangement.ids,
    shown: arrangement.shown,
    showMore(shown: number) {
      arrangement.shown = shown
      redraw((n) => n + 1)
    },
    fresh,
    /** Start again from the top, with the new ones first. By popularity they would come last. */
    refresh() {
      const ids = [...new Set([...fresh, ...arrange(store, { ...wanted, seed: Math.random() })])]
      arrangements.set(navigate(location.pathname + location.search), { signature, revision, ids, shown: FIRST_BATCH })
    },
  }
}

function SearchField({
  value,
  onChange,
  onClose,
}: {
  value: string
  onChange: (value: string) => void
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  // Not when you come back to a search from before: the keyboard would cover what it found.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (value === "") input.current?.focus()
  }, [])
  return (
    <search className="flex flex-1 items-center gap-2 max-lg:absolute max-lg:inset-x-0 max-lg:top-0 max-lg:z-20 max-lg:h-14 max-lg:bg-background max-lg:px-4">
      <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <input
        ref={input}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        placeholder="Search questions and topics"
        aria-label="Search questions and topics"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose()
          if (event.key === "Enter") event.currentTarget.blur()
        }}
        className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      <Button variant="ghost" size="icon-lg" aria-label="Close search" className="-mr-2 size-11" onClick={onClose}>
        <X className="size-5.5" />
      </Button>
    </search>
  )
}

/** Breadcrumbs for where you are, and one tap to anywhere next to it or below it. */
function TopicPicker({
  topicId,
  address,
}: {
  topicId: string | null
  address: (change: Record<string, string>, base: string) => string
}) {
  useSubject("catalogue")
  const path = topicId === null ? [] : trail(store.topics, topicId)
  const topic = path.at(-1)
  const below = childrenOf(store.topics, topicId)
  const choices = below.length > 0 ? below : childrenOf(store.topics, topic?.parentId ?? null)

  return (
    <div className="pb-2.5">
      {topic ? (
        <div className="px-4 pb-2.5 lg:px-5">
          <nav aria-label="Breadcrumb" className="text-[0.8125rem] text-muted-foreground">
            {[{ id: null, name: "All topics" }, ...path.slice(0, -1)].map(({ id, name }) => (
              <span key={id}>
                <Link
                  to={address({}, id ? `/t/${id}` : "/")}
                  className="-mx-1 rounded px-1 py-1.5 hover:text-foreground hover:underline"
                >
                  {name}
                </Link>
                <span aria-hidden> › </span>
              </span>
            ))}
          </nav>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h1 className="text-2xl font-bold tracking-tight">{topic.name}</h1>
            <Progress topicId={topic.id} />
          </div>
        </div>
      ) : (
        <h1 className="sr-only">Questions</h1>
      )}
      <Chips key={topic?.parentId ?? topicId}>
        {choices.map(({ id, name }) => (
          <Link
            key={id}
            to={address({}, id === topicId ? (topic?.parentId ? `/t/${topic.parentId}` : "/") : `/t/${id}`)}
            aria-current={id === topicId ? "page" : undefined}
            className="flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current]:border-foreground aria-[current]:bg-foreground aria-[current]:text-background"
          >
            {name}
          </Link>
        ))}
      </Chips>
    </div>
  )
}

function Chips({ children }: { children: ReactNode }) {
  const row = useRef<HTMLElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chips change
  useEffect(() => {
    const [chips, current] = [row.current, row.current?.querySelector<HTMLElement>("[aria-current]")]
    if (chips && current) chips.scrollLeft = current.offsetLeft - (chips.clientWidth - current.clientWidth) / 2
  }, [children])
  return (
    <nav
      ref={row}
      aria-label="Topics"
      className="no-scrollbar relative flex min-h-9 gap-2 overflow-x-auto overscroll-x-contain px-4 lg:flex-wrap lg:px-5"
    >
      {children}
    </nav>
  )
}

function Progress({ topicId }: { topicId: string }) {
  useSubject("answers")
  useSubject("catalogue")
  const inTopic = withDescendants(store.topics, topicId)
  const questions = [...store.questions.values()].filter((question) => inTopic.has(question.topicId))
  const answered = questions.filter((question) => store.votes.has(question.id)).length
  return (
    <p className="shrink-0 text-[0.8125rem] text-muted-foreground tabular-nums">
      {`${answered} of ${questions.length} answered`}
    </p>
  )
}

/** What comes after the last question. There is always something, so that even the last one can come to your thumb. */
function ListEnd({
  ids,
  search,
  show,
  topicId,
}: {
  ids: string[]
  search: string
  show: Show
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
  if (topicId !== null && !topic && caughtUp) {
    return (
      <End title="This topic isn’t here">
        <Link to="/" className={buttonVariants({ size: "lg" })}>
          See all questions
        </Link>
      </End>
    )
  }
  if (search) {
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
    <End title={topic ? `That’s all of ${topic.name}` : "That’s every question"}>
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

/** The next one along that you have not finished. */
function nextTopic(id: string): Topic | undefined {
  const siblings = childrenOf(store.topics, store.topics.get(id)?.parentId ?? null)
  const here = siblings.findIndex((topic) => topic.id === id)
  return [...siblings.slice(here + 1), ...siblings.slice(0, Math.max(0, here))].find((topic) => {
    const inTopic = withDescendants(store.topics, topic.id)
    return [...store.questions.values()].some(({ id, topicId }) => inTopic.has(topicId) && !store.votes.has(id))
  })
}

function End({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-[55dvh] px-6 py-16 text-center text-muted-foreground">
      <p className="mb-4 text-lg font-semibold text-foreground">{title}</p>
      <div className="flex flex-wrap justify-center gap-2">{children}</div>
    </div>
  )
}
