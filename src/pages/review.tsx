import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Column, Header, PageTitle, Title } from "@/components/chrome"
import { SkeletonRows } from "@/components/question-list"
import { ReviewCard } from "@/components/review-card"
import { Button } from "@/components/ui/button"
import { useMakingRoom } from "@/lib/making-room"
import { plural } from "@/lib/numbers"
import { forgetKey, queue, refresh, reviewKey, trouble } from "@/lib/review"
import { useSignal } from "@/lib/signal"
import { useTitle } from "@/lib/title"
import { store, useConnection, useSubject } from "@/sync/client"

/** Each of them comes with every topic to pick from, so not too many at a time. */
const BATCH = 10

/** For the owners only: what people have asked, to edit, to join with others or to turn down. */
export function Review() {
  const key = useSignal(reviewKey)
  useTitle("Review")
  return (
    <>
      {/* The list has a heading of its own, and a page has only one. */}
      <Header title={key ? <p className="font-medium">Review</p> : <Title>Review</Title>} />
      <Column>
        <div className="lg:max-w-2xl lg:pt-9">{key ? <Queue /> : <KeyForm />}</div>
      </Column>
    </>
  )
}

function KeyForm() {
  const problem = useSignal(trouble)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  // What went wrong here is of no interest to somebody who comes back later.
  useEffect(() => () => trouble.set(null), [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const key = input.current!.value.trim()
    if (busy) return
    if (!key) return input.current!.focus()
    setBusy(true)
    await refresh(key)
    setBusy(false)
    if (reviewKey.get()) toTheTop()
  }

  return (
    <form onSubmit={submit} data-rise className="px-5 pt-1 pb-6" noValidate>
      <PageTitle>Review</PageTitle>
      <p className="mt-1 mb-5 text-sm text-pretty text-muted-foreground">
        This is where the people who run Cohere read new questions before everybody else gets to see them.
      </p>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        Key
      </label>
      <input
        ref={input}
        id={id}
        type="password"
        autoComplete="current-password"
        aria-invalid={problem !== null || undefined}
        aria-describedby={`${id}-problem`}
        className="h-11 w-full rounded-xl bg-raised px-3.5 text-base shadow-(--raised-edge) outline-none focus-visible:ring-2 focus-visible:ring-ring-soft aria-invalid:ring-1 aria-invalid:ring-destructive lg:h-9 lg:rounded-lg lg:text-sm"
      />
      <p id={`${id}-problem`} role="alert" className="mt-1.5 min-h-5 text-[0.8125rem] text-destructive">
        {!busy && problem}
      </p>
      <Button
        type="submit"
        size="lg"
        className="mt-2 h-12 w-full text-base lg:h-8 lg:w-auto lg:px-3 lg:text-[0.8125rem]"
      >
        {busy ? "One moment…" : "Open"}
      </Button>
    </form>
  )
}

/** The form and the list take each other's place. Whoever uses the keyboard goes on from the top. */
const toTheTop = () => document.querySelector("main")?.focus({ preventScroll: true })

function Queue() {
  const catalogue = useSubject("catalogue")
  const { online } = useConnection()
  const known = useSignal(queue)
  const problem = useSignal(trouble)
  const [cards, setCards] = useState(known?.waiting ?? [])
  const [shown, setShown] = useState(BATCH)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLOListElement>(null)
  useMakingRoom(list)

  // New ones join at the end. One that somebody else has just dealt with stays where it is, or the
  // next one would slip under your finger. If you decide about it as well, you hear that it is done.
  const added = (known?.waiting ?? []).filter(({ id }) => !cards.some((card) => card.id === id))
  if (added.length > 0) setCards([...cards, ...added])

  // Whoever asks something, or decides about it, sets off a small change that every page hears of.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again whenever something has changed
  useEffect(() => void refresh(), [catalogue, online])
  // When you arrive, or come back later, the list is the way it is by then.
  useEffect(() => {
    const begin = async () => {
      if (document.hidden) return
      await refresh()
      setCards(queue.get()?.waiting ?? [])
    }
    void begin()
    document.addEventListener("visibilitychange", begin)
    return () => document.removeEventListener("visibilitychange", begin)
  }, [])

  const remove = (id: string) => {
    const at = cards.findIndex((card) => card.id === id)
    const next = cards[at + 1] ?? cards[at - 1]
    flushSync(() => setCards((cards) => cards.filter((card) => card.id !== id)))
    const place = next && document.getElementById(next.id)
    ;(place ?? heading.current)?.focus()
  }

  return (
    <>
      <div data-rise className="px-5 pt-1 pb-5">
        <h1
          ref={heading}
          tabIndex={-1}
          className="mb-1 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] outline-none lg:sr-only"
        >
          Questions to review
        </h1>
        {problem && (
          <p role="alert" className="mb-1 text-sm text-destructive">
            {problem}{" "}
            <button type="button" className="font-medium underline" onClick={() => refresh()}>
              Try again
            </button>
          </p>
        )}
        {known && (
          <p className="text-sm text-pretty text-muted-foreground">
            {known.total > 0
              ? `${plural(known.total, "question")} waiting${known.total > 1 ? ", the oldest first" : ""}. You can change the words, but keep the meaning: whoever asked may have answered already.`
              : store.review
                ? "Nothing is waiting. New questions show up here by themselves."
                : "Nothing is waiting. New questions go live at once, because the server is set up that way."}
          </p>
        )}
      </div>
      {!known && !problem && <SkeletonRows />}
      <ol ref={list}>
        {cards.slice(0, shown).map((question) => (
          <ReviewCard key={question.id} question={question} onDone={() => remove(question.id)} />
        ))}
      </ol>
      <div className="px-5 pt-1 pb-6">
        {cards.length > shown && (
          <Button
            variant="outline"
            size="lg"
            className="mb-4 h-11 w-full lg:h-9"
            onClick={() => setShown(shown + BATCH)}
          >
            Show more
          </Button>
        )}
        <Button
          variant="ghost"
          size="lg"
          className="-ml-2.5 h-auto min-h-9 py-1 text-left whitespace-normal text-muted-foreground lg:text-[0.8125rem]"
          onClick={() => {
            forgetKey()
            toTheTop()
          }}
        >
          Forget the key on this device
        </Button>
      </div>
    </>
  )
}
