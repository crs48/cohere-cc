/**
 * After you answer, the list glides up until the next question's buttons are where your
 * thumb already is. You can go through dozens of questions without moving it.
 */
const DURATION_MS = 220

let glide: { to: number; frame: number } | null = null
/** Where the last glide was meant to end. Safari stops at whole pixels, and small errors would add up. */
let rest = 0

export function advance(answers: HTMLElement): void {
  // The page may have been drawn afresh since.
  if (!answers.isConnected) return
  const row = nextOpen(answers.closest(".question-row"))
  const next = row?.querySelector(".answers")
  if (!row || !next) return

  const distance = next.getBoundingClientRect().top - answers.getBoundingClientRect().top
  const from = glide?.to ?? (Math.abs(rest - scrollY) < 1 ? rest : scrollY)
  // A long question must not start above the top of the screen.
  const toolbar = document.querySelector("[data-toolbar]")?.getBoundingClientRect().height ?? 0
  const furthest = scrollY + row.getBoundingClientRect().top - toolbar
  glideTo(Math.min(from + distance, furthest))
}

/** The next question in the list that is still waiting for an answer. */
export function nextOpen(row: Element | null): Element | null {
  let next = row?.nextElementSibling ?? null
  while (next?.querySelector(".answers[data-answered]")) next = next.nextElementSibling
  return next
}

function glideTo(to: number): void {
  stop()
  rest = to
  const from = scrollY
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, Math.max(0, now - start) / DURATION_MS)
    // Slow at both ends, so that you see your answer land before it moves off.
    scrollTo(0, from + (to - from) * (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2))
    if (t === 1) stop()
    else glide = { to, frame: requestAnimationFrame(step) }
  }
  document.documentElement.dataset.gliding = ""
  glide = { to, frame: requestAnimationFrame(step) }
}

export function stop(): void {
  if (glide) cancelAnimationFrame(glide.frame)
  glide = null
  delete document.documentElement.dataset.gliding
}

// Whoever takes hold of the page is in charge of it.
addEventListener("wheel", stop, { passive: true })
addEventListener("touchmove", stop, { passive: true })
