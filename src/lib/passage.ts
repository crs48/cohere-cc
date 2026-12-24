import { isWide } from "./cursor"
import { moveToolbar, places, run, type Place as Spot } from "./glide"
import { between, type Frames, isCalm, lasts, play } from "./motion"
import { leaving, type Place } from "./router"

/**
 * From one page to another. What you pick on one page is what the next one is about, so it goes
 * there before your eyes: the question you open becomes the heading of its page, and takes its
 * place in the list again when you come back. Everything else comes up around it.
 *
 * The new page is all there from the first moment, and only what is on it moves. So nobody ever
 * waits for any of this, and a tap always hits what is really there.
 */
interface Passage {
  /** Another look at the same list. */
  same: boolean
  /** What may be on the next page as well, by the name it has on both. */
  seen: Map<string, Seen>
  rows: Map<HTMLElement, Spot>
}
interface Seen {
  box: DOMRect
  text: string
  /** How large its letters are and how high its lines, in pixels. */
  size: number
  line: number
  style: string
}

/** What comes up when a page opens, from top to bottom. */
const RISES = ".question-row, article .answers, [data-rise]"
/** How far it comes up, in pixels, and how long each waits for the one before it, in seconds. */
const RISE = 8
const STEP = 0.014
const LAST = 12

let passage: Passage | null = null

leaving.tell = (from, to, shown) => {
  for (const ghost of document.querySelectorAll(".ghost")) ghost.remove()
  const same = from.path === to.path
  passage = shown ? null : { same, seen: same ? new Map() : whatIsSeen(from, to), rows: same ? places() : new Map() }
}

/** The name of what a page is about: a question, or a topic. */
const subject = ({ path }: Place): string => (/^\/[qt]\/[^/]+$/.test(path) ? path.slice(1) : "")

function whatIsSeen(from: Place, to: Place): Map<string, Seen> {
  const seen = new Map<string, Seen>()
  for (const name of ["logo", subject(from), subject(to)]) {
    if (!name) continue
    const element = named(name).find(isInView)
    if (!element) continue
    seen.set(name, lookAt(element))
    // The answers go along with their question.
    const answers = element.closest("[data-question]")?.querySelector<HTMLElement>(SHOWN)
    if (answers && isInView(answers)) seen.set(`${name} answers`, lookAt(answers))
  }
  return seen
}

const SHOWN = ".answers[data-open], .answers[data-answered]"
const named = (name: string) => [...document.querySelectorAll<HTMLElement>(`main [data-shared="${name}"]`)]

function isInView(element: Element): boolean {
  const { top, bottom, width } = element.getBoundingClientRect()
  return width > 0 && bottom > 0 && top < innerHeight
}

function lookAt(element: HTMLElement): Seen {
  const { fontSize, lineHeight, fontWeight, letterSpacing, color, textWrap } = getComputedStyle(element)
  return {
    box: element.getBoundingClientRect(),
    text: element.textContent ?? "",
    size: Number.parseFloat(fontSize),
    line: Number.parseFloat(lineHeight),
    style: `font: ${fontWeight} ${fontSize} / ${lineHeight} var(--font-sans); letter-spacing: ${letterSpacing}; color: ${color}; text-wrap: ${textWrap}`,
  }
}

/** How far something is from where it was, in pixels. */
interface Offset {
  x: number
  y: number
}
/** Something that comes along from the last page, and how far what is below it has to come. */
interface Carried {
  element: HTMLElement
  below: Offset
}

/** Shows how the new page came about. By now it is there, and as far down as it should be. */
export function arrive(): void {
  const last = passage
  passage = null
  if (!last) return
  // First everything is measured, and only then does anything move.
  const steps: (() => void)[] = []
  const carried: Carried[] = []
  let above: Offset | undefined
  for (const [name, then] of last.seen) {
    if (name.endsWith(" answers")) continue
    const element = named(name).find(isInView)
    if (!element) continue
    const now = lookAt(element)
    const by = offset(then, now)
    steps.push(() => carry(element, then, now, by))
    if (name === "logo") continue
    above ??= by
    carried.push({ element, below: { x: by.x, y: by.y + now.box.height * (then.size / now.size - 1) } })

    const answers = element.closest("[data-question]")?.querySelector<HTMLElement>(SHOWN)
    const before = last.seen.get(`${name} answers`)
    if (!answers || !before) continue
    const { left, top, width } = answers.getBoundingClientRect()
    // Where they have another shape, they come up like everything else.
    if (Math.abs(width - before.box.width) > 4) continue
    const along = { x: before.box.left - left, y: before.box.top - top }
    steps.push(() => run(answers, { transform: moved(along) }, "glide"))
    carried.push({ element: answers, below: along })
  }
  steps.push(...(above ? around(carried, above) : last.same ? again(last.rows) : afresh()))
  for (const step of steps) step()
}

const moved =
  ({ x, y }: Offset) =>
  (left: number) =>
    `translate(${x * left}px, ${y * left}px)`

/**
 * The page moves as if you were looking at it through a camera that follows the question. So
 * nothing ever crosses it on its way, and what is around it comes into view.
 */
function around(carried: Carried[], above: Offset): (() => void)[] {
  const [first] = carried
  const article = first!.element.closest("article")
  const row = first!.element.closest(".question-row")
  // What holds something that has its own way to go is taken apart, or that would move twice.
  const apart = (element: Element): HTMLElement[] =>
    carried.some((each) => each.element !== element && element.contains(each.element))
      ? [...element.children].flatMap(apart)
      : [element as HTMLElement]
  const parts = [...document.querySelectorAll(`main :is(${RISES}, [data-toolbar])`)].flatMap(apart)
  let along = above
  const steps: (() => void)[] = []
  for (const element of inOrder([...parts, ...carried.map(({ element }) => element)])) {
    const mine = carried.find((each) => each.element === element)
    if (mine) {
      along = mine.below
      continue
    }
    if (element.matches("[data-toolbar]")) {
      const step = moveToolbar(along.y, "glide")
      if (step) steps.push(step)
      continue
    }
    const { top, bottom, width } = element.getBoundingClientRect()
    const isSeen = width > 0 && Math.max(bottom, bottom + along.y) > 0 && Math.min(top, top + along.y) < innerHeight
    if (!isSeen || getComputedStyle(element).opacity === "0") continue
    // Beside it, only what is close by keeps to its side, such as the mark in front of it.
    const isBeside = article?.contains(element) || element.matches(isWide() ? "svg" : "svg, .meta")
    const by = { x: isBeside ? along.x : 0, y: along.y }
    // The buttons at the end of a line are in the way of words that are still large.
    const delay = row && element.matches(".answers") ? 0.12 : 0.04
    steps.push(() => {
      if (element.dataset.rise !== "fade") run(element, { transform: moved(by) }, "glide")
      play(element, { opacity: (left) => 1 - left }, "swift", { delay })
    })
  }
  return steps
}

const inOrder = (elements: HTMLElement[]): HTMLElement[] =>
  [...new Set(elements)].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))

/**
 * The same list, but some of the questions have gone, or others have joined them. Those that stay
 * make room. In another order they would run through each other, so then they all come up anew.
 */
function again(rows: Map<HTMLElement, Spot>): (() => void)[] {
  const all = [...document.querySelectorAll<HTMLElement>(".question-row")].filter(isInView)
  const tops = all.map((row) => rows.get(row)?.top).filter((top) => top !== undefined)
  const isSameOrder = tops.every((top, i) => i === 0 || top > tops[i - 1]!)
  let order = 0
  return all.map((row) => {
    const by = (rows.get(row)?.top ?? Number.POSITIVE_INFINITY) - row.getBoundingClientRect().top
    if (!isSameOrder || Math.abs(by) > innerHeight) return appear(row, order++)
    return () => run(row, { transform: (left) => `translateY(${left}px)` }, "glide", { from: by })
  })
}

/** Another page altogether. */
function afresh(): (() => void)[] {
  return [...document.querySelectorAll<HTMLElement>(`main :is(${RISES})`)].filter(isInView).map(appear)
}

/** Something new comes up, a moment after what is above it. */
function appear(element: HTMLElement, order: number): () => void {
  const opacity = (left: number) => 1 - left / RISE
  const transform = (left: number) => `translateY(${left}px)`
  const frames: Frames = element.dataset.rise === "fade" ? { opacity } : { opacity, transform }
  return () => run(element, frames, "swift", { from: RISE, delay: Math.min(order, LAST) * STEP })
}

/** The first line of a text goes from where its first line was. */
function offset(then: Seen, now: Seen): Offset {
  const x = then.box.left - now.box.left
  const y = then.box.top + then.line / 2 - now.box.top - ((now.line / 2) * then.size) / now.size
  return { x, y }
}

/**
 * Shows something on its way from where it was on the last page, and from how large it was there.
 * Its words may be broken into lines differently now, so the old ones go along and fade.
 */
function carry(element: HTMLElement, then: Seen, now: Seen, { x, y }: Offset): void {
  const larger = then.size / now.size
  const isText = Math.abs(larger - 1) > 0.01
  if (!isText && Math.hypot(x, y) < 0.5) return
  const scale = (left: number) => between(larger, 1, left)
  run(element, { transform: (left) => `translate(${x * left}px, ${y * left}px) scale(${scale(left)})` }, "glide")
  if (!isText || isCalm()) return

  const holder = element.closest<HTMLElement>(".question-row") ?? element
  holder.dataset.carried = ""
  const ghost = document.createElement("div")
  ghost.className = "ghost"
  ghost.dataset.text = then.text
  ghost.setAttribute("aria-hidden", "true")
  ghost.style.cssText = `${then.style}; left: ${then.box.left}px; top: ${then.box.top}px; width: ${then.box.width}px`
  document.body.append(ghost)
  const follow = (left: number) => {
    const own = scale(left) / larger
    const down = now.box.top + y * left + (now.line / 2) * scale(left) - (then.line / 2) * own - then.box.top
    return `translate(${x * (left - 1)}px, ${down}px) scale(${own})`
  }
  play(ghost, { transform: follow }, "glide")
  play(ghost, { opacity: (left) => left }, "vanish", { leaves: true })
  play(element, { opacity: (left) => 1 - left }, "vanish")
  setTimeout(() => {
    ghost.remove()
    delete holder.dataset.carried
  }, lasts("glide"))
}
