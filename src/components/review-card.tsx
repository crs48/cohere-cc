import { type FormEvent, type ReactNode, useDeferredValue, useId, useMemo, useState } from "react"
import { leafTopic, TopicSelect } from "@/components/topic-select"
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
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { similar, simplify } from "@/lib/arrange"
import { explain } from "@/lib/asking"
import { type Notice, notify } from "@/lib/notice"
import { settle } from "@/lib/review"
import { navigate } from "@/lib/router"
import { engine, store, useSubject } from "@/sync/client"
import { bodyLength, checkBody, MAX_BODY, tidyBody } from "../../shared/ask.ts"
import type { Question } from "../../shared/protocol.ts"
import type { Settled, Verdict } from "../../shared/review.ts"

/** What you have changed but not sent yet survives a look at another page. */
const drafts = new Map<string, { text: string; topicId: string }>()

/** One question that somebody has asked, and what can become of it. */
export function ReviewCard({ question, onDone }: { question: Question; onDone: () => void }) {
  const catalogue = useSubject("catalogue")
  const [{ text, topicId }, setDraft] = useState(() => drafts.get(question.id) ?? { ...question, text: question.body })
  const change = (part: Partial<{ text: string; topicId: string }>) => {
    const draft = { text, topicId, ...part }
    drafts.set(question.id, draft)
    setDraft(draft)
    setProblem(null)
  }
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const id = useId()

  const body = tidyBody(text)
  const left = MAX_BODY - bodyLength(body)
  const typed = useDeferredValue(body)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the questions live in the store
  const close = useMemo(() => similar(store.questions.values(), typed), [typed, catalogue])
  const isTaken = close.some((other) => simplify(other.body) === simplify(body))

  const send = async (verdict: Verdict) => {
    if (busy) return
    setProblem(null)
    setBusy(true)
    try {
      const settled = await settle(question.id, verdict)
      // By now the server knows something that this page has yet to hear: that the question is live,
      // or which one is in its way. And after a double tap, the next one must not be under your finger yet.
      await Promise.all([engine.flush(), new Promise((done) => setTimeout(done, 400))])
      if ("done" in settled) {
        drafts.delete(question.id)
        const { text, action } = outcome(settled, question.id, verdict)
        notify(text, action)
        return onDone()
      }
      setProblem(describe(settled.problem))
    } catch (error) {
      setProblem((error as Error).message)
    }
    setBusy(false)
  }
  const publish = (event: FormEvent) => {
    event.preventDefault()
    const wrong = checkBody(body) ?? (isTaken ? "duplicate" : null)
    if (wrong) setProblem(describe(wrong))
    else if (!leafTopic(topicId)) setProblem("Pick a topic for it.")
    else void send({ action: "publish", body, topicId })
  }

  return (
    <li className="border-t">
      <form
        id={question.id}
        tabIndex={-1}
        aria-label={question.body}
        aria-busy={busy}
        onSubmit={publish}
        className="px-4 pt-4 pb-5 transition-opacity outline-none focus-visible:bg-muted/50 aria-busy:pointer-events-none aria-busy:opacity-50 lg:px-5"
        noValidate
      >
        <Textarea
          aria-label="Question"
          rows={3}
          value={text}
          onChange={(event) => change({ text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            // It is one line. And nobody should publish something by hitting one key too many.
            event.preventDefault()
            if (event.metaKey || event.ctrlKey) publish(event)
          }}
          aria-describedby={`${id}-problem`}
          aria-invalid={left < 0 || undefined}
          className="min-h-11 text-[1.0625rem] leading-snug font-medium md:text-[1.0625rem]"
        />
        <div className="mt-1.5 mb-2 flex min-h-5 justify-between gap-4 text-[0.8125rem]">
          <p id={`${id}-problem`} role="alert" className="text-destructive">
            {problem}
          </p>
          <p className={left < 0 ? "shrink-0 text-destructive" : "shrink-0 text-muted-foreground"}>
            <span className="tabular-nums">{left}</span> <span className="sr-only">characters </span>left
          </p>
        </div>
        <TopicSelect
          aria-label="Topic"
          value={leafTopic(topicId)}
          onChange={(event) => change({ topicId: event.target.value })}
        />
        {close.length > 0 && (
          <div className="mt-4">
            <h2 className="mb-1 text-sm font-semibold">Similar questions</h2>
            <ul className="divide-y">
              {close.map((other) => (
                <li key={other.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
                  <p className="min-w-[min(10rem,100%)] flex-1 text-[0.9375rem] leading-snug text-pretty">
                    {other.body}
                  </p>
                  <Confirm
                    label="Same as this"
                    title="Join the two?"
                    action="Join them"
                    onConfirm={() => send({ action: "merge", into: other.id })}
                  >
                    {`Whoever asked “${question.body}” gets to see “${other.body}” instead, and their answer moves there. This can’t be undone.`}
                  </Confirm>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2">
          <Button type="submit" size="lg" className="h-11 text-[0.9375rem]">
            Publish
          </Button>
          <Confirm
            label="Decline"
            title="Decline this question?"
            action="Decline it"
            className="h-11 text-[0.9375rem]"
            onConfirm={() => send({ action: "decline" })}
          >
            {`Whoever asked “${question.body}” hears that it wasn’t approved, and nobody can ask it again in the same words. This can’t be undone.`}
          </Confirm>
        </div>
      </form>
    </li>
  )
}

function Confirm({
  label,
  title,
  action,
  className,
  onConfirm,
  children,
}: {
  label: string
  title: string
  action: string
  className?: string
  onConfirm: () => void
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="lg" className={className} />}>
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{children}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            onClick={() => {
              setOpen(false)
              onConfirm()
            }}
          >
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function describe(problem: Extract<Settled, { problem: unknown }>["problem"]): string {
  if (problem === "duplicate")
    return "There is one with exactly these words already. Join the two, or change the words."
  if (problem === "into") return "The other question isn’t there any more."
  return explain(problem)
}

/** What has become of it, which may have been somebody else's decision. */
function outcome({ done, already }: Extract<Settled, { done: unknown }>, id: string, verdict: Verdict): Notice {
  const see = (id: string) => ({ label: "See it", run: () => void navigate(`/q/${id}`) })
  if (done === "gone") return { text: "That question isn’t there any more." }
  if (done === "live") return { text: already ? "That one is live already." : "It’s live.", action: see(id) }
  if (done === "declined") return { text: already ? "That one has been declined already." : "Declined." }
  if (already || verdict.action !== "merge") return { text: "That one has been joined with another already." }
  return { text: "Joined.", action: see(verdict.into) }
}
