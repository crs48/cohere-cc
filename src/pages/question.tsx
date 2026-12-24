import { Share } from "lucide-react"
import { useLayoutEffect, useMemo, useRef } from "react"
import { Answers } from "@/components/answers"
import { Header } from "@/components/chrome"
import { SkeletonRows } from "@/components/question-list"
import { Count, QuestionRow, Trail } from "@/components/question-row"
import { Button, buttonVariants } from "@/components/ui/button"
import { Waiting } from "@/components/waiting"
import { useStart } from "@/lib/answering"
import { arrange } from "@/lib/arrange"
import { play } from "@/lib/motion"
import { notify } from "@/lib/notice"
import { formatCount, shares } from "@/lib/numbers"
import { Link, usePlace } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { store, useConnection, useQuestion, useSubject, useView } from "@/sync/client"

/** One question on a page of its own, for sharing. */
export function QuestionPage({ id }: { id: string }) {
  const { key } = usePlace()
  const question = useQuestion(id)
  const answered = useView(id).choice !== null
  const { caughtUp, online } = useConnection()
  useSubject("catalogue")
  useTitle(question?.body)
  const more = useMore(id, question?.topicId)
  useStart(
    key,
    useMemo(() => [id, ...more], [id, more]),
  )

  return (
    <>
      <Header back title={question && <Trail topicId={question.topicId} within={null} />} />
      {question ? (
        <>
          <article
            data-question={id}
            data-answered={answered || undefined}
            className="mx-auto max-w-2xl px-4 pt-1 pb-7 lg:px-5 lg:pt-12 lg:pb-12"
          >
            <div className="mb-2.5 flex items-baseline justify-between gap-3 text-[0.8125rem] text-muted-foreground lg:mb-3">
              <span className="min-w-0 lg:hidden">
                <Trail topicId={question.topicId} within={null} />
              </span>
              <Count id={id} />
            </div>
            <h1
              tabIndex={-1}
              className="mb-6 text-2xl leading-[1.25] font-semibold tracking-[-0.021em] text-balance outline-none lg:text-[1.75rem]"
            >
              {question.body}
            </h1>
            <Answers id={id} open />
            {store.isWaiting(id) ? (
              <Waiting id={id} />
            ) : (
              <>
                <Breakdown id={id} />
                <div data-moves>
                  <ShareButton id={id} text={question.body} />
                  {store.contact && <Report id={id} text={question.body} to={store.contact} />}
                </div>
              </>
            )}
          </article>
          {more.length > 0 && <More ids={more} />}
        </>
      ) : caughtUp || !online ? (
        <div className="px-6 py-16 text-center">
          <h1 className="mb-1 text-lg font-semibold">This question isn’t here</h1>
          <p className="mb-5 text-muted-foreground">
            {caughtUp ? "It may have been taken down." : "It will load when you are back online."}
          </p>
          <Link to="/" className={buttonVariants({ size: "lg" })}>
            See all questions
          </Link>
        </div>
      ) : (
        <SkeletonRows />
      )}
    </>
  )
}

/** The exact numbers behind the bar. */
function Breakdown({ id }: { id: string }) {
  const view = useView(id)
  const answered = view.choice !== null
  const block = useRef<HTMLDivElement>(null)
  const was = useRef(answered)
  // They come in one after the other, but only when you have just answered.
  useLayoutEffect(() => {
    if (answered && !was.current)
      block.current!.querySelectorAll("tr").forEach((row, i) => {
        const frames = { opacity: (left: number) => 1 - left, transform: (left: number) => `translateY(${left * 8}px)` }
        play(row, frames, "glide", { delay: 0.12 + i * 0.04 })
      })
    was.current = answered
  }, [answered])

  const share = shares(view)
  return (
    <div ref={block}>
      {answered ? (
        <table className="mt-6 w-full text-sm tabular-nums">
          <caption className="sr-only">All answers</caption>
          <tbody>
            {(["disagree", "pass", "agree"] as const).map((name) => (
              <tr key={name} className="border-t">
                <th scope="row" className="py-2.5 text-left font-normal capitalize">
                  <span className="mr-2 inline-block size-2 rounded-full" style={{ background: `var(--${name})` }} />
                  {name}
                </th>
                <td className="py-2.5 text-right text-muted-foreground">{formatCount(view[name])}</td>
                <td className="w-16 py-2.5 text-right font-medium">{`${share[name]}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-4 text-[0.8125rem] text-muted-foreground">Answer to see where everyone else stands.</p>
      )}
    </div>
  )
}

function ShareButton({ id, text }: { id: string; text: string }) {
  const share = async () => {
    const url = `${location.origin}/q/${id}`
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) return await navigator.share({ title: text, url })
      await navigator.clipboard.writeText(url)
      notify("Link copied")
    } catch (error) {
      // Closing the share sheet is not a problem.
      if ((error as Error).name !== "AbortError") notify(url)
    }
  }
  return (
    <Button variant="outline" size="lg" className="mt-5 h-11 w-full text-[0.9375rem] lg:h-9 lg:text-sm" onClick={share}>
      <Share /> Share this question
    </Button>
  )
}

function Report({ id, text, to }: { id: string; text: string; to: string }) {
  const body = `${location.origin}/q/${id}\n“${text}”\n\n`
  const mail = `mailto:${to}?subject=${encodeURIComponent("A question on Cohere")}&body=${encodeURIComponent(body)}`
  return (
    <p className="mt-4 text-center text-sm text-balance text-muted-foreground">
      Is something wrong with this question? Write to{" "}
      <a href={mail} className="wrap-anywhere underline">
        {to}
      </a>
    </p>
  )
}

const NONE: string[] = []

/** Somebody who came for one question may well stay for a few more. */
function useMore(id: string, topicId: string | undefined): string[] {
  const catalogue = useSubject("catalogue")
  // Chosen once, so that they stay put while they are answered.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again only when there are other questions
  return useMemo(() => {
    if (topicId === undefined) return NONE
    const wanted = { sort: "popular", show: "unanswered", search: "", seed: 0 } as const
    const near = arrange(store, { ...wanted, topicId }).ids
    const others = near.length > 5 ? [] : arrange(store, { ...wanted, topicId: null }).ids
    return [...new Set([...near, ...others])].filter((other) => other !== id).slice(0, 5)
  }, [id, topicId, catalogue])
}

function More({ ids }: { ids: string[] }) {
  return (
    <section className="border-t">
      <h2 data-moves className="section-title">
        More questions
      </h2>
      <ol className="question-list">
        {ids.map((other) => (
          <QuestionRow key={other} id={other} />
        ))}
      </ol>
      <div data-moves className="flex justify-center py-5">
        <Link to="/" className={buttonVariants({ size: "lg", variant: "outline" })}>
          All questions
        </Link>
      </div>
    </section>
  )
}
