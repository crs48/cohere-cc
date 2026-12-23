import { useCallback, useSyncExternalStore } from "react"
import { askPath, explain } from "@/lib/asking"
import { notify } from "@/lib/notice"
import { navigate } from "@/lib/router"
import { updateNow } from "@/lib/updates"
import type { Question } from "../../shared/protocol.ts"
import { Engine } from "./engine.ts"
import { Local } from "./local.ts"
import { Store, type Subject, type View } from "./store.ts"

/** This page's store, and the engine that keeps it in step with the server. */
export const store = new Store()

export const engine = new Engine({
  store,
  local: new Local(),
  channel: "BroadcastChannel" in globalThis ? new BroadcastChannel("cohere") : undefined,
  fetch: (path, init) => fetch(path, init),
  onRejected: ([first]) => {
    const { body, topicId } = first!.question
    notify(explain(first!.problem), { label: "Edit", run: () => navigate(askPath({ text: body, topic: topicId })) })
  },
  onOutdated: () => void updateNow(),
  onForgotten: () => location.reload(),
})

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
