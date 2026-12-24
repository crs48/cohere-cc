import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react"
import { Header } from "@/components/chrome"
import { ListEnd } from "@/components/list-end"
import { Nowhere } from "@/components/nowhere"
import { QuestionList } from "@/components/question-list"
import { SearchField } from "@/components/search-field"
import { SHOW_NAMES, SORT_NAMES, Toolbar } from "@/components/toolbar"
import { TopicPicker, Where } from "@/components/where"
import { useStart } from "@/lib/answering"
import { FROMS, SHOWS, SORTS } from "@/lib/arrange"
import { useArrangement } from "@/lib/arrangement"
import { askPath } from "@/lib/asking"
import { plural } from "@/lib/numbers"
import { type Look, usePresence } from "@/lib/presence"
import { describe, Link, usePlace } from "@/lib/router"
import { useSearch } from "@/lib/searching"
import { useTitle } from "@/lib/title"
import { store, useConnection } from "@/sync/client"

/** The heart of it: a list of questions, sorted and filtered, to go through as fast as you like. */
export function Questions({ topicId }: { topicId: string | null }) {
  const { key, path, query } = usePlace()
  const search = useSearch(key, query.get("q") ?? "")
  const { term } = search

  const sort = SORTS.find((each) => each === query.get("sort")) ?? "popular"
  const chosen = SHOWS.find((each) => each === query.get("show"))
  // Somebody who searches is looking for a question, whether or not they have answered it.
  const show = chosen ?? (term ? "all" : "unanswered")
  const from = FROMS.find((each) => each === query.get("from"))
  const address = (change: Record<string, string>, base = path) => {
    const next = new URLSearchParams({ from: from ?? "", sort, show: chosen ?? "", q: search.text.trim(), ...change })
    // What you get anyway goes without saying.
    if (next.get("sort") === "popular") next.delete("sort")
    if (next.get("show") === "unanswered" && !search.open) next.delete("show")
    for (const [name, value] of [...next]) if (!value) next.delete(name)
    const added = next.toString()
    return added ? `${base}?${added}` : base
  }

  // A search looks everywhere, wherever you start it.
  const within = term ? null : topicId
  const wanted = { topicId: within, from: term ? undefined : from, sort, show, search: term }
  const { ids, close, shown, showMore, fresh, refresh } = useArrangement(key, wanted)
  // Whoever searches gets the best hit first, and is back where they were afterwards.
  useStart(term ? `${key} ${term}` : key, ids, { atFirst: term !== "" })
  const topic = topicId === null ? null : store.topics.get(topicId)
  const { caughtUp } = useConnection()
  const isMissing = topicId !== null && !topic && caughtUp
  useTitle(topic?.name)

  // Keep the address right for sharing, reloading and coming back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the search changes by itself
  useEffect(() => describe(key, address({})), [search.text, search.open])

  if (isMissing) return <Nowhere title="This topic isn’t here" />
  return (
    <>
      <Header title={<Where topicId={topic?.id ?? null} address={address} />} stays={term !== ""}>
        <SearchField search={search} />
      </Header>
      <div data-moves data-rise>
        <Fold open={!term}>
          {isNewcomer() && topicId === null && (
            <p className="px-list pt-0.5 pb-4 text-xl leading-7 font-semibold tracking-[-0.018em] text-balance low:hidden lg:pt-6 lg:pb-5">
              <span className="max-lg:block">Agree, disagree or pass, </span>
              <span className="text-muted-foreground">and see where everyone stands.</span>
            </p>
          )}
          <TopicPicker topicId={topicId} address={address} />
          {from && (
            <p className="px-list pb-2.5 text-sm text-muted-foreground lg:pt-4 lg:pb-1">
              {from === "visitors" ? "Asked by visitors" : "Questions we began with"}
              {" · "}
              <Link to={address({ from: "" })} className="font-medium text-foreground underline">
                Show the others, too
              </Link>
            </p>
          )}
        </Fold>
        <div data-list className="-mb-px h-px" />
      </div>
      <Toolbar
        sort={sort}
        show={show}
        address={address}
        fresh={fresh.length}
        onFresh={() => refresh(address({}))}
        searching={term !== ""}
      />

      {/* For whoever goes from heading to heading: what this list has in it. */}
      <h2 className="sr-only">{term ? "What was found" : `${SORT_NAMES[sort]}, ${SHOW_NAMES[show].toLowerCase()}`}</h2>
      <p role="status" className="sr-only">
        {term && `${plural(ids.length, "question")} found${close ? ", but none has all of these words" : ""}`}
      </p>
      {close && (
        <p data-moves className="px-list py-2.5 text-[0.8125rem] text-muted-foreground">
          No question has all of these words.{" "}
          <Link to={askPath({ text: term })} className="font-medium text-foreground underline">
            Ask it yourself
          </Link>
        </p>
      )}
      <QuestionList ids={ids} shown={shown} onMore={showMore} within={within} search={term} />
      {shown >= ids.length && (
        <ListEnd ids={ids} search={term} show={show} from={from} everything={address({ show: "" })} topicId={topicId} />
      )}
    </>
  )
}

/** Decided once, or the list would not be where you left it when you come back with your first answers. */
let newcomer: boolean | undefined
function isNewcomer(): boolean {
  newcomer ??= store.votes.size === 0
  return newcomer
}

/** What is above the list as long as you do not search. It stays where it is, and the list covers and uncovers it. */
function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const block = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: before it comes and before it goes
  useLayoutEffect(() => {
    if (block.current) height.current = block.current.offsetHeight
  }, [open])
  const FOLDED: Look = {
    opacity: (out) => 1 - out,
    clipPath: (out) => `inset(0px 0px ${out * height.current}px 0px)`,
  }
  if (!usePresence(open, block, FOLDED, { coming: "glide", belongs: true })) return null
  return (
    <div ref={block} inert={!open} className={open ? undefined : "absolute inset-x-0"}>
      {children}
    </div>
  )
}
