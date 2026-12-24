import { Signal } from "./signal.ts"

const NAME = "cohere:auto-advance"

function read(): boolean {
  try {
    return localStorage.getItem(NAME) !== "off"
  } catch {
    return true
  }
}

/** Whether you go on to the next question after each answer. For whoever wants less motion, it is simply there at once. */
export const autoAdvance = new Signal(read())
autoAdvance.watch(() => {
  try {
    localStorage.setItem(NAME, autoAdvance.get() ? "on" : "off")
  } catch {
    // No storage, no memory. It still holds until the page is closed.
  }
})
