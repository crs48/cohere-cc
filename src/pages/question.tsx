import { ChevronLeft, Share } from "lucide-react"
import { useMemo } from "react"
import { Answers } from "@/components/answers"
import { Header } from "@/components/chrome"
import { SkeletonRows } from "@/components/question-list"
import { Count, QuestionRow, Trail } from "@/components/question-row"
import { Button, buttonVariants } from "@/components/ui/button"
import { Waiting } from "@/components/waiting"
import { arrange } from "@/lib/arrange"
import { notify } from "@/lib/notice"
import { formatCount, shares } from "@/lib/numbers"
import { Link } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { store, useConnection, useQuestion, useSubject, useView } from "@/sync/client"

/** One question on a page of its own, for sharing. */
export function QuestionPage({ id }: { id: string }) {
  const question = useQuestion(id)
  const { caughtUp, online } = useConnection()
  useSubject("catalogue")
  useTitle(question?.body)

  return (
    <>
      <Header />
      {question ? (
        <>
          <article className="px-4 pt-2 pb-6 lg:px-5">
            <div className="mb-3 flex items-baseline justify-between gap-3 text-sm text-muted-foreground">
              <Trail topicId={question.topicId} within={null} />
              <Count id={id} />
            </div>
            <h1 className="mb-6 text-[1.625rem] leading-tight font-semibold tracking-tight text-balance">
              {question.body}
            </h1>
            <Answers id={id} />
            {store.isWaiting(id) ? (
              <Waiting id={id} />
            ) : (
              <>
                <Breakdown id={id} />
                <ShareButton id={id} text={question.body} />
                {store.contact && <Report id={id} text={question.body} to={store.contact} />}
              </>
            )}
          </article>
          <More id={id} topicId={question.topicId} />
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
  if (view.choice === null) {
    return <p className="mt-4 text-sm text-muted-foreground">Answer to see where everyone else stands.</p>
  }
  const share = shares(view)
  return (
    <table className="mt-5 w-full text-sm tabular-nums">
      <caption className="sr-only">All answers</caption>
      <tbody>
        {(["disagree", "pass", "agree"] as const).map((name) => (
          <tr key={name} className="border-t">
            <th scope="row" className="py-2 text-left font-normal capitalize">
              <span className="mr-2 inline-block size-2 rounded-full" style={{ background: `var(--${name})` }} />
              {name}
            </th>
            <td className="py-2 text-right text-muted-foreground">{formatCount(view[name])}</td>
            <td className="w-16 py-2 text-right font-medium">{`${share[name]}%`}</td>
          </tr>
        ))}
      </tbody>
    </table>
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
    <Button variant="outline" size="lg" className="mt-5 h-11 w-full text-[0.9375rem]" onClick={share}>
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

/** Somebody who came for one question may well stay for a few more. */
function More({ id, topicId }: { id: string; topicId: string }) {
  const catalogue = useSubject("catalogue")
  // Chosen once, so that they stay put while they are answered.
  // biome-ignore lint/correctness/useExhaustiveDependencies: again only when there are other questions
  const ids = useMemo(() => {
    const wanted = { sort: "popular", show: "unanswered", search: "", seed: 0 } as const
    const near = arrange(store, { ...wanted, topicId }).ids
    const others = near.length > 5 ? [] : arrange(store, { ...wanted, topicId: null }).ids
    return [...new Set([...near, ...others])].filter((other) => other !== id).slice(0, 5)
  }, [id, topicId, catalogue])

  if (ids.length === 0) return null
  return (
    <section>
      <h2 className="border-y bg-muted/60 px-4 py-2 text-sm font-semibold lg:px-5">More questions</h2>
      <ol>
        {ids.map((other) => (
          <QuestionRow key={other} id={other} />
        ))}
      </ol>
      <Link to="/" className="flex h-14 items-center justify-center gap-1 text-sm font-medium hover:bg-muted">
        <ChevronLeft className="size-4" /> All questions
      </Link>
    </section>
  )
}
