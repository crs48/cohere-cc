import { notify } from "./notice"

/** Hands the address of a question to another app on a phone, and to the clipboard elsewhere. */
export async function shareQuestion(id: string, text: string): Promise<void> {
  const url = `${location.origin}/q/${id}`
  try {
    if (navigator.share && matchMedia("(pointer: coarse)").matches) return await navigator.share({ title: text, url })
    await navigator.clipboard.writeText(url)
    notify("Link copied")
  } catch (error) {
    // Closing the share sheet is not a problem.
    if ((error as Error).name !== "AbortError") notify(url)
  }
}
