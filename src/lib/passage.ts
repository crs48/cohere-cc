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
  /** What need not come up on the next page, because it was there already, such as the search. */
  alike: Set<string | undefined>
  /** What is above the question you open, from top to bottom. It leaves the page the way that one goes. */
  above: Piece[]
  rows: Map<HTMLElement, Spot>
  /** How far down on the screen the list began. */
  start: number
}
interface Piece {
  element: HTMLElement
  box: DOMRect
  /** Whatever in it was scrolled to the side, and how far. */
  scrolled: [HTMLElement, number][]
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
  /** How large its letters are and how high its lines, in pixels on the screen. */
  size: number
  line: number
  lines: Line[]
  /** It may still be on its way itself. Then it is not yet as large as its style says. */
  scale: number
  style: string
  /** What it was a part of, if that may stay. */
  within: string | undefined
  /** How much could be seen of the words that had not come into view yet. */
  rest: number
}
/** One line of a text: its words, and where each of them ends, in pixels from where the line begins. */
interface Line {
  words: string[]
  ends: number[]
}

/** What comes up when a page opens, from top to bottom. */
const RISES = ".question-row, article .answers, [data-rise]"
/**
 * How far it comes up, in pixels, and how much of it can be seen at first, so that the page is never
 * blank. Then how long each waits for the one before it, and what is in somebody's way, in seconds.
 */
const RISE = 8
const FAINT = 0.65
const STEP = 0.008
const LAST = 12
const PASSED = 0.09

let passage: Passage | null = null

leaving.tell = (from, to, shown) => {
  for (const ghost of document.querySelectorAll(".ghost")) ghost.remove()
  if (shown) passage = null
  else if (from.path === to.path) passage = { ...NOTHING, same: true, rows: places(), start: startOfList() }
  else {
    const picked = subject(to)
    passage = { ...NOTHING, picked, seen: whatIsSeen(from, to), stays: whatStays(), above: whatIsAbove(picked) }
    passage.alike = new Set(
      all("main [data-same]")
        .filter(isInView)
        .map(({ dataset }) => dataset.same),
    )
  }
}
const NOTHING: Passage = {
  same: false,
  picked: "",
  seen: new Map(),
  stays: new Map(),
  alike: new Set(),
  above: [],
  rows: new Map(),
  start: 0,
}
const all = (what: string) => [...document.querySelectorAll<HTMLElement>(what)]
const startOfList = (): number => document.querySelector("[data-list]")?.getBoundingClientRect().top ?? 0

/** The name of what a page is about: a question, a topic or somebody. */
const subject = ({ path }: Place): string => (/^\/[qtu]\/[^/]+$/.test(path) ? path.slice(1) : "")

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
const named = (name: string) => all(`main [data-shared="${name}"]`)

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
  return new Map(
    all(STAYS)
      .filter(isInView)
      .map((element) => {
        const filled = chipsIn(element).findIndex(isFilled)
        return [element.dataset.stays!, { box: element.getBoundingClientRect(), scroll: element.scrollLeft, filled }]
      }),
  )
}

/** What a page consists of. */
const PIECES = "article, [data-moves], [data-toolbar], .question-row"

function whatIsAbove(name: string): Piece[] {
  const row = named(name)[0]?.closest<HTMLElement>(".question-row")
  if (!row) return []
  const { top } = row.getBoundingClientRect()
  return all(`main :is(${PIECES})`)
    .filter((each) => isInView(each) && !each.parentElement!.closest(PIECES))
    .map((element) => ({ element, box: element.getBoundingClientRect(), scrolled: sideways(element) }))
    .filter(({ box }) => box.top < top)
}
const sideways = (element: HTMLElement): Piece["scrolled"] =>
  [...element.querySelectorAll<HTMLElement>("[data-stays]")]
    .filter(({ scrollLeft }) => scrollLeft > 0)
    .map((each) => [each, each.scrollLeft])

function lookAt(element: HTMLElement): Seen {
  if (element instanceof HTMLTextAreaElement) return written(element)
  const { fontSize, lineHeight, fontWeight, letterSpacing, color, textWrap } = getComputedStyle(element)
  const box = element.getBoundingClientRect()
  const scale = element.offsetWidth > 0 ? box.width / element.offsetWidth : 1
  const rest = element.querySelector(".rest")
  return {
    box,
    text: element.textContent ?? "",
    size: Number.parseFloat(fontSize) * scale,
    line: Number.parseFloat(lineHeight) * scale,
    lines: linesOf(element),
    rest: rest ? Number(getComputedStyle(rest).opacity) : 1,
    scale,
    within: element.closest<HTMLElement>("[data-stays]")?.dataset.stays,
    style: `font: ${fontWeight} ${fontSize} / ${lineHeight} var(--font-sans); letter-spacing: ${letterSpacing}; color: ${color}; text-wrap: ${textWrap}`,
  }
}

/** The pieces of text in an element. There is more than one if a browser has translated the page. */
function textsIn(element: Element): Text[] {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const found: Text[] = []
  while (walker.nextNode()) found.push(walker.currentNode as Text)
  return found
}
const wordsOf = (text: Text) => [...text.data.matchAll(/\S+/g)]

/** How a text is broken into lines. */
function linesOf(element: HTMLElement): Line[] {
  const { left } = element.getBoundingClientRect()
  const lines: Line[] = []
  const range = document.createRange()
  let last = Number.NEGATIVE_INFINITY
  for (const text of textsIn(element)) {
    for (const { 0: word, index } of wordsOf(text)) {
      range.setStart(text, index)
      range.setEnd(text, index + word.length)
      const box = range.getClientRects()[0]
      if (!box) continue
      if (box.top - last > box.height / 2) lines.push({ words: [], ends: [] })
      last = box.top
      const line = lines.at(-1)!
      line.words.push(word)
      line.ends.push(box.right - left)
    }
  }
  return lines
}

/** How far two texts have their words in the same places: so many lines, and so many words on the one after that. */
function alikeUpTo(then: Line[], now: Line[]): { lines: number; words: number } {
  let lines = 0
  const isSame = () => then[lines]!.words.join(" ") === now[lines]!.words.join(" ")
  while (then[lines] && now[lines] && isSame()) lines++
  return { lines, words: Math.min(then[lines]?.words.length ?? 0, now[lines]?.words.length ?? 0) }
}

/** Sets the words from this one on apart, so that they can come into view by themselves. */
function setApart(element: Element, from: number): HTMLElement | null {
  const [text, ...others] = textsIn(element)
  const index = text && wordsOf(text)[from]?.index
  if (!index || others.length > 0) return null
  const rest = document.createElement("span")
  rest.className = "rest"
  const words = text.splitText(index)
  words.replaceWith(rest)
  rest.append(words)
  return rest
}
function joinAgain(rest: HTMLElement): void {
  const parent = rest.parentNode
  rest.replaceWith(...rest.childNodes)
  parent?.normalize()
}

/** For a browser, what you have written in a field is not on the page. So it is put there for a moment. */
function written(field: HTMLTextAreaElement): Seen {
  const { left, top, width } = field.getBoundingClientRect()
  const { font, color, letterSpacing, paddingLeft, paddingTop } = getComputedStyle(field)
  const [beside, above] = [Number.parseFloat(paddingLeft), Number.parseFloat(paddingTop)]
  const words = document.createElement("div")
  words.textContent = field.value
  Object.assign(words.style, {
    position: "fixed",
    left: `${left + beside}px`,
    top: `${top + above}px`,
    width: `${width - 2 * beside}px`,
    font,
    color,
    letterSpacing,
  })
  document.body.append(words)
  const seen = lookAt(words)
  words.remove()
  return seen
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
  for (const element of all(STAYS)) {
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
    const end = (left: number) =>
      now.box.left + by.x * left + (now.lines[0]?.ends.at(-1) ?? 0) * between(larger, 1, left)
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
  if (last.same) steps.push(...again(last))
  else if (above && !isAmongLists && carried[0]!.element.dataset.shared!.startsWith("q/")) {
    steps.push(...around(last, carried, above))
    if (last.above.length > 0) steps.push(leave(last.above, above))
  } else steps.push(...afresh(last, staying, carried, shift, isAmongLists))
  for (const step of steps) step()
}

/**
 * What was above a question goes along with it and is gone at once. Without it, there would be a
 * hole for a moment. The last page is gone, so nobody else needs any of this any more.
 */
function leave(above: Piece[], by: Offset): () => void {
  return () => {
    const old = document.createElement("div")
    old.className = "ghost page"
    old.setAttribute("aria-hidden", "true")
    old.inert = true
    const moving = document.createElement("div")
    old.append(moving)
    let list: HTMLElement | undefined
    for (const { element, box } of above) {
      const isRow = element.matches(".question-row")
      if (isRow && list) list.append(element)
      else {
        const place = document.createElement(isRow ? "ol" : "div")
        if (isRow) list = place
        place.className = isRow ? "question-list" : ""
        place.style.cssText = `position: absolute; left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; padding: 0`
        place.append(element)
        // The bar that was at the top stays there, and the questions go under it.
        ;(element.matches("[data-stuck]") ? old : moving).append(place)
      }
    }
    document.body.append(old)
    for (const [element, left] of above.flatMap(({ scrolled }) => scrolled)) element.scrollLeft = left
    // Nobody should take these for what the new page has.
    for (const name of MARKS) for (const each of old.querySelectorAll(`[${name}]`)) each.removeAttribute(name)
    play(moving, { transform: (left) => `translateY(${by.y * (left - 1)}px)` }, "glide")
    const { lasts: time } = play(old, { opacity: (left) => left }, "vanish", { leaves: true })
    setTimeout(() => old.remove(), time)
  }
}
const MARKS = ["data-list", "data-toolbar", "data-moves"]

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
function around(last: Passage, carried: Carried[], above: Offset): (() => void)[] {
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
    if (!isSeen || isAlike(element, last) || getComputedStyle(element).opacity === "0") continue
    // Beside it, only what is close by keeps to its side, such as the mark in front of it. Nothing begins off the screen.
    const isBeside = article?.contains(element) || element.matches(isWide() ? "svg" : "svg, .meta")
    const by = { x: isBeside && right + along.x <= innerWidth ? along.x : 0, y: along.y }
    // The old words are still there for a moment, and so is what was above them.
    const isUnder = (then?: DOMRect) =>
      then && top + along.y < then.bottom && bottom + along.y > then.top && left < then.right && right > then.left
    const old = [...carried.map(({ boxes: [then] }) => then), ...last.above.map(({ box }) => box)]
    let delay = element.dataset.same || (!element.matches(".lens") && old.some(isUnder)) ? PASSED : 0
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

/** What the bar at the top had on the last page as well. Anything else there comes once the logo has made room for it. */
const isAlike = ({ dataset: { same } }: HTMLElement, { alike }: Passage) => same !== undefined && alike.has(same)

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
function again({ rows, start }: Passage): (() => void)[] {
  const wasInView = (row: HTMLElement) => {
    const { top = 0, height = 0 } = rows.get(row) ?? {}
    return top + height > 0 && top < innerHeight
  }
  const questions = all("main .question-row")
  const seen = questions.filter(isInView)
  const tops = seen.flatMap((row) => rows.get(row)?.top ?? []).filter((top) => top < innerHeight - 100)
  const makeRoom = tops.length * 2 > seen.length && tops.every((top, i) => i === 0 || top > tops[i - 1]!)
  const toolbar = moveToolbar(start - startOfList(), "glide")
  let order = 0
  if (!makeRoom) return [...(toolbar ? [toolbar] : []), ...seen.map((row) => appear(row, order++))]
  // Those that go out of view are still there on their way, or the screen would be empty where they were.
  const steps = questions
    .filter((row) => isInView(row) || wasInView(row))
    .map((row) => {
      const by = (rows.get(row)?.top ?? Number.POSITIVE_INFINITY) - row.getBoundingClientRect().top
      if (Math.abs(by) > innerHeight) return appear(row, order++, { waits: true })
      return () => run(row, { transform: (left: number) => `translateY(${left}px)` }, "glide", { from: by })
    })
  return toolbar ? [toolbar, ...steps] : steps
}

/**
 * Another page altogether, apart from what has a way of its own to go. From one list to the next, what
 * is in its way waits until it has passed. If the toolbar has to make room, the rest goes with it, as one page.
 */
function afresh(
  last: Passage,
  staying: HTMLElement[],
  carried: Carried[],
  shift: number,
  isAmongLists: boolean,
): (() => void)[] {
  const boxes = carried.flatMap(({ boxes }) => boxes)
  const [from, to] = [Math.min(...boxes.map(({ top }) => top)), Math.max(...boxes.map(({ bottom }) => bottom))]
  const isInTheWay = (element: HTMLElement) => {
    if (element.dataset.same) return true
    const { top, bottom, left, right } = element.getBoundingClientRect()
    if (isAmongLists) return top < to && bottom > from
    // Elsewhere, only what the words go right across, such as the mark in front of them.
    const [x, y] = [(left + right) / 2, (top + bottom) / 2]
    const isCrossed = ({ boxes }: Carried) =>
      boxes.some((box) => box.left < x) &&
      boxes.some((box) => box.right > x) &&
      boxes.some((box) => box.top < y) &&
      boxes.some((box) => box.bottom > y)
    return carried.some(isCrossed)
  }
  let order = 0
  return parts([...staying, ...carried.map(({ element }) => element)])
    .filter((element) => isInView(element) && !isAlike(element, last))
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
 * It may be broken into lines differently now. The words that stay on their line are there all the
 * time. The others fade where they were, and come into view on their new line as soon as there is
 * room for them, because while it is still larger they would run off the screen.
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

  const holder = element.closest<HTMLElement>(".question-row, [data-row]") ?? element
  holder.dataset.carried = ""
  setTimeout(() => delete holder.dataset.carried, lasts("glide"))
  const { lines, words } = alikeUpTo(then.lines, now.lines)
  if (lines === then.lines.length && lines === now.lines.length) return
  const before = now.lines.slice(0, lines).reduce((sum, { words }) => sum + words.length, 0) + words
  const rest = setApart(element, before)
  if (rest) {
    const longest = Math.max(...now.lines.slice(lines).map(({ ends }) => ends.at(-1)!))
    const fits = (left: number) => now.box.left + x * left + longest * scale(left) <= innerWidth
    const { lasts: time } = play(rest, { opacity: (left) => 1 - left }, "swift", {
      delay: Math.max(PASSED, until("glide", fits)),
    })
    setTimeout(() => joinAgain(rest), time + 50)
  }

  // What stays is not on the old one, or there would be two of it.
  const line = then.line / then.scale
  const [above, below] = [lines * line, (lines + 1) * line]
  const same = words > 0 ? (then.lines[lines]!.ends[words - 1]! + 1) / then.scale : 0
  const ghost = document.createElement("div")
  ghost.className = "ghost"
  ghost.dataset.text = then.text
  ghost.setAttribute("aria-hidden", "true")
  ghost.style.cssText = `${then.style}; left: ${then.box.left}px; top: ${then.box.top}px; width: ${then.box.width / then.scale}px`
  ghost.style.clipPath = `polygon(${same}px ${above}px, 100% ${above}px, 100% 100%, 0 100%, 0 ${below}px, ${same}px ${below}px)`
  document.body.append(ghost)
  const follow = (left: number) => {
    const own = scale(left) / larger
    const down = now.box.top + yet(left) + (now.line / 2) * scale(left) - (then.line / 2) * own - then.box.top
    return `translate(${x * (left - 1)}px, ${down}px) scale(${own * then.scale})`
  }
  play(ghost, { transform: follow }, "glide")
  const { lasts: time } = play(ghost, { opacity: (left) => left * then.rest }, "vanish", { leaves: true })
  setTimeout(() => ghost.remove(), time)
}
