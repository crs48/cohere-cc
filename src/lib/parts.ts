/**
 * Where things are on the page. The browser knows at once where an id is. For anything else it looks
 * through the whole page, which gets long for somebody who answers hundreds of questions, and every
 * answer needs a dozen of these.
 */
const part = (id: string) => (): HTMLElement | null => document.getElementById(id)

/** The orders and the filter above a list. They stay at the top of the screen while the list goes on. */
export const toolbar = part("toolbar")
/** Where the list begins. */
export const listTop = part("list")
/** What comes after the last question. */
export const listEnd = part("end")
/** The tabs along the bottom, on a phone. */
export const tabs = part("tabs")
/** What a page about one question is about. */
export const article = part("question")

/** The id of a question's words. They are what its answers are called for those who listen to the page. */
export const titleOf = (id: string): string => `title/${id}`
export const placeOf = (id: string): HTMLElement | null =>
  document.getElementById(titleOf(id))?.closest<HTMLElement>("[data-question]") ?? null

/** How far down the page something is, once it has got there: whatever is on its way somewhere counts as arrived. */
export function depthOf(element: HTMLElement): number {
  let depth = 0
  for (let at: Element | null = element; at instanceof HTMLElement; at = at.offsetParent) depth += at.offsetTop
  return depth
}
