/**
 * After you answer, the list glides up until the next question's buttons are where your
 * thumb already is. You can go through dozens of questions without moving it.
 */
const DURATION_MS = 220

let glide: { to: number; frame: number } | null = null

export function advance(answers: HTMLElement): void {
  let row = answers.closest("li")?.nextElementSibling
  while (row?.querySelector(".answers[data-answered]")) row = row.nextElementSibling
  const next = row?.querySelector(".answers")
  if (!row || !next) return

  const distance = next.getBoundingClientRect().top - answers.getBoundingClientRect().top
  // A long question must not start above the top of the screen.
  const top = document.querySelector("[data-toolbar]")?.getBoundingClientRect().height ?? 0
  const room = row.getBoundingClientRect().top - top
  glideTo((glide?.to ?? scrollY) + Math.min(distance, room))
}

function glideTo(to: number): void {
  stop()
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

function stop(): void {
  if (glide) cancelAnimationFrame(glide.frame)
  glide = null
  delete document.documentElement.dataset.gliding
}

// Whoever takes hold of the page is in charge of it.
addEventListener("wheel", stop, { passive: true })
addEventListener("touchmove", stop, { passive: true })
