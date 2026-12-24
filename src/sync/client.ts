import { useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { askPath, explain } from "@/lib/asking"
import { notify } from "@/lib/notice"
import { navigate } from "@/lib/router"
import { updateNow } from "@/lib/updates"
import type { Question } from "../../shared/protocol.ts"
import { Engine } from "./engine.ts"
import { Local } from "./local.ts"
import { type Asked, Store, type Subject, type View } from "./store.ts"

/** This page's store, and the engine that keeps it in step with the server. */
export const store = new Store()

export const engine = new Engine({
  store,
  local: new Local(),
  channel: "BroadcastChannel" in globalThis ? new BroadcastChannel("cohere") : undefined,
  fetch: (path, init) => fetch(path, init),
  onRejected: (rejected) => {
    // Whoever is still looking at one gets their words back at once. The rest can wait (see Status).
    const open = rejected.find(({ question }) => location.pathname === `/q/${question.id}`)
    if (!open) return
    reword(open, { replace: true })
    notify(explain(open.problem))
  },
  onOutdated: () => void updateNow(),
  onForgotten: () => location.reload(),
})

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
