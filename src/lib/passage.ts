import { isWide } from "./cursor"
import { moveToolbar, places, run, type Place as Spot } from "./glide"
import { between, isCalm, lasts, play, until } from "./motion"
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
  /** What the next page is about. */
  picked: string
  /** What may be on the next page as well, by the name it has on both. */
  seen: Map<string, Seen>
  /** What has its place on both, such as the toolbar. */
  stays: Map<string, Stay>
  rows: Map<HTMLElement, Spot>
}
interface Stay {
  box: DOMRect
  scroll: number
  /** Which of a few topics was filled. */
  filled: number
}
interface Seen {
  box: DOMRect
  text: string
  /** How large its letters are, how high its lines and how long the first one, in pixels on the screen. */
  size: number
  line: number
  first: number
  /** It may still be on its way itself. Then it is not yet as large as its style says. */
  scale: number
  style: string
  /** What it was a part of, if that may stay. */
  within: string | undefined
}

/** What comes up when a page opens, from top to bottom. */
const RISES = ".question-row, article .answers, [data-rise]"
/**
 * How far it comes up, in pixels, and how much of it can be seen at first, so that the page is never
 * blank. Then how long each waits for the one before it, and what is in somebody's way, in seconds.
 */
const RISE = 8
const FAINT = 0.4
const STEP = 0.008
const LAST = 12
const PASSED = 0.09

let passage: Passage | null = null

leaving.tell = (from, to, shown) => {
  for (const ghost of document.querySelectorAll(".ghost")) ghost.remove()
  passage = shown
    ? null
    : from.path === to.path
      ? { same: true, picked: "", seen: new Map(), stays: new Map(), rows: places() }
      : { same: false, picked: subject(to), seen: whatIsSeen(from, to), stays: whatStays(), rows: new Map() }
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
  const { top, bottom, left, right, width } = element.getBoundingClientRect()
  return width > 0 && bottom > 0 && top < innerHeight && right > 0 && left < innerWidth
}

const STAYS = "main [data-stays]"
/** Whatever would have to go further than this, in pixels, has not stayed. */
const NEAR = 80
const isFilled = (chip: Element) => chip.hasAttribute("aria-current")
const chipsIn = (element: Element) => [...element.querySelectorAll<HTMLElement>(".chips > .chip")]

function whatStays(): Map<string, Stay> {
  const all = [...document.querySelectorAll<HTMLElement>(STAYS)].filter(isInView)
  return new Map(
    all.map((element) => {
      const filled = chipsIn(element).findIndex(isFilled)
      return [element.dataset.stays!, { box: element.getBoundingClientRect(), scroll: element.scrollLeft, filled }]
    }),
  )
}

function lookAt(element: HTMLElement): Seen {
  const { fontSize, lineHeight, fontWeight, letterSpacing, color, textWrap } = getComputedStyle(element)
  const box = element.getBoundingClientRect()
  const scale = element.offsetWidth > 0 ? box.width / element.offsetWidth : 1
  const words = document.createRange()
  words.selectNodeContents(element)
  return {
    box,
    text: element.textContent ?? "",
    size: Number.parseFloat(fontSize) * scale,
    line: Number.parseFloat(lineHeight) * scale,
    first: words.getClientRects()[0]?.width ?? 0,
    scale,
    within: element.closest<HTMLElement>("[data-stays]")?.dataset.stays,
    style: `font: ${fontWeight} ${fontSize} / ${lineHeight} var(--font-sans); letter-spacing: ${letterSpacing}; color: ${color}; text-wrap: ${textWrap}`,
  }
}

/** How far something is from where it was, in pixels. */
interface Offset {
  x: number
  y: number
}
/** Something that comes along from the last page, where it was and is, and how far what is below it has to come. */
interface Carried {
  element: HTMLElement
  boxes: DOMRect[]
  below: Offset
  /** Where its first line ends, with so much of the way left. */
  end?: (left: number) => number
}

/** Shows how the new page came about. By now it is there, and as far down as it should be. */
export function arrive(): void {
  const last = passage
  passage = null
  if (!last) return
  // First everything is measured, and only then does anything move.
  const steps: (() => void)[] = []
  const staying: HTMLElement[] = []
  let shift = 0
  for (const element of document.querySelectorAll<HTMLElement>(STAYS)) {
    const then = last.stays.get(element.dataset.stays!)
    const ways = then && isInView(element) && stay(element, then)
    if (!ways) continue
    staying.push(element)
    steps.push(...ways)
    if (element.matches("[data-toolbar]")) shift = then.box.top - element.getBoundingClientRect().top
  }
  // From one list to another, the page is the same around what you have picked. Otherwise it goes along with it.
  const isAmongLists = staying.length > 0
  const carried: Carried[] = []
  let above: Offset | undefined
  for (const { name, then, now, element } of whatIsHere(last)) {
    const isLogo = name === "logo"
    if (isAmongLists && !isLogo) {
      if (name !== last.picked || staying.some(({ dataset }) => dataset.stays === then.within)) continue
    }
    const by = offset(then, now)
    steps.push(() => carry(element, then, now, by, isAmongLists))
    if (isLogo) continue
    above ??= by
    const larger = then.size / now.size
    const below = { x: by.x, y: by.y + now.box.height * (larger - 1) }
    const end = (left: number) => now.box.left + by.x * left + now.first * between(larger, 1, left)
    carried.push({ element, boxes: [then.box, now.box], below, end })

    const answers = element.closest("[data-question]")?.querySelector<HTMLElement>(SHOWN)
    const before = last.seen.get(`${name} answers`)
    if (!answers || !before) continue
    const { left, top, width } = answers.getBoundingClientRect()
    // Where they have another shape, they come up like everything else.
    if (Math.abs(width - before.box.width) > 4) continue
    const along = { x: before.box.left - left, y: before.box.top - top }
    steps.push(() => run(answers, { transform: moved(along) }, "glide"))
    carried.push({ element: answers, boxes: [], below: along })
  }
  if (last.same) steps.push(...again(last.rows))
  else if (above && !isAmongLists) steps.push(...around(carried, above))
  else steps.push(...afresh(staying, carried, shift))
  for (const step of steps) step()
}

/** What was on the last page as well, by its name, and what it looks like now. */
function whatIsHere({ seen }: Passage) {
  const here = [...seen].flatMap(([name, then]) => {
    const element = name.endsWith(" answers") ? undefined : named(name).find(isInView)
    return element ? [{ name, then, element, now: lookAt(element) }] : []
  })
  // Where two would run into each other, only the one you have picked goes its way.
  const [left, picked] = here.filter(({ name }) => name !== "logo")
  const order = ({ box }: Seen, { box: other }: Seen) => Math.sign(box.top - other.top)
  const collide = left && picked && order(left.then, picked.then) !== order(left.now, picked.now)
  return collide ? here.filter((each) => each !== left) : here
}

/** Something that is on both pages goes to its new place, if it has another one there. */
function stay(element: HTMLElement, { box, scroll, filled }: Stay): (() => void)[] | null {
  const { left, top } = element.getBoundingClientRect()
  const by = { x: box.left - left, y: box.top - top }
  if (Math.hypot(by.x, by.y) > NEAR) return null
  const steps: (() => void)[] = []
  if (Math.hypot(by.x, by.y) > 0.5) steps.push(() => run(element, { transform: moved(by) }, "glide"))
  const chips = chipsIn(element)
  const [was, is] = [chips[filled], chips.find(isFilled)]
  // Without a topic to bring to the middle, there is no reason to move.
  if (!is) element.scrollLeft = scroll
  const along = { x: element.scrollLeft - scroll, y: 0 }
  const row = chips[0]?.parentElement
  if (row && Math.abs(along.x) > 0.5) steps.push(() => run(row, { transform: moved(along) }, "glide"))
  if (row && was && is && was !== is && !isCalm()) steps.push(refill(row, was, is))
  return steps
}

/** The filling goes from the topic you were in to the one you are in now, and the words change their colour as it passes. */
function refill(row: HTMLElement, was: HTMLElement, is: HTMLElement): () => void {
  const whole = row.offsetWidth
  const [from, to] = [was, is].map(({ offsetLeft, offsetWidth }) => [offsetLeft, offsetLeft + offsetWidth] as const)
  const clipPath = (way: number) => {
    const [left, right] = [between(from![0], to![0], way), between(from![1], to![1], way)]
    return `inset(0px ${whole - right}px 0px ${left}px round 99px)`
  }
  return () => {
    const filled = row.cloneNode(true) as HTMLElement
    filled.classList.add("filled")
    filled.setAttribute("aria-hidden", "true")
    filled.inert = true
    row.append(filled)
    row.dataset.filling = ""
    play(filled, { clipPath }, "glide", { leaves: true })
    setTimeout(() => {
      filled.remove()
      delete row.dataset.filling
    }, lasts("glide"))
  }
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
  const own = carried.map(({ element }) => element)
  let along = above
  const steps: (() => void)[] = []
  for (const element of inOrder([...parts(own, `${RISES}, [data-toolbar]`), ...own])) {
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
    const { top, bottom, left, right, width } = element.getBoundingClientRect()
    const isSeen = width > 0 && Math.max(bottom, bottom + along.y) > 0 && Math.min(top, top + along.y) < innerHeight
    if (!isSeen || getComputedStyle(element).opacity === "0") continue
    // Beside it, only what is close by keeps to its side, such as the mark in front of it.
    const isBeside = article?.contains(element) || element.matches(isWide() ? "svg" : "svg, .meta")
    const by = { x: isBeside ? along.x : 0, y: along.y }
    // The old words are still there for a moment.
    const isUnder = ({ boxes: [then] }: Carried) =>
      then && top + along.y < then.bottom && bottom + along.y > then.top && left < then.right && right > then.left
    let delay = !element.matches(".lens") && carried.some(isUnder) ? PASSED : 0
    // And at the end of the line, the new ones have to become small enough first.
    if (row && element.matches(".answers"))
      delay = isWide() ? until("glide", (way) => first!.end!(way) < left - 12) : PASSED
    steps.push(() => {
      if (element.dataset.rise !== "fade") run(element, { transform: moved(by) }, "glide")
      const opacity = (left: number) => 1 - left * (delay > 0 ? 1 : 1 - FAINT)
      play(element, { opacity }, "swift", { delay })
    })
  }
  return steps
}

/** What is on the page. Whatever holds something that has a way of its own to go is taken apart, or that would move twice. */
function parts(own: HTMLElement[], what = RISES): HTMLElement[] {
  const apart = (element: Element): HTMLElement[] => {
    if (own.includes(element as HTMLElement)) return []
    return own.some((each) => element.contains(each)) ? [...element.children].flatMap(apart) : [element as HTMLElement]
  }
  return [...document.querySelectorAll(`main :is(${what})`)].flatMap(apart)
}

const inOrder = (elements: HTMLElement[]): HTMLElement[] =>
  [...new Set(elements)].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))

/**
 * The same list, but some of the questions have gone, or others have joined them. Those that stay
 * make room. In another order they would run through each other, and where only a few of those you
 * have just seen stay, through the new ones. So then they all come up anew.
 */
function again(rows: Map<HTMLElement, Spot>): (() => void)[] {
  const all = [...document.querySelectorAll<HTMLElement>(".question-row")].filter(isInView)
  const tops = all.flatMap((row) => rows.get(row)?.top ?? []).filter((top) => top < innerHeight - 100)
  const makeRoom = tops.length * 2 > all.length && tops.every((top, i) => i === 0 || top > tops[i - 1]!)
  let order = 0
  return all.map((row) => {
    const by = (rows.get(row)?.top ?? Number.POSITIVE_INFINITY) - row.getBoundingClientRect().top
    if (!makeRoom) return appear(row, order++)
    if (Math.abs(by) > innerHeight) return appear(row, order++, { waits: true })
    return () => run(row, { transform: (left) => `translateY(${left}px)` }, "glide", { from: by })
  })
}

/**
 * Another page altogether, apart from what has a way of its own to go. What is in its way waits
 * until it has passed. If the toolbar has to make room, the rest goes with it, as one page.
 */
function afresh(staying: HTMLElement[], carried: Carried[], shift: number): (() => void)[] {
  const boxes = carried.flatMap(({ boxes }) => boxes)
  const [from, to] = [Math.min(...boxes.map(({ top }) => top)), Math.max(...boxes.map(({ bottom }) => bottom))]
  const isInTheWay = (element: HTMLElement) => {
    const { top, bottom } = element.getBoundingClientRect()
    return top < to && bottom > from
  }
  let order = 0
  return parts([...staying, ...carried.map(({ element }) => element)])
    .filter(isInView)
    .map((element) => {
      const waits = isInTheWay(element)
      return appear(element, waits ? 0 : order++, { waits, shift })
    })
}

/** Something new comes up, a moment after what is above it, or once what is on its way through here has passed. */
function appear(element: HTMLElement, order: number, { waits = false, shift = 0 } = {}): () => void {
  const opacity = (left: number) => 1 - (left / RISE) * (waits ? 1 : 1 - FAINT)
  const transform = (left: number) => `translateY(${left}px)`
  const how = { from: RISE, delay: Math.min(order, LAST) * STEP + (waits ? PASSED : 0) }
  if (element.dataset.rise === "fade") return () => play(element, { opacity }, "swift", how)
  if (Math.abs(shift) < 0.5) return () => run(element, { opacity, transform }, "swift", how)
  return () => {
    run(element, { transform }, "glide", { from: shift })
    play(element, { opacity }, "swift", how)
  }
}

/** The first line of a text goes from where its first line was. */
function offset(then: Seen, now: Seen): Offset {
  const x = then.box.left - now.box.left
  const y = then.box.top + then.line / 2 - now.box.top - ((now.line / 2) * then.size) / now.size
  return { x, y }
}

/**
 * Shows something on its way from where it was on the last page, and from how large it was there.
 * Its words may be broken into lines differently now. Where they were in another place, the old
 * ones go along for a moment and fade. Where they are the same, there is only one of them to read.
 */
function carry(element: HTMLElement, then: Seen, now: Seen, { x, y }: Offset, upFirst: boolean): void {
  const larger = then.size / now.size
  const isText = Math.abs(larger - 1) > 0.01
  if (!isText && Math.hypot(x, y) < 0.5) return
  const scale = (left: number) => between(larger, 1, left)
  // Out of a row of words, it leaves the row before it goes to the side.
  const yet = (left: number) => y * (upFirst ? left ** 3 : left)
  run(element, { transform: (left) => `translate(${x * left}px, ${yet(left)}px) scale(${scale(left)})` }, "glide")
  if (!isText || isCalm()) return

  const holder = element.closest<HTMLElement>(".question-row") ?? element
  holder.dataset.carried = ""
  setTimeout(() => delete holder.dataset.carried, lasts("glide"))
  // How far the first lines are the same, on the old one. A word fits or it does not, and the rest is only its weight.
  const same = now.first * larger < then.first * 0.94 ? (now.first * larger) / then.scale : then.box.width / then.scale
  const line = then.line / then.scale
  const ghost = document.createElement("div")
  ghost.className = "ghost"
  ghost.dataset.text = then.text
  ghost.setAttribute("aria-hidden", "true")
  ghost.style.cssText = `${then.style}; left: ${then.box.left}px; top: ${then.box.top}px; width: ${then.box.width / then.scale}px`
  ghost.style.clipPath = `polygon(${same}px 0, 100% 0, 100% 100%, 0 100%, 0 ${line}px, ${same}px ${line}px)`
  document.body.append(ghost)
  const follow = (left: number) => {
    const own = scale(left) / larger
    const down = now.box.top + yet(left) + (now.line / 2) * scale(left) - (then.line / 2) * own - then.box.top
    return `translate(${x * (left - 1)}px, ${down}px) scale(${own * then.scale})`
  }
  play(ghost, { transform: follow }, "glide")
  const { lasts: time } = play(ghost, { opacity: (left) => left }, "vanish", { leaves: true })
  setTimeout(() => ghost.remove(), time)
}
