import { type ReactNode, useId, useState } from "react"
import { Header, Title } from "@/components/chrome"
import { QuestionRow } from "@/components/question-row"
import { ToReview } from "@/components/to-review"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { childrenOf } from "@/lib/arrange"
import { formatCount, plural } from "@/lib/numbers"
import { Link } from "@/lib/router"
import { autoAdvance } from "@/lib/settings"
import { useSignal } from "@/lib/signal"
import { PATTERN, type Summary, summarize } from "@/lib/summary"
import { useTitle } from "@/lib/title"
import { engine, store, useSubject } from "@/sync/client"

/** How you compare with everybody else. */
export function You() {
  useSubject("catalogue")
  useSubject("answers")
  useSubject("tallies")
  useTitle("You")
  const summary = summarize(store)
  const { all } = summary
  // Chosen once. A question must not disappear from under your finger when you change your mind.
  const [apart, setApart] = useState<string[]>([])
  if (apart.length === 0 && summary.apart.length > 0) setApart(summary.apart.slice(0, 5).map(({ id }) => id))

  return (
    <>
      <Header title={<Title>You</Title>} />
      <ToReview />
      <div className="px-4 pt-1 lg:px-5">
        <h1 className="text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] lg:hidden">You</h1>
        {all.answered === 0 ? (
          <div className="py-8">
            <p className="mb-5 text-pretty text-muted-foreground">
              Answer a few questions and this page will show where you stand with everybody else, and where you stand
              apart.
            </p>
            <Link to="/" className={buttonVariants({ size: "lg" })}>
              Start answering
            </Link>
          </div>
        ) : (
          <Standing summary={summary} />
        )}
      </div>
      {all.answered > 0 && <ByArea summary={summary} />}
      {apart.length > 0 && (
        <Section title="Where you stand apart">
          <ol className="question-list">
            {apart.map((id) => (
              <QuestionRow key={id} id={id} />
            ))}
          </ol>
        </Section>
      )}
      <Section title="Settings">
        <AdvanceSetting />
      </Section>
      <Section title="Your answers">
        <div className="px-4 pt-3 pb-10 text-sm text-pretty text-muted-foreground lg:px-5">
          <p>
            Cohere doesn’t know who you are. Your answers are tied to a random key that lives in this browser. Other
            people only ever see totals.
          </p>
          {store.votes.size > 0 && <DeleteAnswers />}
        </div>
      </Section>
    </>
  )
}

function Standing({ summary: { all } }: { summary: Summary }) {
  return (
    <div className="pt-4 pb-6">
      {all.compared >= PATTERN ? (
        <>
          <p className="text-6xl font-bold tracking-tighter tabular-nums">
            {`${Math.round((all.withMajority / all.compared) * 100)}%`}
          </p>
          <p className="mt-1 text-pretty text-muted-foreground">
            {`of the time, you take the same side as most people. That’s ${formatCount(all.withMajority)} of the ${plural(all.compared, "question")} where you took a side and enough others did too.`}
          </p>
        </>
      ) : (
        <p className="text-pretty text-muted-foreground">
          {`You have answered ${plural(all.answered, "question")}. Once a few more people have answered the same ones, you will see how you compare.`}
        </p>
      )}
      <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full bg-foreground"
          style={{ width: `${(all.answered / Math.max(1, all.questions)) * 100}%` }}
        />
      </div>
      <p className="mt-2 text-[0.8125rem] text-muted-foreground">
        {`${formatCount(all.answered)} answered, ${formatCount(all.questions - all.answered)} to go`}
      </p>
    </div>
  )
}

function ByArea({ summary: { byTopic } }: { summary: Summary }) {
  const areas = childrenOf(store.topics, null).flatMap((area) => {
    const sum = byTopic.get(area.id)
    return sum && sum.compared >= PATTERN ? [{ ...area, share: sum.withMajority / sum.compared }] : []
  })
  if (areas.length < 2) return null
  areas.sort((a, b) => b.share - a.share)
  return (
    <Section title="On the same side as most people">
      <ul className="py-2">
        {areas.map(({ id, name, share }) => (
          <li key={id}>
            <Link
              to={`/t/${id}?show=answered`}
              className="flex h-10 items-center gap-3 px-4 text-sm hover:bg-muted lg:px-5"
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="h-2 w-28 overflow-hidden rounded-full bg-muted sm:w-48" aria-hidden>
                <span className="block h-full rounded-full bg-foreground" style={{ width: `${share * 100}%` }} />
              </span>
              <span className="w-10 text-right font-medium tabular-nums">{`${Math.round(share * 100)}%`}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function AdvanceSetting() {
  const on = useSignal(autoAdvance)
  const id = useId()
  return (
    <div className="flex items-center gap-4 px-4 py-3.5 lg:px-5">
      <label htmlFor={id} className="flex-1">
        <span className="block text-[0.9375rem] font-medium">Move on after each answer</span>
        <span className="block text-sm text-muted-foreground">
          The next question comes to your thumb, so you can keep tapping.
        </span>
      </label>
      <Switch id={id} checked={on} onCheckedChange={(checked) => autoAdvance.set(checked)} />
    </div>
  )
}

function DeleteAnswers() {
  const [state, setState] = useState<"asking" | "busy" | "failed">("asking")
  const forget = async () => {
    setState("busy")
    try {
      await engine.forget()
      // Going back would show this page as it was, with all the answers still on it.
      addEventListener("pageshow", () => location.reload())
      location.assign("/")
    } catch {
      setState("failed")
    }
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button variant="destructive" size="lg" className="mt-4" />}>
        Delete all my answers
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete all your answers?</AlertDialogTitle>
          <AlertDialogDescription>
            They disappear from this browser and from everybody’s totals. This can’t be undone. Questions you asked
            stay.
          </AlertDialogDescription>
          {state === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              That didn’t work. Check your connection and try again.
            </p>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep them</AlertDialogCancel>
          <Button variant="destructive" disabled={state === "busy"} onClick={forget}>
            {state === "busy" ? "Deleting…" : "Delete"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="border-y bg-muted/60 px-4 py-2 text-sm font-semibold lg:px-5">{title}</h2>
      {children}
    </section>
  )
}
