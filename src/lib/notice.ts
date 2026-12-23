import { Signal } from "./signal.ts"

export interface Notice {
  text: string
  action?: { label: string; run: () => void }
}

/** The one short message at the bottom of the screen. */
export const notice = new Signal<Notice | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined

export function notify(text: string, action?: Notice["action"]): void {
  notice.set({ text, action })
  clearTimeout(timer)
  timer = setTimeout(() => notice.set(null), action ? 9_000 : 4_000)
}
