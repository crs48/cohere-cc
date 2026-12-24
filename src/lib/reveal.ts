import type { Choice } from "../../shared/protocol.ts"
import type { View } from "../sync/store.ts"
import { isRoomy, isWide } from "./cursor"
import { between, type Feel, isCalm, isMoving, lasts, play, still } from "./motion"
import { shares } from "./numbers"

/**
 * How three buttons turn into a result. Their boxes roll up into the bar, their words slide into
 * place below it, and the numbers count up beside them. Nothing disappears and nothing comes out
 * of nowhere, so you see at once which part of the bar is which answer, and which one is yours.
 */
/** From left to right, in the order of the keys A, S and D. */
export const SIDES = ["agree", "pass", "disagree"] as const
export type Side = (typeof SIDES)[number]
export const choiceOf = (side: Side): Choice => (side === "agree" ? 1 : side === "pass" ? 0 : -1)
/** The place of an answer among the three. */
export const placeAmong = (choice: Choice): number => 1 - choice

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface Look {
  open: boolean
  view: View
}

/** What the answers of a question looked like when they were last drawn. */
const looks = new WeakMap<HTMLElement, Look>()

/** What is known about the next change before it is drawn. */
interface Cue {
  /** Seconds to wait before the buttons of the next question come up. */
  delay: number
  /** The button that comes up first: the one your finger is on already. */
  first: number
  feel: Feel
  /** The buttons come and go with the mouse, or with a key that somebody holds down. */
  hover: boolean
  instant: boolean
  pressed: Pressed | null
}
interface Pressed {
  block: HTMLElement
  side: number
  /** Only if there was anything to be seen of them. */
  boxes: Box[] | null
  words: Box[]
  marks: Box[]
  /** How large the words were, in pixels. */
  size: number
}
const NOTHING: Cue = { delay: 0, first: 1, feel: "glide", hover: false, instant: false, pressed: null }
let cue = NOTHING

/** Draws a change that somebody made here, with what is known about it. */
export function withCue(next: Partial<Cue>, draw: () => void): void {
  cue = { ...NOTHING, ...next }
  try {
    draw()
  } finally {
    cue = NOTHING
  }
}

/** Remembers where the buttons are, just before one of them turns into an answer. */
export function press(block: HTMLElement, side: number): Pressed {
  const from = origin(block)
  const boxes = (selector: string) => [...block.querySelectorAll(selector)].map((each) => boxOf(each, from))
  // A question that is not open has no buttons to be seen.
  const seen = block.dataset.open !== undefined
  const [words, marks, size] = [boxes(".word"), boxes(".mark"), sizeOf(block)]
  return { block, side, boxes: seen ? boxes(".answer") : null, words, marks, size }
}

/** Called whenever the answers of a question have been drawn, to show how they got there. */
export function perform(block: HTMLElement, look: Look): void {
  const last = looks.get(block)
  looks.set(block, look)
  if (!last || !isWhole(block)) return
  const answered = look.view.choice !== null
  if (answered && last.view.choice === null) reveal(block, look.view)
  else if (answered) adjust(block, last.view, look.view)
  else if (look.open && !last.open) enter(block)
  else if (!look.open && last.open) leave(block)
}

/** Extensions and translators change pages as they please. Then it is about to be drawn afresh, without any ado. */
const isWhole = (block: HTMLElement): boolean => block.querySelectorAll(".mark, .word").length === 2 * SIDES.length

/** Where a question is one line, the buttons take the place of what it says there otherwise. */
const instead = (block: HTMLElement): HTMLElement | null =>
  isWide() && !isRoomy() ? (block.closest(".question-row")?.querySelector<HTMLElement>(".meta") ?? null) : null

function enter(block: HTMLElement): void {
  // Somebody may come back before they are quite gone. Then they go on from there.
  const seen = isMoving(block) ? Number(getComputedStyle(block).opacity) : 0
  still(block)
  const label = instead(block)
  if (label) still(label)
  if (cue.instant) return
  const beside = isWide() && block.closest(".question-row")
  // It is gone at once, unless there is a moment to wait for the buttons.
  if (label && cue.delay > 0) {
    const frames = { opacity: (left: number) => left, visibility: () => "visible" }
    play(label, frames, "vanish", { delay: Math.max(0, cue.delay - 0.05) })
  }
  block.querySelectorAll<HTMLElement>(".answer").forEach((button, i) => {
    const delay = cue.delay + Math.abs(i - cue.first) * (cue.hover ? 0 : 0.03)
    // They unfold from the question as it makes room for them, or slide in where there is room already.
    const [x, y] = beside ? [8, 0] : [0, -10]
    const transform = (left: number) => `translate(${x * left}px, ${y * left}px) scale(${1 - left * 0.04})`
    play(button, { opacity: (left) => 1 - left, transform }, cue.feel, { delay, from: 1 - seen })
  })
}

function leave(block: HTMLElement): void {
  if (cue.instant) {
    for (const button of block.querySelectorAll(".answer")) still(button)
    return
  }
  play(block, { opacity: (left) => left }, isWide() ? "vanish" : "swift")
  const meta = instead(block)
  if (meta) play(meta, { opacity: (left) => 1 - left }, "swift", { delay: 0.08 })
}

/** The numbers count while they come into view. */
const COUNTING = 0.06

function reveal(block: HTMLElement, view: View): void {
  if (isCalm()) {
    play(block, { opacity: (left) => 1 - left }, "swift")
    return
  }
  const pressed = cue.pressed?.block === block ? cue.pressed : null
  const { width, height } = block.getBoundingClientRect()
  const from = origin(block)
  const at = boxOf(block, from)
  const here = ({ left, top, right, bottom }: Box): Box => ({
    left: left - at.left,
    top: top - at.top,
    right: right - at.left,
    bottom: bottom - at.top,
  })

  const parts = [...block.querySelectorAll<HTMLElement>(".part")]
  const thick = parts[0]!.offsetHeight
  const boxes = pressed?.boxes?.map(here)
  const tall = Math.max(height, ...(boxes ?? []).map((box) => box.bottom))
  // Without buttons to start from, the bar comes from the side where you saw your answer come up.
  const edge = pressed && SIDES[pressed.side] === "disagree" ? width : 0
  segments(view).forEach((segment, i) => {
    const part = parts[i]!
    const to = { ...inPixels(segment, width), top: 0, bottom: thick }
    const start = boxes?.[i] ?? { left: edge, right: edge, top: 0, bottom: thick }
    const radius = boxes ? 10 : thick / 2
    part.style.height = `${tall}px`
    // The other two stay pale for as long as there are words on them.
    const opacity = (left: number) => (pressed?.side === i || !boxes ? 1 : 0.18 + 0.82 * (1 - left) ** 2)
    // They roll up first and spread out then, so that none of them passes over the words of another.
    const clipPath = (left: number) => {
      const [across, down] = boxes ? [1 - (1 - left) ** 1.7, left ** 1.8] : [left, left]
      return inset(start, to, across, down, width, tall, between(radius, thick / 2, down))
    }
    play(part, { clipPath, opacity }, "glide")
    setTimeout(() => part.style.removeProperty("height"), lasts("glide"))
  })

  // Everything is measured before anything moves.
  const buttons = [...block.querySelectorAll<HTMLElement>(".answer")].map((button) => {
    const [word, mark] = [button.querySelector<HTMLElement>(".word")!, button.querySelector<HTMLElement>(".mark")!]
    return { button, word, mark, share: button.querySelector<HTMLElement>(".share")! }
  })
  const [words, marks] = [buttons.map(({ word }) => boxOf(word, from)), buttons.map(({ mark }) => boxOf(mark, from))]
  const larger = pressed ? pressed.size / sizeOf(block) : 1
  const { side } = pressed ?? {}
  if (boxes) {
    const pairs = [
      { original: buttons[side!]!.mark, was: here(pressed!.marks[side!]!), is: here(marks[side!]!), larger: 1 },
      { original: buttons[side!]!.word, was: here(pressed!.words[side!]!), is: here(words[side!]!), larger },
    ]
    invert(parts[side!]!, pairs, pressed!.size)
  }
  buttons.forEach(({ button, word, mark, share }, i) => {
    if (boxes) {
      const [x, y] = slide(word, pressed!.words[i]!, words[i]!, larger)
      // The number follows right behind the sign, and the word uncovers it as it makes room.
      const along = pressed!.marks[i]!.right - marks[i]!.right
      const uncovered = {
        transform: (left: number) => `translate(${along * left}px, ${y * left}px)`,
        clipPath: (left: number) => `inset(0px ${Math.max(0, along - x) * left}px 0px 0px)`,
      }
      play(share, uncovered, "glide")
      slide(mark, pressed!.marks[i]!, marks[i]!, 1)
      const [glyph, dot] = mark.children as unknown as [HTMLElement, HTMLElement]
      play(glyph, { opacity: (left) => left, transform: (left) => `scale(${0.4 + 0.6 * left})` }, "swift")
      play(dot, { opacity: (left) => 1 - left, transform: (left) => `scale(${1 + left})` }, "swift")
    } else {
      play(button, { opacity: (left) => 1 - left }, "glide", { delay: 0.06 })
    }
    roll(share, null, shares(view)[SIDES[i]!], COUNTING)
  })
}

/**
 * On its own colour, the word you pressed is white. A white copy of it lies on the box and is cut
 * off with it, so that word and box change places exactly along the edge.
 */
function invert(
  part: HTMLElement,
  pairs: { original: HTMLElement; was: Box; is: Box; larger: number }[],
  size: number,
): void {
  const copies = pairs.map(({ original, was, is, larger }) => {
    const copy = original.cloneNode(true) as HTMLElement
    const [x, y] = [is.left - was.left, is.top - was.top]
    copy.classList.add("copy")
    copy.style.left = `${was.left}px`
    copy.style.top = `${was.top}px`
    copy.style.fontSize = `${size}px`
    const transform = (left: number) =>
      `translate(${x * (1 - left)}px, ${y * (1 - left)}px) scale(${between(1, 1 / larger, left)})`
    play(copy, { transform }, "glide")
    return copy
  })
  part.append(...copies)
  part.style.zIndex = "1"
  setTimeout(() => {
    for (const copy of copies) copy.remove()
    part.style.removeProperty("z-index")
  }, lasts("glide"))
}

/** Somebody else has answered, or you have changed your mind. */
function adjust(block: HTMLElement, last: View, view: View): void {
  if (SIDES.every((side) => last[side] === view[side])) return
  const { width } = block.getBoundingClientRect()
  const parts = [...block.querySelectorAll<HTMLElement>(".part")]
  const thick = parts[0]!.offsetHeight
  const [then, now] = [segments(last), segments(view)].map((all) =>
    all.map((each) => ({ ...inPixels(each, width), top: 0, bottom: thick })),
  )
  parts.forEach((part, i) => {
    const clipPath = (left: number) => inset(then![i]!, now![i]!, left, left, width, thick, thick / 2)
    play(part, { clipPath }, "glide")
  })
  const [before, after] = [shares(last), shares(view)]
  block.querySelectorAll<HTMLElement>(".share").forEach((share, i) => {
    const side = SIDES[i]!
    if (before[side] !== after[side]) roll(share, before[side], after[side], 0)
  })
}

/** Where each part of the bar begins and ends, from 0 to 1. Even one answer among thousands can be seen. */
export function segments(view: View): { from: number; to: number }[] {
  const sizes = SIDES.map((side) => (view[side] === 0 ? 0 : Math.max(0.022, view[side] / view.total)))
  const sum = sizes.reduce((all, size) => all + size, 0) || 1
  let at = 0
  return sizes.map((size) => {
    const from = at
    at = Math.min(1, at + size / sum)
    return { from, to: at }
  })
}

/** Between two parts there is a gap of two pixels, but not before the first or after the last. */
const gapAfter = (from: number) => (from > 0.001 ? 1 : 0)
const gapBefore = (to: number) => (to < 0.999 ? 1 : 0)
function inPixels({ from, to }: { from: number; to: number }, width: number): { left: number; right: number } {
  if (from === to) return { left: from * width, right: from * width }
  return { left: from * width + gapAfter(from), right: to * width - gapBefore(to) }
}
/** The same for the style sheet, which does not know how wide the bar is. */
export function clipOf({ from, to }: { from: number; to: number }): string {
  if (from === to) return "inset(0 100% 0 0)"
  const [left, right] = [`calc(${from * 100}% + ${gapAfter(from)}px)`, `calc(${100 - to * 100}% + ${gapBefore(to)}px)`]
  return `inset(0 ${right} 0 ${left} round 99px)`
}

/** What is seen of an element on its way from one box to another, of which so much is left to go across and down. */
function inset(from: Box, to: Box, across: number, down: number, width: number, height: number, round: number): string {
  const [left, right] = [between(from.left, to.left, across), between(from.right, to.right, across)]
  const [top, bottom] = [between(from.top, to.top, down), between(from.bottom, to.bottom, down)]
  return `inset(${top}px ${width - right}px ${height - bottom}px ${left}px round ${round}px)`
}

/** Everything is measured from the corner of its question, which may be on its way somewhere itself. */
const origin = (block: HTMLElement): DOMRect => (block.closest(".face") ?? block.parentElement!).getBoundingClientRect()
function boxOf(element: Element, from: DOMRect): Box {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { left: left - from.left, top: top - from.top, right: right - from.left, bottom: bottom - from.top }
}

/** How large the words on the buttons are, in pixels. */
const sizeOf = (block: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(block.querySelector(".word")!).fontSize)

/** Shows an element on its way from where it was, and from how much larger it was there. Says how far that is. */
function slide(element: HTMLElement, then: Box, now: Box, larger: number): [number, number] {
  const [x, y] = [then.left - now.left, then.top - now.top]
  const transform = (left: number) => `translate(${x * left}px, ${y * left}px) scale(${between(larger, 1, left)})`
  play(element, { transform }, "glide")
  return [x, y]
}

/** How far each wheel turns: the last ones so fast that nobody takes what they say on the way for the result. */
const TURNS = [3, 7, 9]

/**
 * Counts up to a number, or from one to another, like the wheels of an old counter. The number
 * itself is there all along.
 */
export function roll(share: HTMLElement, from: number | null, to: number, delay: number): void {
  const wheels = share.querySelector<HTMLElement>(".roll")!
  if (isCalm()) return
  const digits = [...String(to)]
  const before = from === null ? null : String(from).padStart(digits.length, "0").slice(-digits.length)
  const up = from === null || to >= from
  wheels.replaceChildren(
    ...digits.map((each, i) => {
      const digit = Number(each)
      const way = [
        before ? Number(before[i]) : i === 0 ? Math.max(0, digit - TURNS[0]!) : (digit + 10 - TURNS[i]!) % 10,
      ]
      while (way.at(-1) !== digit) way.push((way.at(-1)! + (up ? 1 : 9)) % 10)
      const wheel = document.createElement("span")
      wheel.textContent = way.join("\n")
      const far = ((way.length - 1) / way.length) * 100
      play(wheel, { transform: (left) => `translateY(${far * left}%)` }, "glide", { delay: delay + i * 0.03 })
      return wheel
    }),
  )
  share.dataset.rolling = ""
  const maskSize = (left: number) => `100% ${200 - 100 * Math.min(1, left * 5)}%`
  play(wheels, { maskSize, webkitMaskSize: maskSize }, "glide", { delay })
  const token = wheels.firstChild
  setTimeout(
    () => {
      // By then it may be counting again.
      if (wheels.firstChild !== token) return
      wheels.replaceChildren()
      delete share.dataset.rolling
    },
    (delay + digits.length * 0.03) * 1000 + lasts("glide"),
  )
}
