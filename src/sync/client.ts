import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { askPath, explain, welcome } from "@/lib/asking"
import { notify } from "@/lib/notice"
import { navigate } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { lastHandle } from "@/lib/signin"
import { loadAgain, updateNow } from "@/lib/updates"
import type { Me, Question } from "../../shared/protocol.ts"
import { createBefore } from "./before.ts"
import { type Around, CircleKeeper, type CircleSize } from "./circle.ts"
import { Engine } from "./engine.ts"
import { Local } from "./local.ts"
import { type Neighbors, People, type Portrait } from "./people.ts"
import { type Asked, Store, type Subject, type View } from "./store.ts"
import { nameOfCopy, whoIn } from "./who.ts"

const who = whoIn(document.cookie)
const name = nameOfCopy(who)
const local = new Local(name, who)

/** This page's store, and the engine that keeps it in step with the server. */
export const store = new Store(who)

export const engine = new Engine({
  store,
  local,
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
  onForgotten: () => {
    // Nothing here is to say who that was, any more than on the device where they did it.
    lastHandle.set(null)
    location.reload()
  },
  onSomebodyElse: loadAgain,
  isCurrent,
})
export const circle = new CircleKeeper({ store, engine, local })
export const people = new People(engine)
export const { before, adopt, discard } = createBefore(engine)

store.watch("me", () => {
  const { me } = store
  // Until the server has said more, the DID stands in for the handle.
  if (me && me.handle !== me.did) lastHandle.set(me.handle)
})

/** On another tab, somebody may have signed in or out. Then this page makes room for one that is theirs. */
function isCurrent(): boolean {
  const known = store.connection.signedOut ? null : store.who
  if (whoIn(document.cookie) === known) return true
  location.reload()
  return false
}
document.addEventListener("visibilitychange", () => document.hidden || isCurrent())
// Going back brings up a page the way it was left.
addEventListener("pageshow", ({ persisted }) => persisted && isCurrent())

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
/** You, or null if nobody is signed in. */
export const useMe = (): Me | null => useWatched("me", () => store.me)
/** What the people around you say about a question. */
export const useCircle = (id: string): Around => useSyncExternalStore(store.circle.watch, () => store.circle.around(id))
/** How many people around you are here. */
export const useCircleSize = (): CircleSize => useSyncExternalStore(store.circle.watch, () => store.circle.size)

const RETRY_MS = 2_000
const MAX_RETRY_MS = 60_000
/**
 * Whoever has no connection waits until it is back. But it can also be that a single request got lost, or that the
 * server has to hear from Bluesky first and does not. Then the page asks again a little later, and after twice as long
 * each time that follows.
 */
function useRetry(latest: { state: string }, ask: () => void): void {
  const { online } = useConnection()
  const tries = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time that it fails, this is another object
  useEffect(() => {
    if (latest.state !== "offline" || !online) {
      tries.current = 0
      return
    }
    const timer = setTimeout(ask, Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** tries.current++))
    return () => clearTimeout(timer)
  }, [latest, online])
}

/** Who around you is here, and how much you agree with each of them. */
export function usePeople(freshMs = 0): Neighbors {
  const { online } = useConnection()
  const size = useCircleSize()
  const around = useSignal(people.around)
  // biome-ignore lint/correctness/useExhaustiveDependencies: both are a reason to ask again
  useEffect(() => {
    if (who) void people.refresh(freshMs)
  }, [online, size])
  useRetry(around, () => void people.refresh(freshMs))
  return around
}

/** Somebody's name, and what they have answered. */
export function useProfile(did: string): Portrait {
  const { online } = useConnection()
  const portrait = useSignal(people.portrait(did))
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the connection is back, it is worth another try
  useEffect(() => void people.look(did), [did, online])
  useRetry(portrait, () => void people.look(did))
  return portrait
}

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
