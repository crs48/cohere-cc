import { Signal } from "./signal.ts"

export interface Notice {
  text: string
  action?: { label: string; run: () => void }
}

/** What only those get to know who listen to the page, because everybody else can see it. */
export const spoken = new Signal("")
let speaking: ReturnType<typeof setTimeout> | undefined

/** The keys take you on to the next question, whose title is read out. What came of the last one is said after that. */
export function say(text: string): void {
  clearTimeout(speaking)
  speaking = setTimeout(() => {
    // The same words twice would not be a change, and nobody would hear them.
    spoken.set(text === spoken.get() ? `${text}\u00a0` : text)
  }, 250)
}

/** A few words beside the button that somebody has just used, for a moment. */
export const told = new Signal<{ by: HTMLElement; text: string } | null>(null)
let telling: ReturnType<typeof setTimeout> | undefined

export function tell(by: HTMLElement, text: string): void {
  const { top, bottom } = by.getBoundingClientRect()
  // With the keys, somebody can use one that is out of sight.
  if (top < 0 || bottom > innerHeight) {
    notify(text)
    return
  }
  told.set({ by, text })
  clearTimeout(telling)
  telling = setTimeout(() => told.set(null), 1_600)
}

/** The one short message at the bottom of the screen. */
export const notice = new Signal<Notice | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

export function notify(text: string, action?: Notice["action"]): void {
  notice.set({ text, action })
  clearTimeout(timer)
  timer = setTimeout(() => notice.set(null), action ? 9_000 : 4_000)
}

/** Takes one away early, if it is still there, because it is not true any more. */
export function withdraw(text: string): void {
  if (notice.get()?.text === text) notice.set(null)
}
