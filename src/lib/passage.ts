import { isWide } from "./cursor"
import { moveToolbar, places, run, type Place as Spot } from "./glide"
import { between, isCalm, lasts, play, until } from "./motion"
import { leaving, type Place } from "./router"
import { alikeUpTo, asBefore, isInView, joinAgain, lookAt, type Seen, setApart } from "./seen"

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
  /** What the last page was about, and what the next one is about. */
  left: string
  picked: string
  /** What may be on the next page as well, by the name it has on both. */
  seen: Map<string, Seen>
  /** What has its place on both, such as the toolbar. */
  stays: Map<string, Stay>
  /** What need not come up on the next page, because it was there already, such as the search. */
  alike: Set<string | undefined>
  /** All there was to see, from top to bottom. */
  pieces: Piece[]
  rows: Map<HTMLElement, Spot>
  /** How far down on the screen the list began, and from where on its questions could be seen: below the toolbar. */
  start: number
  edge: number
}
interface Piece {
  element: HTMLElement
  box: DOMRect
  margins: { top: number; left: number; right: number }
  /** It was at the top of the screen, whatever happened below it. */
  isBar: boolean
  /** Others went by below it. */
  isAbove: boolean
  /** Whatever in it was scrolled to the side, and how far. */
  scrolled: [HTMLElement, number][]
}
interface Stay {
  box: DOMRect
  scroll: number
  /** Which of a few topics was filled. */
  filled: number
}

/** What comes up when a page opens, from top to bottom. */
const RISES = ".question-row, article .answers, [data-rise]"
/** What a page consists of. */
const PIECES = "article, [data-moves], [data-toolbar], [data-row], .question-row"
/**
 * How far it comes up, in pixels, and how much of it can be seen at first, so that the page is never
 * blank. Then how long, in seconds, each waits for the one before it, what comes up where something
 * else fades, what is in somebody's way, and what has no room yet.
 */
const RISE = 8
const FAINT = 0.65
const STEP = 0.008
const LAST = 12
const CROSSING = 0.02
const PASSED = 0.09
const TIGHT = 0.12
/** After that time, in seconds, nobody sees anything any more of what vanishes. */
const GONE = 0.05

let passage: Passage | null = null
let depth = 0
/** How far down the last page was, in pixels. If the next one is shorter, the browser has moved it up by now. */
export const lastDepth = (): number => depth

leaving.tell = (from, to, shown) => {
  depth = scrollY
  for (const ghost of document.querySelectorAll(".ghost")) ghost.remove()
  if (shown) passage = null
  else if (from.path === to.path) {
    const edge = document.querySelector("[data-toolbar]")?.getBoundingClientRect().bottom ?? 0
    passage = { ...NOTHING, same: true, rows: places(), start: startOfList(), edge }
  } else {
    const [left, picked] = [subject(from), subject(to)]
    const alike = new Set(
      all("main [data-same]")
        .filter(isInView)
        .map(({ dataset }) => dataset.same),
    )
    const seen = whatIsSeen(left, picked)
    passage = { ...NOTHING, left, picked, seen, stays: whatStays(), alike, pieces: whatIsThere() }
  }
}
const NOTHING: Passage = {
  same: false,
  left: "",
  picked: "",
  seen: new Map(),
  stays: new Map(),
  alike: new Set(),
  pieces: [],
  rows: new Map(),
  start: 0,
  edge: 0,
}
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)]
const startOfList = (): number => document.querySelector("[data-list]")?.getBoundingClientRect().top ?? 0

/** The name of what a page is about: a question, or a topic. */
const subject = ({ path }: Place): string => (/^\/[qt]\/[^/]+$/.test(path) ? path.slice(1) : "")

function whatIsSeen(left: string, picked: string): Map<string, Seen> {
  const seen = new Map<string, Seen>()
  for (const name of ["logo", left, picked]) {
    if (!name) continue
    const element = named(name).find(isInView)
    if (!element) continue
    seen.set(name, lookAt(element))
    // The answers go along with their question.
    const answers = element.closest("[data-question]")?.querySelector<HTMLElement>(SHOWN)
    if (answers && isInView(answers)) seen.set(answersOf(name), lookAt(answers))
  }
  return seen
}

const SHOWN = ".answers[data-open], .answers[data-answered]"
const answersOf = (name: string) => `${name} answers`
const named = (name: string) => all(`main [data-shared="${name}"]`)

const STAYS = "main [data-stays]"
/** Whatever would have to go further than this, in pixels, has not stayed. */
const NEAR = 80
const isFilled = (chip: Element) => chip.hasAttribute("aria-current")
const chipsIn = (element: Element) => [...element.querySelectorAll<HTMLElement>(".chips > .chip")]

function whatStays(): Map<string, Stay> {
  return new Map(
    all(STAYS)
      .filter(isInView)
      .map((element) => {
        const filled = chipsIn(element).findIndex(isFilled)
        return [element.dataset.stays!, { box: element.getBoundingClientRect(), scroll: element.scrollLeft, filled }]
      }),
  )
}

function whatIsThere(): Piece[] {
  return all(`main :is(${PIECES})`)
    .filter((each) => isInView(each) && !each.parentElement!.closest(PIECES))
    .map((element) => {
      const { marginTop, marginLeft, marginRight, position } = getComputedStyle(element)
      const [top, left, right] = [marginTop, marginLeft, marginRight].map(Number.parseFloat) as [number, number, number]
      return {
        element,
        box: element.getBoundingClientRect(),
        margins: { top, left, right },
        isBar: element.matches("header, [data-stuck]"),
        isAbove: position === "sticky",
        scrolled: [...element.querySelectorAll<HTMLElement>("[data-stays]")]
          .filter(({ scrollLeft }) => scrollLeft > 0)
          .map((each): [HTMLElement, number] => [each, each.scrollLeft]),
      }
    })
}

/** How far something is from where it was, in pixels. */
interface Offset {
  x: number
  y: number
}
const moved =
  ({ x, y }: Offset) =>
  (left: number) =>
    `translate(${x * left}px, ${y * left}px)`

/** Something that goes its own way, and how far what comes after it on the page has to come. */
interface Carried {
  element: HTMLElement
  below: Offset
}
/** Something that was on the last page and is on this one as well. */
interface Both {
  was: Seen
  now: Seen
}
type Step = () => void

/** Shows how the new page came about. By now it is there, and as far down as it should be. */
export function arrive(): void {
  const last = passage
  passage = null
  if (!last) return
  // First everything is measured, and only then does anything move.
  const steps = last.same ? again(last) : anew(last)
  for (const step of steps) step()
}

function anew(last: Passage): Step[] {
  const logo = onBoth(last, "logo")
  const staying = all(STAYS).flatMap((element) => stay(element, last.stays.get(element.dataset.stays!)) ?? [])
  const main = staying.length > 0 ? null : mainOf(last)
  let steps: Step[]
  if (staying.length > 0) steps = nextTo(last, staying)
  else if (main) steps = along(last, main, logo !== null)
  else steps = afresh(last)
  return logo ? [goes(logo, offset(logo)), ...steps] : steps
}

function onBoth({ seen }: Passage, name: string): Both | null {
  const [was, element] = [seen.get(name), named(name).find(isInView)]
  return was && element ? { was, now: lookAt(element) } : null
}

/** What your eyes are on: what you have picked, or on the way back what the last page was about. */
function mainOf(last: Passage): Both | null {
  const [picked, left] = [onBoth(last, last.picked), onBoth(last, last.left)]
  return last.picked.startsWith("q/") ? picked : (left ?? picked)
}

/**
 * The page moves as if you were looking at it through a camera that follows what you have picked. So
 * nothing ever crosses it on its way. What was around it goes along and fades, and what is around it
 * now comes into view.
 */
function along(last: Passage, main: Both, hasLogo: boolean): Step[] {
  const { was, now } = main
  const above = offset(main)
  const steps = [goes(main, above)]
  const carried = [{ element: now.element, below: { x: above.x, y: was.box.bottom - now.box.bottom } }]

  // The answers go along with their question. Where they have another shape, they come up like everything else.
  const answers = now.element.closest("[data-question]")?.querySelector<HTMLElement>(SHOWN)
  const before = last.seen.get(answersOf(now.element.dataset.shared!))
  if (answers && before && Math.abs(answers.offsetWidth - before.box.width) < 4) {
    const { left, top } = answers.getBoundingClientRect()
    const below = { x: before.box.left - left, y: before.box.top - top }
    carried.push({ element: answers, below })
    steps.push(() => run(answers, { transform: moved(below) }, "glide"))
    // The bar is the same on both pages, and so are the buttons. Only what is written below the bar is not.
    if (answers.hasAttribute("data-answered")) steps.push(...fadeIn([...answers.querySelectorAll(".answer")], CROSSING))
  }
  // On a phone, one bar at the top makes way for the other.
  const bars = isWide() || hasLogo ? [] : last.pieces.filter(({ isBar }) => isBar)
  steps.push(...around(last, main, carried, { above, hasLogo, isCovered: bars.length > 0 }))
  steps.push(leave(last, main, bars, carried, above))
  return steps
}
const fadeIn = (elements: Element[], delay = 0): Step[] =>
  elements.map((each) => () => void play(each, { opacity: (left) => 1 - left }, "swift", { delay }))

interface Around {
  /** How far what is above has to come. */
  above: Offset
  hasLogo: boolean
  /** Whether the last page still has a bar over the top of this one. */
  isCovered: boolean
}
function around(last: Passage, { was, now }: Both, carried: Carried[], { above, hasLogo, isCovered }: Around): Step[] {
  const [article, row] = [now.element.closest("article"), now.element.closest(".question-row")]
  const own = carried.map(({ element }) => element)
  const isNewBar = !isWide() && !hasLogo
  const fits = whenTheyFit({ was, now }, above)
  const steps: Step[] = isNewBar && !isCovered ? fadeIn(all("main header").filter(isInView)) : []
  let by = above
  for (const element of inOrder([...parts(own, `${RISES}, [data-toolbar]`), ...own])) {
    const mine = carried.find((each) => each.element === element)
    if (mine) {
      by = mine.below
      continue
    }
    if (element.matches("[data-toolbar]")) {
      const step = moveToolbar(by.y, "glide")
      if (step) steps.push(step)
      if (step || !isCovered) steps.push(...fadeIn([element], CROSSING))
      continue
    }
    const { top, bottom, left, right, width } = element.getBoundingClientRect()
    const isSeen = width > 0 && Math.max(bottom, bottom + by.y) > 0 && Math.min(top, top + by.y) < innerHeight
    if (!isSeen || isAlike(element, last) || getComputedStyle(element).opacity === "0") continue
    const isInBar = element.closest("header") !== null
    if (isInBar && isNewBar) continue
    let delay = CROSSING
    // The logo has to make room first.
    if (isInBar && !isWide()) delay = PASSED
    if (row && element.matches(".meta")) delay = Math.max(TIGHT, fits > 0 ? fits + GONE : 0)
    // At the end of the line, the words have to become small enough first.
    if (row && isWide() && element.matches(".answers")) {
      const line = now.lines[0]?.ends.at(-1) ?? 0
      const end = (way: number) => now.box.left + above.x * way + line * between(was.size / now.size, 1, way)
      delay = until("glide", (way) => end(way) < left - 12)
    }
    // Beside it, only what is close by keeps to its side, such as the mark in front of it. Nothing begins off the screen.
    const isMark = element.matches("svg")
    const isBeside = article?.contains(element) || isMark || (!isWide() && element.matches(".meta"))
    let x = isBeside && right + by.x <= innerWidth ? by.x : 0
    if (isMark && left + x < 0) {
      x = 0
      delay = until("glide", (way) => now.box.left + above.x * way > right + 4)
    }
    const from = { x, y: by.y }
    if (!onlyFades(element)) steps.push(() => run(element, { transform: moved(from) }, "glide"))
    steps.push(...fadeIn([element], delay))
  }
  return steps
}

/**
 * The last page goes along with what you have picked, and is gone at once. Without it, there would be
 * a hole for a moment. By now it has left the page, so nobody else needs any of this any more.
 */
function leave({ pieces, seen }: Passage, { was, now }: Both, bars: Piece[], carried: Carried[], by: Offset): Step {
  return () => {
    const layer = (name: string) => {
      const ghost = document.createElement("div")
      ghost.className = `ghost ${name}`
      ghost.setAttribute("aria-hidden", "true")
      ghost.inert = true
      return ghost
    }
    const [page, bar, moving] = [layer("page"), layer("on-top"), document.createElement("div")]
    let list: HTMLElement | undefined
    const put = ({ element, box, margins }: Piece, onto: HTMLElement) => {
      const isRow = element.matches(".question-row")
      if (isRow && list) return list.append(element)
      const place = document.createElement(isRow ? "ol" : "div")
      if (isRow) list = place
      place.className = isRow ? "question-list" : ""
      const [left, top] = [box.left - margins.left, box.top - margins.top]
      const width = box.width + margins.left + margins.right
      place.style.cssText = `position: absolute; left: ${left}px; top: ${top}px; width: ${width}px; padding: 0`
      place.append(element)
      onto.append(place)
    }
    const others = pieces.filter(({ isBar }) => !isBar)
    // What others went by below is still above them.
    for (const piece of [...others.filter(({ isAbove }) => !isAbove), ...others.filter(({ isAbove }) => isAbove)])
      put(piece, moving)
    // A bar at the top stays there. On a wide screen the one that all pages have never goes.
    const stuck = isWide() ? pieces.filter(({ isBar, element }) => isBar && !element.matches("header")) : bars
    for (const piece of stuck) put(piece, bar)
    page.append(moving)
    document.body.append(page, bar)
    for (const [element, left] of pieces.flatMap(({ scrolled }) => scrolled)) element.scrollLeft = left

    // There would be two of what goes its own way. Of the answers, only the bar is the same on both.
    was.element.style.visibility = "hidden"
    const [answers, below] = [seen.get(answersOf(now.element.dataset.shared!))?.element, carried[1]?.below]
    if (answers && below) {
      const same = answers.querySelector<HTMLElement>(answers.hasAttribute("data-answered") ? ".bar" : ".answers")
      ;(same ?? answers).style.visibility = "hidden"
      play(answers, { transform: (left) => `translateY(${(below.y - by.y) * (left - 1)}px)` }, "glide")
    }
    // Nobody should take these for what the new page has.
    for (const ghost of [page, bar])
      for (const name of MARKS) for (const each of ghost.querySelectorAll(`[${name}]`)) each.removeAttribute(name)
    play(moving, { transform: (left) => `translateY(${by.y * (left - 1)}px)` }, "glide")
    for (const ghost of [page, bar]) {
      const { lasts: time } = play(ghost, { opacity: (left) => left }, "vanish", { leaves: true })
      setTimeout(() => ghost.remove(), time)
    }
  }
}
const MARKS = ["id", "data-list", "data-toolbar", "data-moves", "data-shared", "data-question", "data-row", "data-end"]

/** Something that has its place on both pages, and goes to where that is now. */
interface Stayed {
  element: HTMLElement
  by: Offset
  steps: Step[]
}
function stay(element: HTMLElement, last: Stay | undefined): Stayed | null {
  if (!last || !isInView(element)) return null
  const { box, scroll, filled } = last
  const { left, top } = element.getBoundingClientRect()
  const by = { x: box.left - left, y: box.top - top }
  if (Math.hypot(by.x, by.y) > NEAR) return null
  const steps: Step[] = []
  if (Math.hypot(by.x, by.y) > 0.5) steps.push(() => run(element, { transform: moved(by) }, "glide"))
  const chips = chipsIn(element)
  const [was, is] = [chips[filled], chips.find(isFilled)]
  // Without a topic to bring to the middle, there is no reason to move.
  if (!is) element.scrollLeft = scroll
  const aside = { x: element.scrollLeft - scroll, y: 0 }
  const row = chips[0]?.parentElement
  if (row && Math.abs(aside.x) > 0.5) steps.push(() => run(row, { transform: moved(aside) }, "glide"))
  if (row && was && is && was !== is && !isCalm()) steps.push(refill(row, was, is))
  return { element, by, steps }
}

/** The filling goes from the topic you were in to the one you are in now, and the words change their colour as it passes. */
function refill(row: HTMLElement, was: HTMLElement, is: HTMLElement): Step {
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

/** What the bar at the top had on the last page as well. */
const isAlike = ({ dataset: { same } }: HTMLElement, { alike }: Passage) => same !== undefined && alike.has(same)
/** In that bar everything has its place, and only comes and goes. */
const onlyFades = (element: HTMLElement) => element.closest("[data-rise='fade']") !== null

/** What is on the page. Whatever holds something that has a way of its own to go is taken apart, or that would move twice. */
function parts(own: HTMLElement[], what = RISES): HTMLElement[] {
  const apart = (element: Element): HTMLElement[] => {
    if (own.includes(element as HTMLElement)) return []
    const isApart = element.matches("[data-apart]") || own.some((each) => element.contains(each))
    return isApart ? [...element.children].flatMap(apart) : [element as HTMLElement]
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
function again({ rows, start, edge }: Passage): Step[] {
  const wasInView = (row: HTMLElement) => {
    const { top = 0, height = 0 } = rows.get(row) ?? {}
    return top + height > edge && top < innerHeight
  }
  const questions = all("main .question-row")
  const seen = questions.filter(isInView)
  const tops = seen
    .filter(wasInView)
    .map((row) => rows.get(row)!.top)
    .filter((top) => top < innerHeight - 100)
  const makeRoom = tops.length * 2 > seen.length && tops.every((top, i) => i === 0 || top > tops[i - 1]!)
  // A short list ends further up, and the page with it. Then what is above the list comes down into view together with it.
  const down = start - startOfList()
  const toolbar = moveToolbar(down, "glide")
  const above =
    Math.abs(down) < 0.5 ? [] : all("main [data-moves]").filter((each) => isInView(each) && isAboveList(each))
  const page = above.map(
    (each) => () => run(each, { transform: (left) => `translateY(${left}px)` }, "glide", { from: down }),
  )
  if (toolbar) page.push(toolbar)
  let order = 0
  // What is below the list may be in the way of all this.
  page.push(
    ...all("main [data-end]")
      .filter(isInView)
      .map((each) => appear(each, 0, { waits: true })),
  )
  if (!makeRoom) return [...page, ...seen.map((row) => appear(row, order++))]
  // Those that go out of view are still there on their way, or the screen would be empty where they were.
  const steps = questions
    .filter((row) => isInView(row) || wasInView(row))
    .map((row) => {
      const by = (rows.get(row)?.top ?? Number.POSITIVE_INFINITY) - row.getBoundingClientRect().top
      if (Math.abs(by) > innerHeight) return appear(row, order++, { waits: true })
      return () => run(row, { transform: (left: number) => `translateY(${left}px)` }, "glide", { from: by })
    })
  return [...page, ...steps]
}

/** Whether something is above the list and goes up and down with the page. */
function isAboveList(element: HTMLElement): boolean {
  const bar = document.querySelector("[data-toolbar]")
  const isBefore = bar && element.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING
  return Boolean(isBefore) && getComputedStyle(element).position !== "sticky"
}

/**
 * From one list to another, the page is the same around what you have picked. The word on it
 * becomes the heading, and a heading becomes the word on its chip again. If the toolbar has to make
 * room for that, the rest goes with it, as one page.
 */
function nextTo(last: Passage, staying: Stayed[]): Step[] {
  const isStaying = (within: string | undefined) => staying.some(({ element }) => element.dataset.stays === within)
  const steps = staying.flatMap(({ steps }) => steps)
  const own = staying.map(({ element }) => element)
  const ways: Both[] = []
  for (const name of [last.picked, last.left]) {
    const both = onBoth(last, name)
    if (!both || isStaying(both.was.within) || isStaying(both.now.within)) continue
    ways.push(both)
    // A chip comes up like any other. Only its word is still on its way.
    if (both.now.element.closest(".chips")) steps.push(lands(both))
    else {
      steps.push(goes(both, offset(both), { isPast: true }))
      own.push(both.now.element)
    }
  }
  const shift = staying.find(({ element }) => element.matches("[data-toolbar]"))?.by.y
  return [...steps, ...afresh(last, own, ways, shift)]
}

/** Another page altogether, apart from what has a way of its own to go. What is in the way of that waits until it has passed. */
function afresh(last: Passage, own: HTMLElement[] = [], ways: Both[] = [], shift = 0): Step[] {
  const boxes = ways.flatMap(({ was, now }) => [was.box, now.box])
  const [from, to] = [Math.min(...boxes.map(({ top }) => top)), Math.max(...boxes.map(({ bottom }) => bottom))]
  const isInTheWay = (element: HTMLElement) => {
    const { top, bottom } = element.getBoundingClientRect()
    return top < to && bottom > from
  }
  let order = 0
  return parts(own)
    .filter((element) => isInView(element) && !isAlike(element, last))
    .map((element) => {
      // On a phone the logo may have to make room first.
      const waits = isInTheWay(element) || (element.dataset.same !== undefined && !isWide())
      return appear(element, waits ? 0 : order++, { waits, shift })
    })
}

/** Something new comes up, a moment after what is above it, or once what is on its way through here has passed. */
function appear(element: HTMLElement, order: number, { waits = false, shift = 0 } = {}): Step {
  const opacity = (left: number) => 1 - (left / RISE) * (waits ? 1 : 1 - FAINT)
  const transform = (left: number) => `translateY(${left}px)`
  const how = { from: RISE, delay: Math.min(order, LAST) * STEP + (waits ? PASSED : 0) }
  if (onlyFades(element)) return () => play(element, { opacity }, "swift", how)
  if (Math.abs(shift) < 0.5) return () => run(element, { opacity, transform }, "swift", how)
  return () => {
    run(element, { transform }, "glide", { from: shift })
    play(element, { opacity }, "swift", how)
  }
}

/** The first line of a text goes from where its first line was. */
function offset({ was, now }: Both): Offset {
  const x = was.box.left - now.box.left
  const y = was.box.top + was.line / 2 - now.box.top - ((now.line / 2) * was.size) / now.size
  return { x, y }
}

/**
 * Shows something on its way from where it was on the last page, and from how large it was there.
 * It may be broken into lines differently now. The words that stay on their line are there all the
 * time. The others stay where they were until there is room for them on their new line, because
 * while it is still larger they would run off the screen. Then the one goes over into the other.
 */
function goes({ was, now }: Both, { x, y }: Offset, { isPast = false } = {}): Step {
  const { element } = now
  const larger = was.size / now.size
  const isText = Math.abs(larger - 1) > 0.01
  if (!isText && Math.hypot(x, y) < 0.5) return () => {}
  const scale = (left: number) => between(larger, 1, left)
  // Out of a row of words, it leaves the row before it goes to the side.
  const yet = (left: number) => y * (isPast ? left ** 3 : left)
  const transform = (left: number) => `translate(${x * left}px, ${yet(left)}px) scale(${scale(left)})`
  return () => {
    run(element, { transform }, "glide")
    if (!isText || isCalm()) return
    const holder = element.closest<HTMLElement>(".question-row, [data-row]") ?? element
    holder.dataset.carried = isPast ? "past" : ""
    setTimeout(() => delete holder.dataset.carried, lasts("glide"))

    const alike = alikeUpTo(was.lines, now.lines)
    const { lines, words } = alike
    if (lines === was.lines.length && lines === now.lines.length) return
    const rest = setApart(element, now.lines.slice(0, lines).reduce((sum, { words }) => sum + words.length, 0) + words)
    const delay = whenTheyFit({ was, now }, { x, y })
    if (rest) {
      const how = { delay: delay + CROSSING }
      const { lasts: time } = play(rest, { opacity: (left) => 1 - left }, "swift", how)
      setTimeout(() => joinAgain(rest), time + 50)
    }
    const ghost = asBefore(was, now, alike)
    document.body.append(ghost)
    play(ghost, { transform }, "glide")
    const { lasts: time } = play(ghost, { opacity: (left) => left * was.rest }, "vanish", { delay, leaves: true })
    setTimeout(() => ghost.remove(), time)
  }
}
/** When there is room for the words that are on another line now, in seconds. */
function whenTheyFit({ was, now }: Both, { x }: Offset): number {
  const { lines } = alikeUpTo(was.lines, now.lines)
  const longest = Math.max(0, ...now.lines.slice(lines).map(({ ends }) => ends.at(-1)!))
  const end = (left: number) => now.box.left + x * left + longest * between(was.size / now.size, 1, left)
  return until("glide", (left) => end(left) <= innerWidth - EDGE)
}
/** Words keep this far from the edge of the screen, in pixels. */
const EDGE = 8

/**
 * A heading becomes the word on its chip again. The row the chip is in would cut it off on its way
 * there, so it goes by itself, and the chip waits for it.
 */
function lands(both: Both): Step {
  const { was, now } = both
  const { x, y } = offset(both)
  // It goes to the side first, above the others, and then into its place among them.
  const transform = (left: number) =>
    `translate(${x * left ** 3}px, ${y * left}px) scale(${between(was.size / now.size, 1, left)})`
  return () => {
    if (isCalm()) return
    const ghost = asBefore(was, now)
    ghost.dataset.past = ""
    document.body.append(ghost)
    now.element.style.visibility = "hidden"
    const { lasts: time } = play(ghost, { transform }, "glide", { leaves: true })
    setTimeout(() => {
      ghost.remove()
      now.element.style.visibility = ""
    }, time)
  }
}
