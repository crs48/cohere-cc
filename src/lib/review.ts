import { PROTOCOL, PROTOCOL_HEADER } from "../../shared/protocol.ts"
import { MIN_REVIEW_KEY, type Queue, REVIEW_HEADER, type Settled, type Verdict } from "../../shared/review.ts"
import { after } from "../sync/engine.ts"
import { Signal } from "./signal.ts"
import { updateNow } from "./updates.ts"

const NAME = "cohere:review-key"

function saved(): string | null {
  try {
    return localStorage.getItem(NAME)
  } catch {
    return null
  }
}

/** Whoever has this decides which questions everybody gets to see. It stays in this browser. */
export const reviewKey = new Signal(saved())
reviewKey.watch(() => {
  const key = reviewKey.get()
  try {
    if (key) localStorage.setItem(NAME, key)
    else localStorage.removeItem(NAME)
  } catch {
    // Then it has to be typed again next time.
  }
})

/** The questions that wait, once we have heard of them. */
export const queue = new Signal<Queue | null>(null)
/** Why we have not, in words for whoever is waiting. */
export const trouble = new Signal<string | null>(null)

let latest = 0

/** Ask what is waiting. A key that is new here is kept if it turns out to be the right one. */
export async function refresh(key = reviewKey.get()): Promise<void> {
  if (!key) return
  const mine = ++latest
  try {
    const now = await request<Queue>(key)
    if (mine !== latest) return
    queue.set(now)
    trouble.set(null)
    reviewKey.set(key)
  } catch (error) {
    if (mine === latest) trouble.set((error as Error).message)
  }
}

export async function settle(id: string, verdict: Verdict): Promise<Settled> {
  const settled = await request<Settled>(reviewKey.get() ?? "", `/${id}`, verdict)
  if ("problem" in settled) return settled
  const { waiting = [], total = 0 } = queue.get() ?? {}
  const left = waiting.filter((question) => question.id !== id)
  queue.set({ waiting: left, total: total - (waiting.length - left.length) })
  // Any reply that is still on its way may be from before this. The next one is not.
  void refresh()
  return settled
}

export function forgetKey(problem: string | null = null): void {
  // A reply that is still on its way would bring it back.
  latest++
  reviewKey.set(null)
  queue.set(null)
  trouble.set(problem)
}

async function request<T>(key: string, path = "", verdict?: Verdict): Promise<T> {
  const headers = {
    [PROTOCOL_HEADER]: String(PROTOCOL),
    [REVIEW_HEADER]: encodeURIComponent(key),
    "content-type": "application/json",
  }
  const what = verdict ? { method: "POST", body: JSON.stringify(verdict) } : {}
  const response = await fetch(`/api/review${path}`, { ...what, headers, signal: after(15_000) }).catch(() => null)
  if (response?.ok) return response.json()
  const problem = explain(response?.status)
  if (response?.status === 409) void updateNow()
  // It was the right one once, and has been changed since.
  if (response?.status === 403 && key === reviewKey.get()) forgetKey(problem)
  throw new Error(problem)
}

function explain(status: number | undefined): string {
  switch (status) {
    case undefined:
      return "Can’t reach Cohere. Check your connection and try again."
    case 403:
      return "That isn’t the right key."
    case 404:
      return `This isn’t set up yet. The server needs a REVIEW_KEY with at least ${MIN_REVIEW_KEY} characters.`
    case 409:
      return "There is a new version of Cohere. One moment."
    case 429:
      return "That was wrong too often. Wait a few minutes before you try again."
    default:
      return "That didn’t work. Try again in a moment."
  }
}
