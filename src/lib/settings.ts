import { Signal } from "./signal.ts"

function read(name: string): boolean {
  try {
    return localStorage.getItem(name) !== "off"
  } catch {
    return true
  }
}

/** Something that is on until somebody turns it off, and then stays off on this device. */
function remembered(name: string): Signal<boolean> {
  const setting = new Signal(read(name))
  setting.watch(() => {
    try {
      localStorage.setItem(name, setting.get() ? "on" : "off")
    } catch {
      // No storage, no memory. It still holds until the page is closed.
    }
  })
  return setting
}

/** Whether you go on to the next question after each answer. For whoever wants less motion, it is simply there at once. */
export const autoAdvance = remembered("cohere:auto-advance")
/** Whether a gong is to be heard when you sit with a question. */
export const sound = remembered("cohere:gong")
