import { type RefObject, useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { focusOn } from "./answering"
import { cursor, lastInput } from "./cursor"
import { headerTop, joinIn, moveList, stop as stopGlide, toolbarTop } from "./glide"
import { search as searchKeys } from "./keys"
import { placeOf } from "./parts"

interface SearchState {
  /** The entry in the browser's history that it belongs to. */
  entry: string
  text: string
  open: boolean
  /** They have typed all of it, and want to go to what it finds. */
  isDone?: boolean
}
export interface Search {
  text: string
  open: boolean
  /** What the list is about. It may lag a little behind what somebody types. */
  term: string
  type: (text: string) => void
  /** Lets the list catch up with what somebody has typed, for whoever wants to go there right now. */
  settle: () => void
  begin: () => void
  close: () => void
  button: RefObject<HTMLButtonElement | null>
}

/** Every entry in the history has a search of its own, or none. `asked` is what its address says. */
export function useSearch(entry: string, asked: string): Search {
  const [last, setLast] = useState<SearchState>({ entry, text: asked, open: asked !== "" })
  let search = last
  if (last.entry !== entry) {
    // In another order or with another filter it is still the same search, just as you typed it.
    search = last.text.trim() === asked ? { ...last, entry } : { entry, text: asked, open: asked !== "" }
    setLast(search)
  }
  // The list may lag behind somebody who types, but not behind somebody who is done or goes to another entry.
  const late = useDeferredValue(search)
  const term = (late.entry === entry && search.text && !search.isDone ? late : search).text.trim()

  // What a search finds begins at the top. Afterwards everything is as it was before.
  const before = useRef({ entry, term, scroll: 0, top: 0, head: 0 })
  useLayoutEffect(() => {
    const { entry: lastEntry, term: was, scroll, top, head } = before.current
    before.current.entry = entry
    if (term === was) return
    before.current.term = term
    const isNextLetter = lastEntry === entry && term && was
    // The list is still on its way up from the first letter. It only has other questions in it now.
    if (isNextLetter && scrollY === 0) return joinIn()
    stopGlide()
    scrollTo(0, term ? 0 : scroll)
    // When a search begins or ends, what is above the list goes or comes back.
    if (lastEntry === entry && !isNextLetter) moveList(top, head)
  }, [term, entry])
  const change = (part: Partial<SearchState>) => {
    if (!term) before.current.scroll = scrollY
    before.current.top = toolbarTop()
    before.current.head = headerTop()
    setLast((search) => ({ ...search, ...part }))
  }

  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    flushSync(() => change({ text: "", open: false }))
    const here = cursor.id === null ? null : placeOf(cursor.id)
    if (lastInput() === "keys" && here) focusOn(here)
    else button.current?.focus()
  }
  const begin = () => change({ open: true })
  const type = (text: string) => change({ text, isDone: false })
  const settle = () => flushSync(() => change({ isDone: true }))

  const latest = useRef({ isOpen: search.open, begin, close })
  latest.current = { isOpen: search.open, begin, close }
  useEffect(() => {
    const keys = {
      open() {
        const { isOpen, begin } = latest.current
        if (isOpen) document.querySelector<HTMLElement>("input[type=search]")?.focus()
        else begin()
      },
      close() {
        const { isOpen, close } = latest.current
        if (isOpen) close()
        return isOpen
      },
    }
    Object.assign(searchKeys, keys)
    return () => {
      if (searchKeys.open === keys.open) Object.assign(searchKeys, { open: null, close: null })
    }
  }, [])
  return { text: search.text, open: search.open, term, type, settle, begin, close, button }
}
