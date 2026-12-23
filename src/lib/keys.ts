import { useEffect, useRef } from "react"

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
        button.click()
        let next = row.nextElementSibling
        while (next?.querySelector(".answers[data-answered]")) next = next.nextElementSibling
        focus(first && next ? next : row)
      }
    }
    addEventListener("keydown", listen)
    return () => removeEventListener("keydown", listen)
  }, [])
}

const isOn = (row: Element | null | undefined) => Boolean(row?.contains(document.activeElement))
const focus = (row: Element | null | undefined) =>
  row?.querySelector<HTMLElement>("h3 a")?.focus({ preventScroll: true })

/** The row with the focus or, without one, the first row in full view. */
function currentRow(): Element | null {
  const focused = document.activeElement?.closest(".question-row")
  if (focused) return focused
  const top = document.querySelector("[data-toolbar]")?.getBoundingClientRect().bottom ?? 0
  for (const row of document.querySelectorAll(".question-row")) {
    if (row.getBoundingClientRect().top >= top - 8) return row
  }
  return null
}
