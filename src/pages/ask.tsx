import { type FormEvent, useDeferredValue, useEffect, useId, useMemo, useState } from "react"
import { Header, Title } from "@/components/chrome"
import { Button } from "@/components/ui/button"
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select"
import { Textarea } from "@/components/ui/textarea"
import { childrenOf, similar, simplify } from "@/lib/arrange"
import { explain, keepDraft, newQuestionId, savedDraft } from "@/lib/asking"
import { Link, navigate, usePlace } from "@/lib/router"
import { useTitle } from "@/lib/title"
import { engine, store, useSubject } from "@/sync/client"
import { bodyLength, checkBody, MAX_BODY, tidyBody } from "../../shared/ask.ts"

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
  const left = MAX_BODY - bodyLength(body)
  const typed = useDeferredValue(body)
  const close = useMemo(() => similar(store.questions.values(), typed), [typed])
  const taken = close.some((question) => simplify(question.body) === simplify(body))
  const problem = checkBody(body) ?? (taken ? "duplicate" : null)

  const submit = (event: FormEvent) => {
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
      <form onSubmit={submit} className="px-4 pt-1 pb-6 lg:px-5" noValidate>
        <h1 className="mb-1 text-[1.375rem] leading-tight font-semibold tracking-[-0.02em] lg:hidden">
          Ask a question
        </h1>
        <p id={`${id}-hint`} className="mb-4 text-sm text-pretty text-muted-foreground">
          Write something people can agree or disagree with. Keep it short, fair and about one thing.
        </p>
        <label htmlFor={id} className="sr-only">
          Your question
        </label>
        <Textarea
          id={id}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit(event)
          }}
          placeholder="Every city should have a day without cars."
          rows={3}
          autoFocus
          enterKeyHint="done"
          aria-describedby={`${id}-hint ${id}-problem`}
          aria-invalid={(tried && problem !== null) || left < 0 || undefined}
          className="min-h-24 text-lg leading-snug md:text-lg"
        />
        <div className="mt-1.5 flex min-h-5 justify-between gap-4 text-[0.8125rem]">
          <p id={`${id}-problem`} role="alert" className="text-destructive">
            {(tried || problem === "duplicate" || problem === "link") && problem && explain(problem)}
          </p>
          <p className={left < 0 ? "text-destructive" : "text-muted-foreground"}>
            <span className="tabular-nums">{left}</span> <span className="sr-only">characters </span>left
          </p>
        </div>

        <label htmlFor={`${id}-topic`} className="mt-3 mb-1.5 block text-sm font-medium">
          Topic
        </label>
        <NativeSelect
          id={`${id}-topic`}
          value={topicId}
          onChange={(event) => setWanted(event.target.value)}
          aria-invalid={(tried && !topicId) || undefined}
          aria-describedby={`${id}-topic-problem`}
          className="w-full [&_select]:h-11 [&_select]:text-base"
        >
          <NativeSelectOption value="" disabled>
            Pick a topic
          </NativeSelectOption>
          {childrenOf(store.topics, null).map((area) => (
            <NativeSelectOptGroup key={area.id} label={area.name}>
              {childrenOf(store.topics, area.id).map((topic) => (
                <NativeSelectOption key={topic.id} value={topic.id}>
                  {topic.name}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          ))}
        </NativeSelect>
        {tried && !topicId && (
          <p id={`${id}-topic-problem`} role="alert" className="mt-1.5 text-[0.8125rem] text-destructive">
            Pick a topic for it.
          </p>
        )}

        <Button type="submit" size="lg" className="mt-5 h-12 w-full text-base">
          Ask everyone
        </Button>
      </form>
      {close.length > 0 && (
        <section className="border-t px-4 py-4 lg:px-5">
          <h2 className="mb-1 text-sm font-semibold">Already here</h2>
          <ul>
            {close.map((question) => (
              <li key={question.id}>
                <Link to={`/q/${question.id}`} className="block py-2 text-[0.9375rem] hover:underline">
                  {question.body}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** Questions belong to the topics at the bottom of the tree. */
function leafTopic(id: string): string {
  return store.topics.has(id) && childrenOf(store.topics, id).length === 0 ? id : ""
}
