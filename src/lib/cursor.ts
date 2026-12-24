import { useCallback, useSyncExternalStore } from "react"

/**
 * The question you are on. There is one at a time, and it is the only one that shows its three
 * answers. It lives outside React, so that going from one to the next redraws two rows and not
 * the whole list, however fast you go.
 */
class Cursor {
  #id: string | null = null
  readonly #watchers = new Map<string, Set<() => void>>()

  get id(): string | null {
    return this.#id
  }

  set(id: string | null): void {
    const before = this.#id
    if (id === before) return
    this.#id = id
    this.#tell(before, id)
  }

  /**
   * For a list that is about to be drawn, so that its first question is open from the very first
   * moment. Questions that are on the page already have to be told, once it has been drawn.
   */
  start(id: string | null): () => void {
    const before = this.#id
    this.#id = id
    return () => this.#tell(before, id)
  }

  #tell(...ids: (string | null)[]): void {
    for (const id of new Set(ids)) for (const callback of (id && this.#watchers.get(id)) || []) callback()
  }

  watch(id: string, callback: () => void): () => void {
    const watchers = this.#watchers.get(id) ?? new Set()
    this.#watchers.set(id, watchers.add(callback))
    return () => {
      watchers.delete(callback)
      if (watchers.size === 0 && this.#watchers.get(id) === watchers) this.#watchers.delete(id)
    }
  }
}
export const cursor = new Cursor()

/** Whether this is the question you are on. */
export const useIsCurrent = (id: string): boolean =>
  useSyncExternalStore(
    useCallback((callback) => cursor.watch(id, callback), [id]),
    () => cursor.id === id,
  )

/** With room for it, the answers are next to the question instead of below it. The style sheet uses the same width. */
const wide = matchMedia("(min-width: 64rem)")
export const isWide = (): boolean => wide.matches
/** With even more room, what else there is to say about a question has a place of its own. */
const roomy = matchMedia("(min-width: 87.5rem)")
export const isRoomy = (): boolean => roomy.matches

/** What you used last. A mouse, a finger and the keys each expect something else of the page. */
export type Input = "touch" | "mouse" | "keys"
let input: Input = matchMedia("(pointer: coarse)").matches ? "touch" : "mouse"
export const lastInput = (): Input => input
export function used(next: Input): void {
  if (input === next && document.documentElement.dataset.input === next) return
  input = next
  // The style sheet draws the focus differently for people who go by keys.
  document.documentElement.dataset.input = next
}
