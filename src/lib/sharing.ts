import { notify } from "./notice"

/** Hands an address to another app on a phone, and to the clipboard elsewhere. */
async function share(path: string, title: string): Promise<void> {
  const url = `${location.origin}${path}`
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return await navigator.share({ title, url })
    await navigator.clipboard.writeText(url)
    notify("Link copied")
  } catch (error) {
    // Closing the share sheet is not a problem.
    if ((error as Error).name !== "AbortError") notify(url)
  }
}

export const shareQuestion = (id: string, text: string): Promise<void> => share(`/q/${id}`, text)
export const shareSite = (): Promise<void> => share("/", "Cohere")
