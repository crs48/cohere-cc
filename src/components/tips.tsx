import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Keys } from "@/components/kbd"
import { play, still } from "@/lib/motion"
import { told } from "@/lib/notice"
import { type Look, usePresence } from "@/lib/presence"
import { useSignal } from "@/lib/signal"

const LOOK: Look = {
  opacity: (out) => 1 - out,
  transform: (out) => `translateY(${out * -4}px) scale(${1 - out * 0.04})`,
}
/** A mouse that rests on a button for this long wants to know what it does. */
const REST_MS = 420
/** And whoever has just read what one of them does gets to know about the next one at once. */
const WARM_MS = 350
const MARGIN = 8
/** From a button to the one beside it, it goes along. Any further, in pixels, and it is another one. */
const BESIDE = 160

/**
 * What a button without words does, and the key that does the same. Any element can say so with
 * `data-tip` and `data-keys`, and with `data-tip-above` if there is something to read below it.
 * Once it has been used, it can say here what came of that (see `tell` in src/lib/notice.ts).
 */
export function Tips() {
  const [asked, setAsked] = useState<HTMLElement | null>(null)
  const news = useSignal(told)
  const tip = news ?? (asked && { by: asked, text: asked.dataset.tip!, keys: asked.dataset.keys?.split(" ") })
  const last = useRef<{ text: string; keys?: string[] | undefined } | null>(null)
  if (tip) last.current = tip
  const [anchor, text] = [tip?.by, tip?.text]
  const place = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const present = usePresence(tip !== null, card, LOOK)

  useEffect(() => {
    let on: HTMLElement | null = null
    let timer = 0
    let closed = Number.NEGATIVE_INFINITY
    const show = (next: HTMLElement | null) => {
      if (on && !next) closed = performance.now()
      on = next
      setAsked(next)
    }
    const over = ({ pointerType, buttons, target }: PointerEvent) => {
      // Whoever holds a button down is in the middle of something.
      if (pointerType !== "mouse" || buttons !== 0) return
      const next = (target as Element).closest<HTMLElement>("[data-tip]")
      clearTimeout(timer)
      if (next === on) return
      if (!next) show(null)
      else if (on || performance.now() - closed < WARM_MS) show(next)
      else timer = window.setTimeout(show, REST_MS, next)
    }
    // Whoever gets there by keys wants to know at once.
    const focus = ({ target }: FocusEvent) => {
      const next = (target as Element).closest<HTMLElement>("[data-tip]")
      if (next?.matches(":focus-visible")) show(next)
    }
    const away = () => {
      clearTimeout(timer)
      told.set(null)
      if (on) show(null)
      // Somebody who has pressed it knows what it does.
      closed = Number.NEGATIVE_INFINITY
    }
    // The mouse may have been waiting there since before this was loaded.
    const here = matchMedia("(hover: hover)").matches && document.querySelector<HTMLElement>("[data-tip]:hover")
    if (here) timer = window.setTimeout(show, REST_MS, here)
    const passive = { passive: true, capture: true }
    addEventListener("pointerover", over, passive)
    addEventListener("focusin", focus)
    document.documentElement.addEventListener("pointerleave", away)
    for (const type of ["pointerdown", "keydown", "scroll"]) addEventListener(type, away, passive)
    return () => {
      clearTimeout(timer)
      removeEventListener("pointerover", over, passive)
      removeEventListener("focusin", focus)
      document.documentElement.removeEventListener("pointerleave", away)
      for (const type of ["pointerdown", "keydown", "scroll"]) removeEventListener(type, away, passive)
    }
  }, [])

  const spot = useRef<{ left: number; top: number }>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: with other words, it is as wide as those
  useLayoutEffect(() => {
    if (!present) spot.current = null
    if (!anchor || !place.current) return
    const [at, { offsetWidth: width, offsetHeight: height }] = [anchor.getBoundingClientRect(), place.current]
    const left = Math.max(MARGIN, Math.min(at.left + (at.width - width) / 2, innerWidth - width - MARGIN))
    const isAbove = anchor.dataset.tipAbove !== undefined || at.bottom + 6 + height > innerHeight - MARGIN
    const top = isAbove ? at.top - 6 - height : at.bottom + 6
    const before = spot.current
    spot.current = { left, top }
    place.current.style.left = `${left}px`
    place.current.style.top = `${top}px`
    still(place.current)
    if (!before) return
    const [x, y] = [before.left - left, before.top - top]
    if (Math.hypot(x, y) < BESIDE)
      play(place.current, { transform: (left) => `translate(${x * left}px, ${y * left}px)` }, "swift")
    else if (card.current) play(card.current, { opacity: LOOK.opacity! }, "swift")
  }, [anchor, text, present])

  if (!present || !last.current) return null
  return (
    <div ref={place} aria-hidden className="pointer-events-none fixed z-60">
      <div
        ref={card}
        className="floating flex min-h-7 w-max max-w-72 origin-top items-center gap-2 rounded-md px-2 py-1 text-xs font-medium text-pretty"
      >
        <span>{last.current.text}</span>
        {last.current.keys && <Keys of={last.current.keys} />}
      </div>
    </div>
  )
}
