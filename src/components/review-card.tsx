import { type FormEvent, type KeyboardEvent, useDeferredValue, useMemo, useRef, useState } from "react"
import { AskedBy } from "@/components/asked-by"
import { Composer } from "@/components/composer"
import { Confirm } from "@/components/confirm"
import { leafTopic } from "@/components/topic-select"
import { Button } from "@/components/ui/button"
import { similar, simplify } from "@/lib/arrange"
import { explain } from "@/lib/asking"
import { useMakingRoom } from "@/lib/making-room"
import { type Notice, notify } from "@/lib/notice"
import { settle } from "@/lib/review"
import { navigate } from "@/lib/router"
import { engine, store, useSubject } from "@/sync/client"
import { checkBody, tidyBody } from "../../shared/ask.ts"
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
  const list = useRef<HTMLUListElement>(null)
  useMakingRoom(list)

  const body = tidyBody(text)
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
  const publish = (event: FormEvent | KeyboardEvent) => {
    event.preventDefault()
    const wrong = checkBody(body) ?? (isTaken ? "duplicate" : null)
    if (wrong) setProblem(describe(wrong))
    else if (!leafTopic(topicId)) setProblem("Pick a topic for it.")
    else void send({ action: "publish", body, topicId })
  }

  return (
    <li data-key={question.id}>
      <form
        id={question.id}
        tabIndex={-1}
        aria-label={question.body}
        aria-busy={busy}
        onSubmit={publish}
        className="review-card"
        noValidate
      >
        {question.by && <AskedBy person={question.by} className="px-4 pt-3 -mb-1" />}
        <Composer
          label="Question"
          text={text}
          onText={(text) => change({ text })}
          topicId={leafTopic(topicId)}
          onTopic={(topicId) => change({ topicId })}
          onEnter={(event) => {
            // Nobody should publish something by hitting one key too many.
            event.preventDefault()
            if (event.metaKey || event.ctrlKey) publish(event)
          }}
          problem={problem}
        />
        {close.length > 0 && (
          <div className="border-t px-4 pt-3 pb-1">
            <h2 className="text-[0.8125rem] font-medium text-muted-foreground">Similar questions</h2>
            <ul ref={list}>
              {close.map((other) => (
                <li
                  key={other.id}
                  data-key={other.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b py-2.5 last:border-b-0"
                >
                  <p className="min-w-[min(10rem,100%)] flex-1 text-[0.9375rem] leading-snug text-pretty lg:text-sm">
                    {other.body}
                  </p>
                  <Confirm
                    trigger={
                      <Button variant="outline" size="lg" className="lg:h-7 lg:text-[0.8125rem]">
                        Same as this
                      </Button>
                    }
                    title="Join the two?"
                    action="Join them"
                    onConfirm={() => void send({ action: "merge", into: other.id })}
                  >
                    {`Whoever asked “${question.body}” gets to see “${other.body}” instead, and can answer that one. This can’t be undone.`}
                  </Confirm>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2 border-t p-3 lg:flex lg:justify-end">
          <Confirm
            trigger={
              <Button variant="outline" size="lg" className="h-11 text-[0.9375rem] lg:h-8 lg:px-3 lg:text-[0.8125rem]">
                Decline
              </Button>
            }
            title="Decline this question?"
            action="Decline it"
            onConfirm={() => void send({ action: "decline" })}
          >
            {`Whoever asked “${question.body}” hears that it wasn’t approved, and nobody can ask it again in the same words. This can’t be undone.`}
          </Confirm>
          <Button type="submit" size="lg" className="h-11 text-[0.9375rem] lg:h-8 lg:px-3 lg:text-[0.8125rem]">
            Publish
          </Button>
        </div>
      </form>
    </li>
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
