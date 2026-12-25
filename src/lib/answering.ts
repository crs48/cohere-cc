import { useLayoutEffect, useRef } from "react"
import { engine, store } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"
import type { Marks } from "../sync/store.ts"
import { cursor, isWide, lastInput } from "./cursor"
import { isOnItsWay, rearrange } from "./glide"
import { type Feel, play } from "./motion"
import { say } from "./notice"
import { percent, shares } from "./numbers"
import { article, depthOf, listEnd, placeOf, tabs, toolbar } from "./parts"
import { again, linger, placeAmong, press, SIDES, type Side, settledAlready, withCue } from "./reveal"
import { autoAdvance } from "./settings"
import { asking, type Waiting } from "./signin"

/** You see your answer land before the list moves off with it, unless you are in a hurry. */
const LANDING = 0.07
/** Whoever answers again this soon is, and the list keeps up with them. In milliseconds. */
const HURRIED = 650
let lastAt = Number.NEGATIVE_INFINITY

/** Every question on the page, in order. */
export const questions = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-question]")]
export const idOf = (place: HTMLElement): string => place.dataset.question!
export const isOpen = (place: HTMLElement): boolean => place.dataset.answered === undefined
const answersOf = (place: HTMLElement): HTMLElement => place.querySelector<HTMLElement>(".answers")!

/** The next question in the list that is still waiting for an answer. */
function nextOpen(row: HTMLElement): HTMLElement | undefined {
  let next = row.nextElementSibling as HTMLElement | null
  while (next && !isOpen(next)) next = next.nextElementSibling as HTMLElement | null
  return next ?? undefined
}

/** The part of the screen where questions can be seen: below the toolbar, above the tabs. */
export function inSight(): { top: number; bottom: number } {
  const [above, below] = [toolbar(), tabs()?.getBoundingClientRect()]
  const stuck = above ? Number.parseFloat(getComputedStyle(above).top) + above.offsetHeight : isWide() ? 56 : 0
  return { top: stuck, bottom: below?.height ? below.top : innerHeight - (isWide() ? 8 : 0) }
}

/** Where a question is on the screen once it has got there. Whoever is quick answers it while it is still on its way. */
const whereItGoes = (place: HTMLElement): { top: number; height: number } => ({
  top: depthOf(place) - scrollY,
  height: place.offsetHeight,
})

/** The question you are on. If it is out of sight, the first one in view, best of all one that is waiting for an answer. */
export function onHand(): HTMLElement | null {
  const { top, bottom } = inSight()
  // At least half of it, or it is not what you are looking at.
  const isInView = (place: HTMLElement) => {
    const box = whereItGoes(place)
    const seen = Math.min(box.top + box.height, bottom) - Math.max(box.top, top)
    return seen * 2 > Math.min(box.height, bottom - top)
  }
  const here = cursor.id === null ? null : placeOf(cursor.id)
  if (here && isInView(here)) return here
  const seen = questions().filter(isInView)
  return seen.find(isOpen) ?? seen[0] ?? null
}

/**
 * The button that a finger meant which came down here. It may have come down a little beside it,
 * or the list was still on its way, and the finger was where the button is going to be.
 */
export function meantBy(place: HTMLElement, { clientX: x, clientY: y }: { clientX: number; clientY: number }) {
  if (!isOpen(place) || idOf(place) !== cursor.id) return null
  const block = answersOf(place)
  const [card, answers] = [place.getBoundingClientRect(), block.getBoundingClientRect()]
  const top = answers.top - Number.parseFloat(getComputedStyle(block).marginTop)
  const left = answers.left - 12
  const isAmong = (y: number) => y >= top && y <= card.bottom && x >= left && x <= card.right
  if (!isAmong(y) && !isAmong(y + card.top - whereItGoes(place).top)) return null
  const away = [...block.querySelectorAll(".answer")].map((button) => {
    const box = button.getBoundingClientRect()
    return Math.max(box.left - x, x - box.right)
  })
  return SIDES[away.indexOf(Math.min(...away))] ?? null
}

/** For what arrives by itself. Whatever makes room for it, the question you are looking at stays where it is. */
export function inPlace(change: () => void): void {
  const here = onHand()
  const before = here && whereItGoes(here).top
  const scroll = () => (here?.isConnected ? whereItGoes(here).top - before! : 0)
  rearrange(change, { feel: "glide", scroll })
}

/** The questions you have answered on this visit, the last one at the end, for going back to one. */
const answered: string[] = []
/** The one you have answered last on this page. If you are on one of them, it is the one before that. */
export function lastAnswered(): string | undefined {
  const here = cursor.id === null ? -1 : answered.indexOf(cursor.id)
  return answered.slice(0, here < 0 ? undefined : here).findLast((id) => placeOf(id))
}
/** When you gave your first answer to a question. Changing it later is no reason to move on. */
const firsts = new Map<string, number>()
/** What you had said about them before you answered them on this visit. Mostly nothing. */
const former = new Map<string, Choice | null>()
const without = (id: string) => answered.splice(0, answered.length, ...answered.filter((each) => each !== id))

/** What a list leads to once there is nothing left in it. */
export const wayOn = (): HTMLElement | null => listEnd()?.querySelector("a") ?? null

/** The server may have signed somebody out whose page this still is. What they do there does not count any more. */
export const isNobody = (): boolean => store.who === null || store.connection.signedOut

interface Given {
  /** The question has been pulled aside. */
  pulled?: boolean
  /** What came up beside it then, if that is to become a part of the result. */
  label?: HTMLElement | undefined
  /** What goes along with the answer right away. */
  marks?: Partial<Marks> | undefined
}

/** Answers a question. If it is the first time, you go on to the next one. Says how the list moves on. */
export function answer(id: string, choice: Choice, { pulled = false, label, marks = {} }: Given = {}): Feel {
  const here = placeOf(id)
  if (!here) return "glide"
  // An answer needs somebody whose answer it is.
  if (isNobody()) {
    asking.set({ answer: { id, choice, marks } })
    return "glide"
  }
  const side = placeAmong(choice)
  const first = isOpen(here)
  if (store.view(id).choice === choice) {
    engine.mark(id, marks)
    again(answersOf(here), side)
    say(resultOf(id, choice, marks))
    return "glide"
  }
  const isHurried = first && performance.now() - lastAt < HURRIED
  lastAt = performance.now()
  // On a page about one question you stay, to see what came of it.
  const inList = here.matches(".question-row")
  // Whoever does not want to move on stays to see what came of it here as well.
  const next = first && inList && autoAdvance.get() ? nextOpen(here) : undefined
  const input = lastInput()
  if (first) navigator.vibrate?.(8)
  without(id)
  answered.splice(0, answered.length, ...answered.slice(-50), id)
  former.set(id, store.view(id).choice)
  // With nothing left to answer, the keys go on to what comes after the list, and a finger is on nothing in particular.
  const goesOn = input === "keys" && autoAdvance.get() && wayOn() !== null
  const isOver = first && inList && !next && (goesOn || input === "touch")

  const change = () => {
    engine.answer(id, choice)
    engine.mark(id, marks)
    setLatest(here)
    if (first) firsts.set(id, Date.now())
    if (first) cursor.set(next ? idOf(next) : isOver ? null : id)
  }
  const scroll = () => {
    const last = listEnd()?.lastElementChild
    const way = listEnd()?.querySelector<HTMLElement>("[data-goes-on]")
    if (first && inList && !next && last && autoAdvance.get())
      return input === "touch" && way ? wayToThumb(here, way) : toEnd(here, last)
    // If something else had changed the page, it has just been drawn afresh, right where you were.
    if (!next?.isConnected) return 0
    return input === "keys" ? toKeys(next, true) : toThumb(here, next)
  }
  // If you have pulled it aside, you have seen where it lands already. And a list that is on its way does not stop for it.
  const delay = first && !pulled && !isHurried && !isOnItsWay() ? LANDING : 0
  // Where every question is one line, only the highlight goes on to the next one, and it can be quick.
  const feel: Feel = isWide() || isHurried ? "swift" : "glide"
  // Whoever changes an answer stays where they are, and so does the highlight.
  const lens = first ? here.querySelector(".lens") : undefined
  withCue({ delay: delay + 0.06, first: side, feel, pressed: press(answersOf(here), side, label) }, () =>
    rearrange(change, {
      feel,
      delay,
      scroll,
      guarded: first && input !== "keys" && !pulled,
      ...(pulled ? { aside: here.querySelector<HTMLElement>(".lens") } : { lens }),
    }),
  )
  if (first && input === "keys") {
    if (next) focusOn(next)
    else if (isOver) wayOn()!.focus({ preventScroll: true })
  }
  say(resultOf(id, choice, marks))
  return feel
}

/**
 * The question you have answered last. More can be said about it, and with a mouse or the keys the signs for that
 * are only to be seen there, and on the question you are on.
 */
let latest: HTMLElement | null = null
function setLatest(place: HTMLElement): void {
  latest?.removeAttribute("data-latest")
  latest = place
  place.dataset.latest = ""
}

const SAID: Record<Side, string> = { agree: "Agreed", pass: "Passed", disagree: "Disagreed" }

/** What came with an answer, in words that go on from there. */
export const alongWith = (marks: Partial<Marks> = {}): string =>
  marks.care ? ", and you care a lot" : marks.revisit ? ", to revisit later" : ""

/** What everybody else can see, in words. */
function resultOf(id: string, choice: Choice, marks: Partial<Marks>): string {
  const view = store.view(id)
  const said = `${SAID[SIDES[placeAmong(choice)]!]}${alongWith(marks)}`
  if (view.total <= 1) return `${said}. You’re the first to answer.`
  const { agree, pass, disagree } = shares(view)
  return `${said}. ${percent(agree)} agree, ${percent(pass)} pass, ${percent(disagree)} disagree.`
}

/** It is as if you had never answered this. The question is open again, and you are on it. */
export function takeBack(id: string): void {
  const here = placeOf(id)
  if (!here || store.view(id).choice === null) return
  if (isNobody()) {
    asking.set({})
    return
  }
  without(id)
  firsts.delete(id)
  const change = () => {
    engine.takeBack(id)
    cursor.set(id)
  }
  const isByKeys = lastInput() === "keys"
  // What you have pressed may be about to go.
  const stays = isByKeys || here.contains(document.activeElement)
  const title = here.querySelector<HTMLElement>("h3")
  const before = title?.offsetTop ?? 0
  for (const part of here.querySelectorAll<HTMLElement>(".answers, [data-result]")) linger(part)
  withCue({ feel: "swift" }, () =>
    rearrange(change, { feel: "swift", scroll: () => (isByKeys ? toKeys(here, false) : 0) }),
  )
  // On a wide screen it had moved up a little, for the line about the people around you.
  if (title && title.offsetTop !== before) {
    const down = { transform: (left: number) => `translateY(${left}px)` }
    play(title, down, "swift", { from: before - title.offsetTop })
  }
  if (stays) focusOn(here)
  say("Your answer is taken back.")
}

/** The last answer you have given here, or the one you are on, if you have given that on this visit as well. */
export const lastGiven = (): string | undefined =>
  cursor.id !== null && answered.includes(cursor.id) && placeOf(cursor.id) ? cursor.id : lastAnswered()

/** Undoes that. If you had only changed your mind, it is what it was before. */
export function undo(): boolean {
  const id = lastGiven()
  if (!id) return false
  const before = former.get(id) ?? null
  if (before === null) {
    takeBack(id)
    return true
  }
  if (cursor.id !== id) goTo(placeOf(id)!)
  answer(id, before)
  without(id)
  return true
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

/**
 * Goes to a question by keys. The highlight slides there, unless somebody holds the key down and is
 * in a hurry. If they had scrolled away, it only comes up on what they see, and the page `stays`.
 */
export function goTo(place: HTMLElement, { hurried = false, focus = true, stays = false } = {}): void {
  const feel: Feel = "swift"
  const last = cursor.id === null ? null : placeOf(cursor.id)
  const isBelow = !last || (last.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING) > 0
  const scroll = () => (stays ? toEdge(place) : toKeys(place, isBelow))
  withCue({ delay: 0, feel, instant: hurried }, () =>
    rearrange(() => cursor.set(idOf(place)), { feel, hurried, scroll }),
  )
  if (focus) focusOn(place)
}

/** After the last question comes what you can do next. The highlight has nowhere to go, so the focus says where you are. */
export function goToEnd(): void {
  const [here, last] = [cursor.id === null ? null : placeOf(cursor.id), listEnd()?.lastElementChild]
  const scroll = () => (here && last ? toEnd(here, last) : 0)
  withCue({ delay: 0, feel: "swift" }, () => rearrange(() => cursor.set(null), { feel: "swift", scroll }))
  wayOn()?.focus({ preventScroll: true })
}

/** Whoever goes by keys, or listens to the page, is where the highlight is. */
export function focusOn(place: HTMLElement): void {
  place.querySelector<HTMLElement>("h1, h3 a")?.focus({ preventScroll: true })
}

/** A page about one question is about that question. It only gives way as far as it has to. */
const toKeys = (place: HTMLElement, isBelow: boolean): number => (article() ? toEdge(place) : toBand(place, isBelow))

/**
 * By keys, you walk down the page as far as this, or up, and from there on the page comes to you.
 * It never goes the other way, but all of the question has to be in view.
 */
const BAND = { from: 0.28, to: 0.68 }
function toBand(place: HTMLElement, isBelow: boolean): number {
  const { top, bottom } = inSight()
  const box = place.getBoundingClientRect()
  const [high, low] = [top + (bottom - top) * BAND.from, top + (bottom - top) * BAND.to]
  return isBelow
    ? Math.min(Math.max(0, box.bottom - low), box.top - top)
    : Math.max(Math.min(0, box.top - high), box.bottom - bottom)
}

/** After the last question comes what you can do next, and that wants to be seen as well. */
function toEnd(here: HTMLElement, last: Element): number {
  const { top, bottom } = inSight()
  const beyond = last.getBoundingClientRect().bottom + 24 - bottom
  return Math.max(0, Math.min(beyond, here.getBoundingClientRect().top - top))
}

/** What comes next is where your thumb is already, as every question before it was. The page gets as long as that takes. */
function wayToThumb(here: HTMLElement, way: HTMLElement): number {
  const { top } = inSight()
  const [answers, box] = [answersOf(here).getBoundingClientRect(), way.getBoundingClientRect()]
  // But what came of the last one has to stay in view.
  const distance = Math.max(0, Math.min(box.top - answers.top, answers.top - top - 24))
  const end = listEnd()!
  const missing = scrollY + distance + innerHeight - document.documentElement.scrollHeight
  if (missing > 0) end.style.minHeight = `${end.offsetHeight + missing}px`
  return distance
}

/** Only as far as it takes to have all of it in view, and on a wide screen what comes after it as well. */
function toEdge(place: HTMLElement): number {
  const { top, bottom } = inSight()
  const box = place.getBoundingClientRect()
  const after = isWide() && place.matches(".question-row") ? box.height : 0
  const distance = Math.min(Math.max(0, box.bottom + after - bottom), box.top - top)
  // What a page is about is there as a whole, or not at all. Half of its words would look like a mistake.
  const heading = article()?.querySelector("h1")?.getBoundingClientRect()
  const isCut = heading && distance > 0 && heading.top - distance < top && heading.bottom - distance > top
  return isCut ? Math.min(heading.bottom - top, box.top - top) : distance
}

/** Safari scrolls by whole pixels only. Without this, the small errors would add up. */
let thumb = 0

/**
 * How far to scroll so that the next question's buttons end up where your thumb is already. You
 * can go through dozens of questions without moving it, from the very first one on.
 */
function toThumb(here: HTMLElement, next: HTMLElement): number {
  const [then, now] = [here, next].map(buttonsAt)
  const { top, bottom } = inSight()
  const box = next.getBoundingClientRect()
  const wanted = now! - (Math.abs(then! - thumb) < 1 ? thumb : then!)
  // What came of the last one stays in view, however high up your thumb is, and the next one does not start above
  // the top of the screen. But where there is not room for everything, as with very large text, its answers come first.
  const distance = Math.max(0, box.bottom - bottom, Math.min(wanted, box.top - top, then! - top))
  thumb = now! - distance
  return distance
}

/** Where the buttons of a question are, or were until its results took their place. */
function buttonsAt(place: HTMLElement): number {
  const box = place.getBoundingClientRect()
  // On one line with their question, they are in the middle of it.
  if (isWide()) return box.top + box.height / 2
  // A result sits a little closer to its question than they did, so the gap above it counts as well.
  const answers = answersOf(place)
  return answers.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(answers).marginTop)
}

/** What somebody has tapped before they went to sign in. They are put back on that question, and see it land. */
let kept: Waiting | null = null
/** They have to see first where they are, in milliseconds. */
const ARRIVED = 480
/** If the question does not show up on this page within this time, it counts all the same. */
const PATIENCE = 5_000

export function landLater(answer: Waiting): void {
  kept = answer
  // Whatever becomes of this page, the answer is not lost with it.
  addEventListener("pagehide", land, { once: true })
  setTimeout(land, PATIENCE)
}

/** The question somebody has to be put back on, as long as they have not been. */
export const broughtBack = (): string | null => kept?.id ?? null

function land(): void {
  if (!kept) return
  const { id, choice, marks } = kept
  kept = null
  answerAnywhere(id, choice, marks)
}

/** The question may have gone from this page in the meantime. The answer counts all the same. */
export function answerAnywhere(id: string, choice: Choice, marks: Partial<Marks> = {}): void {
  if (placeOf(id)) {
    answer(id, choice, { marks })
    return
  }
  engine.answer(id, choice)
  engine.mark(id, marks)
}

/** Not at the edge of the screen, so that there is something to see before it and after it. */
function bringIntoView(place: HTMLElement | null): void {
  if (!place) return
  const { top, bottom } = inSight()
  const box = place.getBoundingClientRect()
  if (box.bottom > top + (bottom - top) * BAND.to) scrollBy(0, box.top - top - (bottom - top) * BAND.from)
}

/** You have answered the question you left the list for. This is that one, until the list has moved on from it. */
let done: string | null = null

/**
 * Puts you on the question you were on when you left this list, or on the first that is waiting for
 * you. Where the first one is what the list is about, that is the one, answered or not.
 */
export function useStart(list: string, ids: string[], { atFirst = false } = {}): void {
  const started = useRef<{ ids: string[]; tell: () => void }>(undefined)
  if (started.current?.ids !== ids) {
    const left = cursor.left(list)
    const { id: before = null, at = 0 } = left ?? {}
    const isBack = before !== null && ids.includes(before)
    const isWaiting = (id: string) => !store.isAnswered(id)
    // Whoever has answered it on its own page goes on from there, as they would have here.
    const isDone = isBack && autoAdvance.get() && (firsts.get(before) ?? 0) > at
    const next = isDone ? (ids.slice(ids.indexOf(before) + 1).find(isWaiting) ?? before) : before
    const first = (atFirst ? ids[0] : ids.find(isWaiting)) ?? null
    const brought = kept && ids.includes(kept.id) ? kept.id : null
    const tell = cursor.start(list, brought ?? (isBack ? next : first))
    started.current = {
      ids,
      tell() {
        done = isDone && next !== before ? before : null
        settledAlready(tell)
        if (brought) {
          // Once the page is where it begins, and before anybody has seen it there.
          queueMicrotask(() => bringIntoView(placeOf(brought)))
          setTimeout(land, ARRIVED)
        }
        // Whoever goes by keys, or listens to the page, is back there as well.
        const isFree = document.activeElement?.matches("body, main") ?? true
        if (lastInput() !== "keys" || !isFree) return
        const here = isBack && placeOf(next!)
        if (here) focusOn(here)
        // With nothing left to answer, they were on what comes after the list.
        else if (left && first === null) wayOn()?.focus({ preventScroll: true })
      },
    }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for another list
  useLayoutEffect(() => started.current!.tell(), [ids])
}

/** Once a list is where you left it, it goes on to the next question, if you have answered the last one elsewhere. */
export function goOn(): void {
  const [here, next] = [done === null ? null : placeOf(done), cursor.id === null ? null : placeOf(cursor.id)]
  done = null
  if (!here || !next) return
  scrollBy(0, lastInput() === "keys" || isWide() ? toEdge(next) : toThumb(here, next))
}
