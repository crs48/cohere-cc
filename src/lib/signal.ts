import { useSyncExternalStore } from "react"

/** One value that components can follow. */
export class Signal<T> {
  #value: T
  readonly #watchers = new Set<() => void>()

  constructor(value: T) {
    this.#value = value
  }

  readonly get = (): T => this.#value

  set(value: T): void {
    if (Object.is(value, this.#value)) return
    this.#value = value
    for (const callback of this.#watchers) callback()
  }

  readonly watch = (callback: () => void): (() => void) => {
    this.#watchers.add(callback)
    return () => {
      this.#watchers.delete(callback)
    }
  }
}

export const useSignal = <T>(signal: Signal<T>): T => useSyncExternalStore(signal.watch, signal.get)
