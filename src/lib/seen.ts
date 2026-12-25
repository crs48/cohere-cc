/** What something looked like on the last page, so that the next one can show where it has gone. */
export interface Seen {
  element: HTMLElement
  box: DOMRect
  /** How large its letters are and how high its lines, in pixels on the screen. */
  size: number
  line: number
  lines: Line[]
  weight: number
  color: string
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

export function isInView(element: Element): boolean {
  const { top, bottom, left, right, width } = element.getBoundingClientRect()
  return width > 0 && bottom > 0 && top < innerHeight && right > 0 && left < innerWidth
}

export function lookAt(element: HTMLElement): Seen {
  if (element instanceof HTMLTextAreaElement) return written(element)
  const { fontSize, lineHeight, fontWeight, letterSpacing, color } = getComputedStyle(element)
  const box = element.getBoundingClientRect()
  // It may still be on its way itself. Then it is not yet as large as its style says.
  const scale = element.offsetWidth > 0 ? box.width / element.offsetWidth : 1
  const rest = element.querySelector(".rest")
  return {
    element,
    box,
    size: Number.parseFloat(fontSize) * scale,
    line: Number.parseFloat(lineHeight) * scale,
    lines: linesOf(element),
    weight: Number(fontWeight),
    color,
    rest: rest ? Number(getComputedStyle(rest).opacity) : 1,
    within: element.closest<HTMLElement>("[data-stays]")?.dataset.stays,
    style: `font: ${fontWeight} ${fontSize} / ${lineHeight} var(--font-sans); letter-spacing: ${letterSpacing}; color: ${color}`,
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
  return { ...seen, element: field }
}

/** How far two texts have their words in the same places: so many lines, and so many words on the one after that. */
export function alikeUpTo(then: Line[], now: Line[]): { lines: number; words: number } {
  let lines = 0
  const isSame = () => then[lines]!.words.join(" ") === now[lines]!.words.join(" ")
  while (then[lines] && now[lines] && isSame()) lines++
  return { lines, words: Math.min(then[lines]?.words.length ?? 0, now[lines]?.words.length ?? 0) }
}

/** Sets the words from this one on apart, so that they can come into view by themselves. */
export function setApart(element: Element, from: number): HTMLElement | null {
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
export function joinAgain(rest: HTMLElement): void {
  const parent = rest.parentNode
  rest.replaceWith(...rest.childNodes)
  parent?.normalize()
}

/**
 * The words as they were broken into lines before, but otherwise as they look now. So the two of
 * them are one and the same wherever nothing has changed. What stays in its place is left out, or
 * there would be two of it.
 */
export function asBefore(then: Seen, now: Seen, { lines, words } = { lines: 0, words: 0 }): HTMLElement {
  const line = (then.line * now.size) / then.size
  // The first lines of both are in line.
  const down = (now.line - line) / 2
  const [above, below, end] = [lines, lines + 1, then.lines.length + 1].map((n) => down + n * line)
  const same = words > 0 ? (now.lines[lines]?.ends[words - 1] ?? 0) + 1 : 0
  const right = "calc(100% + 1rem)"
  const ghost = document.createElement("div")
  ghost.className = "ghost"
  ghost.dataset.text = then.lines.map(({ words }) => words.join(" ")).join("\n")
  ghost.setAttribute("aria-hidden", "true")
  ghost.style.cssText = `${now.style}; left: ${now.box.left}px; top: ${now.box.top}px; --line: ${line}px; --down: ${down}px`
  ghost.style.clipPath = `polygon(${same}px ${above}px, ${right} ${above}px, ${right} ${end}px, -1rem ${end}px, -1rem ${below}px, ${same}px ${below}px)`
  return ghost
}
