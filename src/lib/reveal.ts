import type { Choice } from "../../shared/protocol.ts"
import type { View } from "../sync/store.ts"
import { isWide } from "./cursor"
import { between, type Feel, isCalm, isMoving, lasts, play, still } from "./motion"
import { shares, written } from "./numbers"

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
  /** The button that comes up first: the one your finger is on already. Without one, they come all at once. */
  first: number | null
  feel: Feel
  /** Somebody holds a key down. */
  instant: boolean
  pressed: Pressed | null
}
interface Pressed {
  block: HTMLElement
  side: number
  /** One for each answer, if there was anything to be seen of it. */
  starts: (Start | null)[]
  /** The button that says the same as what has been pulled out beside the question. */
  spare: Start | null
}
/** Where an answer was to be seen, just before it became a part of the result. */
interface Start {
  box: Box
  /** How round the corners of that were, in pixels. */
  round: number
  word: Box
  mark: Box
  /** How large its letters were, in pixels. */
  size: number
}
const NOTHING: Cue = { delay: 0, first: null, feel: "glide", instant: false, pressed: null }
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

/** For a list that is new: nobody has seen its questions open or closed, so they just are what they are. */
export function settledAlready(change: () => void): void {
  const still = { ...NOTHING, instant: true }
  cue = still
  change()
  // The page is drawn right after this, but not before it.
  queueMicrotask(() => {
    if (cue === still) cue = NOTHING
  })
}

/**
 * Remembers where the buttons are, just before one of them turns into an answer. If the question has
 * been pulled aside, the answer is on the `label` beside it. The question goes back to its place then,
 * but its answers go straight to theirs, so they are measured from there.
 */
export function press(block: HTMLElement, side: number, label?: HTMLElement): Pressed {
  const from = label ? block.closest(".question-row")!.getBoundingClientRect() : origin(block)
  const startOf = (element: Element): Start => {
    const [word, mark] = [element.querySelector(".word")!, element.querySelector(".mark")!]
    const round = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius)
    return { box: boxOf(element, from), round, word: boxOf(word, from), mark: boxOf(mark, from), size: sizeOf(word) }
  }
  // A question that is not open has no buttons to be seen.
  const isOpen = block.dataset.open !== undefined && isWhole(block)
  const starts = [...block.querySelectorAll(".answer")].map((button) => (isOpen ? startOf(button) : null))
  const spare = label ? starts[side]! : null
  if (label) starts[side] = startOf(label)
  return { block, side, starts, spare }
}

/** Called whenever the answers of a question have been drawn, to show how they got there. */
export function perform(block: HTMLElement, look: Look): void {
  const last = looks.get(block)
  looks.set(block, look)
  if (!last || !isWhole(block)) return
  const answered = look.view.choice !== null
  if (answered && last.view.choice === null) reveal(block, look.view)
  else if (answered) adjust(block, last.view, look.view)
  // The buttons come up as well where a result was until just now, because somebody has taken their answer back.
  else if (look.open && (!last.open || last.view.choice !== null)) enter(block)
  else if (!look.open && last.open) leave(block)
}

/** Extensions and translators change pages as they please. Then it is about to be drawn afresh, without any ado. */
const isWhole = (block: HTMLElement): boolean =>
  block.querySelectorAll(".answer > :is(.mark, .word)").length === 2 * SIDES.length

/** Where a question is one line, the buttons take the place of what it says there otherwise. */
const instead = (block: HTMLElement): HTMLElement | null =>
  isWide() ? (block.closest(".question-row")?.querySelector<HTMLElement>(".meta") ?? null) : null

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
  // They unfold from the question as it makes room for them, or slide in where there is room already.
  const [x, y] = beside ? [8, 0] : [0, -10]
  const transform = (left: number) => `translate(${x * left}px, ${y * left}px) scale(${1 - left * 0.04})`
  block.querySelectorAll<HTMLElement>(".answer").forEach((button, i) => {
    const [from, { delay, feel }] = [1 - seen, cue]
    play(button, { transform }, feel, { delay, from })
    // They stay in line with each other, but the one your finger is on can be seen first.
    const after = Math.abs(i - (cue.first ?? i)) * 0.03
    play(button, { opacity: (left) => 1 - left }, feel, { delay: delay + after, from })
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

/** The same answer once more changes nothing, but it has been heard. */
export function again(block: HTMLElement, side: number): void {
  if (isCalm()) return
  const button = block.querySelectorAll<HTMLElement>(".answer")[side]
  if (button) play(button, { transform: (left) => `translateY(${left * 2.5}px)` }, "pop")
}

/** There is nothing to go on to, so whatever you are on gives way a little and comes back. */
export function giveWay(place: HTMLElement, by: 1 | -1): void {
  const card = place.querySelector<HTMLElement>(".card") ?? place
  if (!isCalm()) play(card, { transform: (left) => `translateY(${left * by * 3}px)` }, "pop")
}

/** A result that is about to go stays for a moment and fades where it is, while the buttons come up in its place. */
export function linger(part: HTMLElement): void {
  const parent = part.offsetParent?.getBoundingClientRect()
  if (!parent) return
  const { left, top, width } = part.getBoundingClientRect()
  const ghost = part.cloneNode(true) as HTMLElement
  ghost.inert = true
  const [x, y] = [left - parent.left, top - parent.top]
  Object.assign(ghost.style, { position: "absolute", margin: 0, left: `${x}px`, top: `${y}px`, width: `${width}px` })
  part.after(ghost)
  play(ghost, { opacity: (left) => left }, "vanish", { leaves: true })
  setTimeout(() => ghost.remove(), lasts("vanish"))
}

/** The numbers count while they come into view, yours before the others. What is below them comes last. */
const COUNTING = 0.06
const AFTER_YOURS = 0.05
const BELOW = 0.1
/** This much of its colour is to be seen above a sign, in pixels. */
const SPARE = 5

function reveal(block: HTMLElement, view: View): void {
  if (isCalm()) {
    play(block, { opacity: (left) => 1 - left }, "swift")
    return
  }
  const pressed = cue.pressed?.block === block ? cue.pressed : null
  // Whoever is quick answers while the buttons are still coming up.
  for (const button of block.querySelectorAll(".answer")) still(button)
  const { width } = block.getBoundingClientRect()
  const from = origin(block)
  const at = boxOf(block, from)
  const here = ({ left, top, right, bottom }: Box): Box => ({
    left: left - at.left,
    top: top - at.top,
    right: right - at.left,
    bottom: bottom - at.top,
  })

  // Everything is measured before anything moves.
  const buttons = [...block.querySelectorAll<HTMLElement>(".answer")].map((button) => {
    const [word, mark] = [button.querySelector<HTMLElement>(".word")!, button.querySelector<HTMLElement>(".mark")!]
    const share = button.querySelector<HTMLElement>(".share")!
    const is = { word: here(boxOf(word, from)), mark: here(boxOf(mark, from)), share: here(boxOf(share, from)) }
    return { button, word, mark, share, is }
  })
  const size = sizeOf(buttons[0]!.word)
  const parts = [...block.querySelectorAll<HTMLElement>(".part")]
  const thick = thicknessOf(block)
  const starts = (pressed?.starts ?? []).map(
    (start) => start && { ...start, box: here(start.box), word: here(start.word), mark: here(start.mark) },
  )
  const { side } = pressed ?? {}
  const yours = side === undefined ? null : (starts[side] ?? null)
  // What nobody saw before comes out from behind your answer, or from the side where you saw that come up.
  const isRight = side !== undefined && SIDES[side] === "disagree"
  const edge = isRight ? (yours?.box.left ?? width) : (yours?.box.right ?? 0)
  /** They roll up first and spread out then, so that none of them passes over the words of another. */
  const [across, down] = [(left: number) => 1 - (1 - left) ** 1.7, (left: number) => left ** 1.8]
  segments(view).forEach((segment, i) => {
    const to = { ...inPixels(segment, width), top: 0, bottom: thick }
    const { is } = buttons[i]!
    /** Rolls up what was there into its part of the bar. */
    const rollUp = (part: HTMLElement, start: Pick<Start, "box" | "round"> & Partial<Start>, isPale = false): Box => {
      const { box, round } = start
      const frame = around(box, { left: 0, top: 0, right: width, bottom: thick })
      shape(part, frame, (left) => {
        const [x, y] = yours ? [across(left), down(left)] : [left, left]
        // If it comes from above the bar, it is soon out of the way of the words there, but its own sign stays on it.
        let top = between(box.top, 0, y ** 1.5)
        if (start.mark) top = Math.min(top, between(start.mark.top, is.mark.top, left) - SPARE)
        // It stays pale for as long as there are words on it.
        const opacity = isPale ? 0.18 + 0.82 * (1 - left) ** 2 : 1
        return { ...mix(box, to, x, y), top, round: between(round, thick / 2, y), opacity }
      })
      return frame
    }
    const [part, start] = [parts[i]!, starts[i]]
    if (!start) rollUp(part, { box: { left: edge, right: edge, top: 0, bottom: thick }, round: thick / 2 })
    else if (side !== i) rollUp(part, start, true)
    else invert(part, rollUp(part, start), start, buttons[i]!, size)
    // What you have pulled out is your answer. The button that says the same goes along below it.
    if (side !== i || !pressed!.spare) return
    const spare = document.createElement("span")
    spare.className = "spare"
    spare.dataset.side = SIDES[i]!
    part.parentElement!.prepend(spare)
    rollUp(spare, { box: here(pressed!.spare.box), round: pressed!.spare.round }, true)
    setTimeout(() => spare.remove(), lasts("glide"))
  })

  // On a page of its own, a question has its numbers above its words, and how many people that is below them.
  const inRow = block.closest(".question-row") !== null
  buttons.forEach(({ button, word, mark, share, is }, i) => {
    const start = starts[i]
    if (start) {
      const [x, y] = slide(word, fromLeft(start.word, is.word), start.size / size)
      if (inRow) {
        // The number follows right behind the sign, and the word uncovers it as it makes room.
        const along = start.mark.right - is.mark.right
        const uncovered = {
          transform: (left: number) => `translate(${along * left}px, ${y * left}px)`,
          clipPath: (left: number) => `inset(0px ${Math.max(0, along - x) * left}px 0px 0px)`,
        }
        play(share, uncovered, "glide")
      } else {
        // Here it is above the word, which uncovers it on its way down, below the button that rolls up.
        const clipPath = (left: number) => {
          const above = between(start.box.bottom, thick, down(left)) - is.share.top
          const below = is.share.bottom - (is.word.top + y * left)
          return `inset(${Math.max(0, above)}px 0px ${Math.max(0, below)}px)`
        }
        play(share, { clipPath }, "glide")
        const count = button.querySelector(".count")
        const up = { opacity: (left: number) => 1 - left, transform: (left: number) => `translateY(${left * 6}px)` }
        if (count) play(count, up, "swift", { delay: BELOW })
      }
      slide(mark, fromMiddle(start.mark, is.mark), heightOf(start.mark) / heightOf(is.mark))
      const [glyph, dot] = mark.children as unknown as [HTMLElement, HTMLElement]
      play(glyph, { opacity: (left) => left, transform: (left) => `scale(${0.4 + 0.6 * left})` }, "swift")
      play(dot, { opacity: (left) => 1 - left, transform: (left) => `scale(${1 + left})` }, "swift")
    } else {
      play(button, { opacity: (left) => 1 - left }, "glide", { delay: 0.06 })
    }
    const wait = side === undefined || side === i ? 0 : AFTER_YOURS
    roll(share, null, shares(view)[SIDES[i]!], COUNTING + wait)
  })
}

/**
 * On its own colour, the word you pressed is white. A white copy of it lies on the box and is cut
 * off with it, so that word and box change places exactly along the edge.
 */
function invert(
  part: HTMLElement,
  frame: Box,
  start: Start,
  { word, mark, is }: { word: HTMLElement; mark: HTMLElement; is: { word: Box; mark: Box } },
  size: number,
): void {
  const copyOf = (original: HTMLElement, was: Box, [x, y]: Way, larger: number) => {
    const copy = original.cloneNode(true) as HTMLElement
    copy.classList.add("copy")
    copy.style.left = `${was.left - frame.left}px`
    copy.style.top = `${was.top - frame.top}px`
    const transform = (left: number) =>
      `translate(${-x * (1 - left)}px, ${-y * (1 - left)}px) scale(${between(1, 1 / larger, left)})`
    play(copy, { transform }, "glide")
    return copy
  }
  const name = copyOf(word, start.word, fromLeft(start.word, is.word), start.size / size)
  name.style.fontSize = `${start.size}px`
  const high = heightOf(start.mark)
  const sign = copyOf(mark, start.mark, fromMiddle(start.mark, is.mark), high / heightOf(is.mark))
  sign.style.width = `${high}px`
  sign.style.height = `${high}px`
  const deep = document.createElement("span")
  deep.className = "deep"
  play(deep, { opacity: (left) => left }, "glide", { leaves: true })
  const copies = [deep, sign, name]
  part.append(...copies)
  part.style.zIndex = "1"
  setTimeout(() => {
    for (const copy of copies) copy.remove()
    part.style.removeProperty("z-index")
  }, lasts("glide"))
}

/** Somebody else has answered, or you have changed your mind, maybe before the buttons were quite rolled up. */
function adjust(block: HTMLElement, last: View, view: View): void {
  if (last.choice !== view.choice) settleOn(block, placeAmong(view.choice!))
  if (SIDES.every((side) => last[side] === view[side])) return
  const { width } = block.getBoundingClientRect()
  const thick = thicknessOf(block)
  const [then, now] = [segments(last), segments(view)].map((all) =>
    all.map((each) => ({ ...inPixels(each, width), top: 0, bottom: thick, round: thick / 2, opacity: 1 })),
  )
  block.querySelectorAll<HTMLElement>(".part").forEach((part, i) => {
    const underway = shaping.get(part)
    const [from, to] = [underway?.now() ?? then![i]!, now![i]!]
    shape(part, underway?.frame ?? { left: 0, top: 0, right: width, bottom: thick }, (left) => ({
      ...mix(from, to, left, left),
      round: between(from.round, to.round, left),
      opacity: between(from.opacity, to.opacity, left),
    }))
  })
  const [before, after] = [shares(last), shares(view)]
  block.querySelectorAll<HTMLElement>(".share").forEach((share, i) => {
    const side = SIDES[i]!
    if (before[side] !== after[side]) roll(share, before[side], after[side], 0)
  })
}

/** Another answer is yours now. It lands in its place, and what says so goes over from one word to the other. */
const CHANGING_MS = 200
function settleOn(block: HTMLElement, side: number): void {
  // Nothing may be measured before this, or it would be too late for the style sheet.
  block.dataset.changing = ""
  setTimeout(() => delete block.dataset.changing, CHANGING_MS)
  if (isCalm()) return
  const dot = block.querySelectorAll<HTMLElement>(".answer")[side]!.querySelector(".dot")!
  play(dot, { transform: (left) => `scale(${1 + left * 1.2})` }, "pop")
}

/** One more than there were, in a line that says how many: only the digits that change turn. */
export function countOn(line: HTMLElement, before: string, now: string): void {
  const from = [...now].findIndex((letter, i) => letter !== before[i])
  const [last, next] = [before, now].map((text) => text.slice(from).match(/^\d+(?![\d.,])/)?.[0])
  const words = line.firstChild
  if (isCalm() || from < 0 || !last || !next || Number(next) <= Number(last) || !(words instanceof Text)) return
  const changed = words.splitText(from)
  changed.splitText(next.length)
  const [share, value, wheels] = ["share tally", "value", "roll"].map((name) => {
    const part = document.createElement("span")
    part.className = name
    return part
  }) as [HTMLElement, HTMLElement, HTMLElement]
  changed.replaceWith(share)
  value.append(changed)
  share.append(value, wheels)
  setTimeout(
    () => {
      share.replaceWith(changed)
      line.normalize()
    },
    roll(share, Number(last), Number(next), 0),
  )
}

/** What is to be seen of a part of the bar. */
interface Shape extends Box {
  round: number
  opacity: number
}
/** Parts on their way, and how large they are until they are there. Whatever comes next goes on from there. */
const shaping = new WeakMap<HTMLElement, { now: () => Shape; frame: Box; timer: number }>()

/** Shows a part of the bar on its way, cut out of a frame that has room for all of it. */
function shape(part: HTMLElement, frame: Box, at: (left: number) => Shape): void {
  clearTimeout(shaping.get(part)?.timer)
  const room = {
    left: `${frame.left}px`,
    top: `${frame.top}px`,
    width: `${frame.right - frame.left}px`,
    height: `${heightOf(frame)}px`,
  }
  Object.assign(part.style, room)
  const clipPath = (left: number) => {
    const { left: from, top, right, bottom, round } = at(left)
    const [over, under] = [top - frame.top, frame.bottom - bottom]
    return `inset(${over}px ${frame.right - right}px ${under}px ${from - frame.left}px round ${round}px)`
  }
  const playing = play(part, { clipPath, opacity: (left) => at(left).opacity }, "glide")
  const done = () => {
    // Both in one picture: without its frame, the last of it would be somewhere else.
    playing.cancel()
    for (const name in room) part.style.removeProperty(name)
    shaping.delete(part)
  }
  const timer = window.setTimeout(done, playing.lasts)
  shaping.set(part, { now: () => at(playing.now().left), frame, timer })
}

/** How thick the bar is once everything is in its place. */
const thicknessOf = (block: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(block.querySelector(".bar")!).height)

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
  return `inset(0 ${right} calc(100% - var(--thick)) ${left} round 99px)`
}

/** A box on its way to another one, with so much left to go across and down. */
const mix = (from: Box, to: Box, across: number, down: number): Box => ({
  left: between(from.left, to.left, across),
  right: between(from.right, to.right, across),
  top: between(from.top, to.top, down),
  bottom: between(from.bottom, to.bottom, down),
})

/** Everything is measured from the corner of its question, which may be on its way somewhere itself. */
const origin = (block: HTMLElement): DOMRect => (block.closest(".face") ?? block.parentElement!).getBoundingClientRect()
function boxOf(element: Element, from: { left: number; top: number }): Box {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { left: left - from.left, top: top - from.top, right: right - from.left, bottom: bottom - from.top }
}

const heightOf = ({ top, bottom }: Box): number => bottom - top
const around = (one: Box, other: Box): Box => ({
  left: Math.min(one.left, other.left),
  top: Math.min(one.top, other.top),
  right: Math.max(one.right, other.right),
  bottom: Math.max(one.bottom, other.bottom),
})

/** How large the letters of a word are, in pixels. */
const sizeOf = (word: Element): number => Number.parseFloat(getComputedStyle(word).fontSize)

/** How far something was from where it is now. A word begins on the left, and a sign is in the middle of its box. */
type Way = [x: number, y: number]
const fromLeft = (was: Box, is: Box): Way => [was.left - is.left, was.top - is.top]
const fromMiddle = (was: Box, is: Box): Way => [(was.left + was.right - is.left - is.right) / 2, was.top - is.top]

/** Shows an element on its way from where it was, and from how much larger it was there. Says how far that is. */
function slide(element: HTMLElement, [x, y]: Way, larger: number): Way {
  const transform = (left: number) => `translate(${x * left}px, ${y * left}px) scale(${between(larger, 1, left)})`
  play(element, { transform }, "glide")
  return [x, y]
}

/** Older browsers know it by another name. */
const MASK_SIZE = "maskSize" in document.documentElement.style ? "maskSize" : "webkitMaskSize"

/** How far each wheel turns: the last ones so fast that nobody takes what they say on the way for the result. */
const TURNS = [3, 7, 9]

/**
 * Counts up to a number, or from one to another, like the wheels of an old counter. The number
 * itself is there all along. Says how many milliseconds it takes until nothing is left of them.
 */
export function roll(share: HTMLElement, from: number | null, to: number, delay: number): number {
  const wheels = share.querySelector<HTMLElement>(".roll")!
  if (isCalm()) return 0
  const [sign, whole] = written(to)
  wheels.dataset.sign = sign
  const digits = [...String(whole)]
  const before = from === null ? null : String(written(from)[1]).padStart(digits.length, "0").slice(-digits.length)
  const up = from === null || to >= from
  wheels.replaceChildren(
    ...digits.map((each, i) => {
      const digit = Number(each)
      const way = [
        before ? Number(before[i]) : i === 0 ? Math.max(0, digit - TURNS[0]!) : (digit + 10 - TURNS[i]!) % 10,
      ]
      while (way.at(-1) !== digit) way.push((way.at(-1)! + (up ? 1 : 9)) % 10)
      const wheel = document.createElement("span")
      // No number begins with a zero, not even on its way.
      wheel.textContent = way.map((each) => (each === 0 && i === 0 && digits.length > 1 ? " " : each)).join("\n")
      const far = ((way.length - 1) / way.length) * 100
      play(wheel, { transform: (left) => `translateY(${far * left}%)` }, "count", { delay: delay + i * 0.02 })
      return wheel
    }),
  )
  share.dataset.rolling = ""
  play(wheels, { [MASK_SIZE]: (left) => `100% ${200 - 100 * Math.min(1, left * 5)}%` }, "count", { delay })
  const token = wheels.firstChild
  // By then it may be counting again.
  const isOver = () => wheels.firstChild === token
  const takes = (delay + digits.length * 0.02) * 1000 + lasts("count")
  setTimeout(() => {
    if (!isOver()) return
    // Both in one picture: together they would look bolder.
    delete share.dataset.rolling
    wheels.replaceChildren()
  }, takes)
  return takes + 20
}
