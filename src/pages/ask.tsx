import {
  type FormEvent,
  type KeyboardEvent,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { Header, PageTitle, Title } from "@/components/chrome"
import { Composer } from "@/components/composer"
import { Keys } from "@/components/kbd"
import { leafTopic } from "@/components/topic-select"
import { Button } from "@/components/ui/button"
import { similar, simplify } from "@/lib/arrange"
import { explain, keepDraft, newQuestionId, savedDraft } from "@/lib/asking"
import { useMakingRoom } from "@/lib/making-room"
import { Link, navigate, usePlace } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { engine, store, useSubject } from "@/sync/client"
import { checkBody, tidyBody } from "../../shared/ask.ts"

export function Ask() {
  const { key, query } = usePlace()
  useSubject("catalogue")
  useTitle("Ask a question")
  const [draft] = useState(() => savedDraft(key))
  const [text, setText] = useState(draft?.text ?? query.get("text") ?? "")
  const [wanted, setWanted] = useState(draft?.topicId ?? query.get("topic") ?? "")
  useEffect(() => keepDraft({ place: key, text, topicId: wanted }), [key, text, wanted])
  // Looked up each time, because the topics can arrive after this page, and one can go while you write.
  const topicId = leafTopic(wanted)
  const [tried, setTried] = useState(false)
  const id = useId()

  const body = tidyBody(text)
  const typed = useDeferredValue(body)
  const close = useMemo(() => {
    const waiting = [...store.asked.values()].filter(({ status }) => status !== "rejected")
    return similar([...store.questions.values(), ...waiting.map(({ question }) => question)], typed)
  }, [typed])
  const same = close.find((question) => simplify(question.body) === simplify(body))
  const problem = checkBody(body) ?? (same ? "duplicate" : null)
  const explained = same && store.asked.has(same.id) ? "You have asked that already." : problem && explain(problem)
  const list = useRef<HTMLUListElement>(null)
  useMakingRoom(list)

  const submit = (event: FormEvent | KeyboardEvent) => {
    event.preventDefault()
    setTried(true)
    if (problem || !topicId) return
    const question = { id: newQuestionId(), topicId, body, createdAt: Date.now() }
    engine.ask(question)
    navigate(`/q/${question.id}`, { replace: true })
  }

  return (
    <>
      <Header title={<Title>Ask a question</Title>} />
      <div className="mx-auto max-w-2xl lg:pt-8">
        <form onSubmit={submit} data-rise className="px-5 pt-1 pb-5" noValidate>
          <PageTitle>Ask a question</PageTitle>
          <p
            id={`${id}-hint`}
            className="mt-1 mb-4 text-sm text-pretty text-muted-foreground lg:mt-0 lg:text-[0.8125rem]"
          >
            Write something people can agree or disagree with. Keep it short, fair and about one thing.
          </p>
          <Composer
            label="Your question"
            text={text}
            onText={setText}
            topicId={topicId}
            onTopic={setWanted}
            onEnter={submit}
            placeholder="Every city should have a day without cars."
            autoFocus
            describedBy={`${id}-hint`}
            isWrong={tried && problem !== null}
            isTopicMissing={tried && !topicId}
            problem={(tried || problem === "duplicate" || problem === "link") && explained}
          />
          {store.review && (
            <p id={`${id}-review`} className="mt-4 text-sm text-pretty text-muted-foreground lg:text-[0.8125rem]">
              We read every question before others get to see it. We may change its words or join it with one like it,
              and we can’t promise to use it.
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            aria-describedby={store.review ? `${id}-review` : undefined}
            className="mt-4 h-12 w-full text-base lg:h-8 lg:w-auto lg:gap-2.5 lg:pr-2 lg:pl-3 lg:text-[0.8125rem]"
          >
            {store.review ? "Send it in" : "Ask everyone"}
            <span className="contents max-lg:hidden" aria-hidden>
              <Keys of={["↵"]} className="on-primary" />
            </span>
          </Button>
        </form>
        <section className="pb-8">
          {close.length > 0 && <h2 className="section-title">Already here</h2>}
          <ul ref={list} className="px-2">
            {close.map((question) => (
              <li key={question.id} data-key={question.id}>
                <Link
                  to={`/q/${question.id}`}
                  className="flex min-h-11 items-center rounded-xl px-3 py-2 text-[0.9375rem] leading-snug outline-none hover:bg-lens focus-visible:ring-3 focus-visible:ring-ring-soft active:bg-lens lg:min-h-9 lg:rounded-lg"
                >
                  <span data-shared={`q/${question.id}`}>{question.body}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  )
}
