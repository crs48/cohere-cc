import { useLayoutEffect, useRef } from "react"
import { engine, store } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"
import { cursor, isWide, lastInput } from "./cursor"
import { rearrange } from "./glide"
import type { Feel } from "./motion"
import { placeAmong, press, withCue } from "./reveal"
import { autoAdvance } from "./settings"

/** You see your answer land before the list moves off with it. */
const LANDING = 0.07

/** Every question on the page, in order. */
export const questions = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-question]")]
export const placeOf = (id: string): HTMLElement | null => document.querySelector(`[data-question="${id}"]`)
export const idOf = (place: HTMLElement): string => place.dataset.question!
export const isOpen = (place: HTMLElement): boolean => place.dataset.answered === undefined
const answersOf = (place: HTMLElement): HTMLElement => place.querySelector<HTMLElement>(".answers")!

/** The next question that is still waiting for an answer. */
function nextOpen(place: HTMLElement): HTMLElement | undefined {
  const all = questions()
  return all.slice(all.indexOf(place) + 1).find(isOpen)
}

/** The part of the screen where questions can be seen: below the toolbar, above the tabs. */
export function inSight(): { top: number; bottom: number } {
  const toolbar = document.querySelector<HTMLElement>("[data-toolbar]")
  const tabs = document.querySelector("[data-tabs]")?.getBoundingClientRect()
  const stuck = toolbar ? Number.parseFloat(getComputedStyle(toolbar).top) + toolbar.offsetHeight : isWide() ? 56 : 0
  return { top: stuck, bottom: tabs?.height ? tabs.top : innerHeight - (isWide() ? 8 : 0) }
}

/** The question you are on. If it is out of sight, the first one in view, best of all one that is waiting for an answer. */
export function onHand(): HTMLElement | null {
  const { top, bottom } = inSight()
  // At least half of it, or it is not what you are looking at.
  const isInView = (place: HTMLElement) => {
    const box = place.getBoundingClientRect()
    return (Math.min(box.bottom, bottom) - Math.max(box.top, top)) * 2 > Math.min(box.height, bottom - top)
  }
  const here = cursor.id === null ? null : placeOf(cursor.id)
  if (here && isInView(here)) return here
  const seen = questions().filter(isInView)
  return seen.find(isOpen) ?? seen[0] ?? null
}

/** The questions you have answered on this visit, for going back to one. */
const answered: string[] = []
export const lastAnswered = (): string | undefined => answered.findLast((id) => placeOf(id))

/** Answers a question. If it is the first time, you go on to the next one. */
export function answer(id: string, choice: Choice, { pulled = false } = {}): void {
  const here = placeOf(id)
  if (!here) return
  const first = isOpen(here)
  // On a page about one question you stay, to see what came of it.
  const inList = here.matches(".question-row")
  const next = first && inList ? nextOpen(here) : undefined
  const input = lastInput()
  if (first) navigator.vibrate?.(8)
  answered.splice(0, answered.length, ...answered.filter((each) => each !== id).slice(-50), id)

  const side = placeAmong(choice)
  const change = () => {
    engine.answer(id, choice)
    // With nothing left to answer, a finger is on nothing in particular, but the keys still have to be somewhere.
    if (first) cursor.set(next ? idOf(next) : input === "touch" && inList ? null : id)
  }
  const scroll = () => {
    // If something else had changed the page, it has just been drawn afresh, right where you were.
    if (!next?.isConnected) return 0
    if (!autoAdvance.get()) return input === "keys" ? toEdge(next) : 0
    return input === "keys" ? toKeys(next) : toThumb(here, next)
  }
  // If you have pulled it aside, you have seen where it lands already.
  const delay = first && !pulled ? LANDING : 0
  // Where every question is one line, only the highlight goes on to the next one, and it can be quick.
  const feel: Feel = isWide() ? "swift" : "glide"
  withCue({ delay: delay + 0.06, first: side, feel, pressed: press(answersOf(here), side) }, () =>
    rearrange(change, {
      feel,
      delay,
      scroll,
      guarded: first && input !== "keys" && !pulled,
      lens: here.querySelector(".lens"),
    }),
  )
  if (first && next && input === "keys") focusOn(next)
}

/** Opens the question under your finger, which then shows its answers. */
export function open(id: string): void {
  const here = placeOf(id)
  if (!here || cursor.id === id) return
  const { top } = here.getBoundingClientRect()
  withCue({ delay: 0.03 }, () =>
    rearrange(() => cursor.set(id), {
      feel: "glide",
      guarded: true,
      scroll() {
        // It stays under your finger, whatever closes above it, unless its answers would not be in view.
        const box = here.getBoundingClientRect()
        const { bottom } = inSight()
        return box.top - top + Math.max(0, top + box.height - bottom)
      },
    }),
  )
}

/** Goes to a question by keys. The highlight slides there, unless somebody holds the key down and is in a hurry. */
export function goTo(place: HTMLElement, { hurried = false, focus = true } = {}): void {
  const feel: Feel = "swift"
  withCue({ delay: 0, feel, instant: hurried }, () =>
    rearrange(() => cursor.set(idOf(place)), { feel, hurried, scroll: () => toKeys(place) }),
  )
  if (focus) focusOn(place)
}

/** Whoever goes by keys, or listens to the page, is where the highlight is. */
export function focusOn(place: HTMLElement): void {
  place.querySelector<HTMLElement>("h1, h3 a")?.focus({ preventScroll: true })
}

/** A page about one question is about that question. It only gives way as far as it has to. */
const toKeys = (place: HTMLElement): number =>
  document.querySelector("article[data-question]") ? toEdge(place) : toBand(place)

/** By keys, you walk down the page as far as this, and from there on the page comes to you. */
const BAND = { from: 0.28, to: 0.68 }
function toBand(place: HTMLElement): number {
  const { top, bottom } = inSight()
  const box = place.getBoundingClientRect()
  const [high, low] = [top + (bottom - top) * BAND.from, top + (bottom - top) * BAND.to]
  if (box.top < high) return box.top - high
  // A long question must not start above the top of the screen.
  return Math.max(0, Math.min(box.bottom - low, box.top - top))
}

/** Only as far as it takes to have all of it in view, and on a wide screen what comes after it as well. */
function toEdge(place: HTMLElement): number {
  const { top, bottom } = inSight()
  const box = place.getBoundingClientRect()
  const after = isWide() && place.matches(".question-row") ? box.height : 0
  return Math.min(Math.max(0, box.bottom + after - bottom), box.top - top)
}

/** Safari scrolls by whole pixels only. Without this, the small errors would add up. */
let thumb = 0

/**
 * How far to scroll so that the next question's buttons end up where your thumb is already. You
 * can go through dozens of questions without moving it. The first ones may be high up on the
 * page, and out of its reach: then the list stays, and you come down to where it is comfortable.
 */
function toThumb(here: HTMLElement, next: HTMLElement): number {
  // A result sits a little closer to its question than the buttons did, so the gap above them counts as well.
  const [then, now] = [here, next].map((place) => {
    const answers = answersOf(place)
    return answers.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(answers).marginTop)
  })
  const { top, bottom } = inSight()
  const line = lastInput() === "mouse" ? 0 : top + (bottom - top) * 0.56
  const y = Math.abs(then! - thumb) < 1 ? thumb : then!
  thumb = Math.max(y, Math.min(now!, line))
  // A long question must not start above the top of the screen.
  const furthest = next.getBoundingClientRect().top - top
  return Math.max(0, Math.min(now! - thumb, furthest))
}

/**
 * Puts you on the question you were on when you left this list, or on the first that is waiting for
 * you. Where the first one is what the list is about, that is the one, answered or not.
 */
export function useStart(list: string, ids: string[], { atFirst = false } = {}): void {
  const started = useRef<{ ids: string[]; tell: () => void }>(undefined)
  if (started.current?.ids !== ids) {
    const before = cursor.left(list)
    const isBack = typeof before === "string" && ids.includes(before)
    const first = (atFirst ? ids[0] : ids.find((id) => !store.votes.has(id))) ?? null
    const tell = cursor.start(list, isBack ? before : first)
    started.current = {
      ids,
      tell() {
        tell()
        // Whoever goes by keys, or listens to the page, is back there as well.
        const here = isBack && lastInput() === "keys" && document.activeElement === document.body && placeOf(before)
        if (here) focusOn(here)
      },
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for another list
  useLayoutEffect(() => started.current!.tell(), [ids])
}
