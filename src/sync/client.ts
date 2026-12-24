import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { askPath, explain, welcome } from "@/lib/asking"
import { notify } from "@/lib/notice"
import { navigate } from "@/lib/router"
import { updateNow } from "@/lib/updates"
import { type Question, WHO_COOKIE } from "../../shared/protocol.ts"
import { Engine } from "./engine.ts"
import { Local } from "./local.ts"
import { type Asked, Store, type Subject, type View } from "./store.ts"

/** Whose page this is, which is what the server has put in this cookie. */
const cookie = document.cookie.split("; ").find((each) => each.startsWith(`${WHO_COOKIE}=`))
const who = cookie ? decodeURIComponent(cookie.slice(WHO_COOKIE.length + 1)) || null : null
/** Each account has a copy of its own in this browser, so that nobody's answers end up under another name. */
const name = `cohere:${who?.split("#")[0] ?? "nobody"}`

/** This page's store, and the engine that keeps it in step with the server. */
export const store = new Store(who)

export const engine = new Engine({
  store,
  local: new Local(name),
  channel: "BroadcastChannel" in globalThis ? new BroadcastChannel(name) : undefined,
  fetch: (path, init) => fetch(path, init),
  onRejected: (rejected) => {
    // Whoever is still looking at one gets their words back at once. The rest can wait (see Status).
    const open = rejected.find(({ question }) => location.pathname === `/q/${question.id}`)
    if (!open) return
    reword(open, { replace: true })
    const { problem, into } = open
    notify(explain(problem), into && store.question(into) ? link("See it", `/q/${into}`) : undefined)
  },
  onAccepted: (accepted) => {
    // Whoever is looking at one that has been joined with another goes along to that one.
    const moved = accepted.find(({ mine, now }) => mine.id !== now.id && location.pathname === `/q/${mine.id}`)
    if (moved) navigate(`/q/${moved.now.id}`, { replace: true })
    const { now } = accepted[0]!
    const text = welcome(accepted, store.isAnswered(now.id))
    if (accepted.length > 1) notify(text, link("See them", "/?sort=new&show=all&from=visitors"))
    else notify(text, location.pathname === `/q/${now.id}` ? undefined : link("See it", `/q/${now.id}`))
  },
  onOutdated: () => void updateNow(),
  onForgotten: () => location.reload(),
})

const link = (label: string, to: string) => ({ label, run: () => void navigate(to) })

/** Go back to the form with the words of a question that was rejected. */
export function reword({ question }: Asked, options?: { replace: boolean }): void {
  engine.dismiss(question.id)
  navigate(askPath({ text: question.body, topic: question.topicId }), options)
}

function useWatched<T>(target: string, read: () => T): T {
  return useSyncExternalStore(
    useCallback((callback) => store.watch(target, callback), [target]),
    read,
  )
}

export const useQuestion = (id: string): Question | undefined => useWatched(id, () => store.question(id))
export const useView = (id: string): View => useWatched(id, () => store.view(id))
export const useConnection = () => useWatched("connection", () => store.connection)

/** Draw this component again whenever something changes in the whole of a subject. */
export const useSubject = (subject: Subject): number => useWatched(subject, () => store.revision(subject))

const LATER_MS = 180
/** The same, a moment later: for what an answer should not have to wait for. */
export function useSubjectLater(subject: Subject): void {
  const [, redraw] = useState(0)
  useEffect(() => {
    let timer = 0
    const stop = store.watch(subject, () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => redraw((n) => n + 1), LATER_MS)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [subject])
}
