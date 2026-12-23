import { Signal } from "./signal.ts"

const NAME = "cohere:auto-advance"
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches

function read(): boolean {
  try {
    const saved = localStorage.getItem(NAME)
    return saved === null ? !reducedMotion : saved === "on"
  } catch {
    return !reducedMotion
  }
}

/** Whether the list moves on by itself after each answer. */
export const autoAdvance = new Signal(read())
autoAdvance.watch(() => {
  try {
    localStorage.setItem(NAME, autoAdvance.get() ? "on" : "off")
  } catch {
    // No storage, no memory. It still holds until the page is closed.
  }
})
