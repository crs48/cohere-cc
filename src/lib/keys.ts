import { useEffect, useRef } from "react"
import { nextOpen } from "./advance"
import { autoAdvance } from "./settings"

const ANSWERS: Record<string, string> = { d: "disagree", s: "pass", a: "agree" }

/** For keyboards: A, S, D answer the question you are on, J and K move between them, / searches. */
export function useListKeys(search: () => void): void {
  const onSearch = useRef(search)
  onSearch.current = search

  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest("input, textarea, select, [role=dialog], [role=alertdialog]")
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === "/") {
        event.preventDefault()
        const field = document.querySelector<HTMLElement>("input[type=search]")
        if (field) field.focus()
        else onSearch.current()
      } else if (key === "j" || key === "k") {
        const row = currentRow()
        const next = isOn(row) ? (key === "j" ? row?.nextElementSibling : row?.previousElementSibling) : row
        focus(next)
        next?.scrollIntoView({ block: "center" })
      } else if (ANSWERS[key]) {
        const row = currentRow()
        const button = row?.querySelector<HTMLElement>(`[data-choice=${ANSWERS[key]}]`)
        if (!row || !button) return
        const first = !row.querySelector(".answers[data-answered]")
        // To change an answer you have to be on it. Nobody should do that by accident.
        if (!first && !isOn(row)) return
        button.click()
        const next = (first && nextOpen(row)) || row
        focus(next)
        if (!autoAdvance.get()) next.scrollIntoView({ block: "nearest" })
      }
    }
    addEventListener("keydown", listen)
    return () => removeEventListener("keydown", listen)
  }, [])
}

const isOn = (row: Element | null | undefined) => Boolean(row?.contains(document.activeElement))
const focus = (row: Element | null | undefined) =>
  row?.querySelector<HTMLElement>("h3 a")?.focus({ preventScroll: true })

/** The row you are on. Without one, the first row in view that is still waiting for an answer. */
function currentRow(): Element | null {
  const top = document.querySelector("[data-toolbar]")?.getBoundingClientRect().bottom ?? 0
  const inView = [...document.querySelectorAll(".question-row")].filter((row) => {
    const box = row.getBoundingClientRect()
    return box.top >= top - 8 && box.top < innerHeight
  })
  const focused = document.activeElement?.closest(".question-row") ?? null
  // An answer you have just clicked still has the focus, but you are on to the next question.
  const answered = document.activeElement?.matches(".answers[data-answered] .answer")
  const row = answered ? nextOpen(focused) : focused
  if (row && inView.includes(row)) return row
  return inView.find((row) => !row.querySelector(".answers[data-answered]")) ?? inView[0] ?? null
}
