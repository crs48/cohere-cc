import { type RefObject, useLayoutEffect } from "react"
import { lookingFor } from "./arrange"

const WORD = /[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu
const canMark = typeof CSS !== "undefined" && "highlights" in CSS

/**
 * Shows why something was found: the letters you are looking for stand out, and the rest of the
 * words step back. It is the browser that colours them, so nothing on the page is taken apart
 * for it. `words` says where to look, and `found` changes whenever something else was found.
 */
export function useMatching(
  name: "in-list" | "in-menu",
  root: RefObject<HTMLElement | null>,
  words: string,
  search: string,
  found: unknown,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when something else was found
  useLayoutEffect(() => {
    if (!canMark || !search) return
    const lettersOf = lookingFor(search)
    const ranges = [...root.current!.querySelectorAll(words)].flatMap(({ firstChild: text }) => {
      if (!(text instanceof Text)) return []
      return [...text.data.matchAll(WORD)].flatMap(({ 0: word, index }) => {
        const letters = Math.min(lettersOf(word), word.length)
        const [startContainer, endContainer] = [text, text]
        const range = { startContainer, startOffset: index, endContainer, endOffset: index + letters }
        return letters > 0 ? new StaticRange(range) : []
      })
    })
    CSS.highlights.set(name, new Highlight(...ranges))
    return () => void CSS.highlights.delete(name)
  }, [search, found])
}
