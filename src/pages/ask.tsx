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
import { Column, Header, PageTitle, Title } from "@/components/chrome"
import { Composer } from "@/components/composer"
import { Keys } from "@/components/kbd"
import { QuestionRow } from "@/components/question-row"
import { leafTopic } from "@/components/topic-select"
import { Button } from "@/components/ui/button"
import { similar, simplify } from "@/lib/arrange"
import { explain, keepDraft, newQuestionId, savedDraft } from "@/lib/asking"
import { useIsCovered } from "@/lib/keyboard"
import { useMakingRoom } from "@/lib/making-room"
import { Link, navigate, usePlace } from "@/lib/router"
import { asking } from "@/lib/signin"
import { useTitle } from "@/lib/title"
import { cn } from "@/lib/utils"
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
  const [newId] = useState(newQuestionId)
  const id = useId()

  const body = tidyBody(text)
  const typed = useDeferredValue(body)
  const close = useMemo(() => {
    const waiting = [...store.asked.values()].filter(({ status }) => status !== "rejected")
    return similar([...store.questions.values(), ...waiting.map(({ question }) => question)], typed)
  }, [typed])
  // As long as you write on a phone, its keyboard lies over the list of them. So the first one is above the field.
  const closest = useIsCovered() ? close[0] : undefined
  const same = close.find((question) => simplify(question.body) === simplify(body))
  const problem = checkBody(body) ?? (same ? "duplicate" : null)
  const explained = same && store.asked.has(same.id) ? "You have asked that already." : problem && explain(problem)
  const [rest, list] = [useRef<HTMLDivElement>(null), useRef<HTMLOListElement>(null)]
  useMakingRoom(rest)
  useMakingRoom(list)

  const submit = (event: FormEvent | KeyboardEvent) => {
    event.preventDefault()
    setTried(true)
    if (problem || !topicId) return
    const question = { id: newId, topicId, body, createdAt: Date.now() }
    // Whoever is not signed in finds it where it belongs when they are back.
    if (!engine.ask(question)) return asking.set({ question })
    navigate(`/q/${newId}`, { replace: true })
  }

  return (
    <>
      <Header title={<Title>Ask a question</Title>} />
      <Column>
        <form onSubmit={submit} data-moves data-rise className="pt-1 pb-8 lg:pt-9" noValidate>
          <div className="px-5 lg:max-w-2xl">
            <PageTitle>Ask a question</PageTitle>
            <p
              id={`${id}-hint`}
              className="mt-1 mb-4 text-sm text-pretty text-muted-foreground max-lg:min-h-10 lg:mt-0 lg:text-[0.8125rem]"
            >
              {closest ? (
                <Link to={`/q/${closest.id}`} className="animate-in fade-in line-clamp-2">
                  <span>Already here: </span>
                  <span className="font-medium text-foreground">{closest.body}</span>
                </Link>
              ) : (
                "Write something people can agree or disagree with. Keep it short, fair and about one thing."
              )}
            </p>
            <Composer
              label="Your question"
              text={text}
              onText={setText}
              topicId={topicId}
              onTopic={setWanted}
              onEnter={submit}
              placeholder="Cities should have days without cars."
              autoFocus
              // What you have written becomes the heading of its page.
              data-shared={`q/${newId}`}
              describedBy={`${id}-hint`}
              isWrong={tried && problem !== null}
              isTopicMissing={tried && !topicId}
              problem={(tried || problem === "duplicate" || problem === "link") && explained}
              enterKeyHint="send"
            >
              {/* It lights up as soon as there is something to send. Until then it is only there. */}
              <Button
                type="submit"
                size="lg"
                variant={body ? "default" : "outline"}
                aria-describedby={`${id}-after`}
                className={cn(
                  "roomy relative px-3.5 text-[0.9375rem] lg:h-7 lg:gap-2 lg:rounded-md lg:pr-1.5 lg:pl-2.5 lg:text-[0.8125rem]",
                  !body && "text-muted-foreground",
                )}
              >
                <span>{store.review ? "Send it in" : "Ask everyone"}</span>
                <span className="contents max-lg:hidden" aria-hidden>
                  <Keys of={["Enter"]} className={body ? "on-primary" : undefined} />
                </span>
              </Button>
            </Composer>
          </div>
          <div ref={rest}>
            {close.length > 0 && (
              // Whoever wanted to ask one of these can answer it right here.
              <section key="close" data-key="close" className="pt-3 pb-1">
                <h2 className="section-title">Already here</h2>
                <ol ref={list} className="question-list">
                  {close.map((question) => (
                    <QuestionRow key={question.id} id={question.id} />
                  ))}
                </ol>
              </section>
            )}
            <p
              key="after"
              data-key="after"
              id={`${id}-after`}
              className="px-5 pt-3 text-sm text-pretty text-muted-foreground lg:max-w-2xl lg:text-[0.8125rem]"
            >
              {store.review
                ? "We read every question before others get to see it. We may change its words or join it with one like it, and we can’t promise to use it. If we do, your name is shown with it."
                : "Your name is shown with it."}
            </p>
          </div>
        </form>
      </Column>
    </>
  )
}
