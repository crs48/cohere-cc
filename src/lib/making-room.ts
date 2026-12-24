import { type RefObject, useLayoutEffect, useRef } from "react"
import { type Playing, play } from "./motion"

/** Each row says who it is with `data-key`, or it is a question. */
const nameOf = ({ dataset }: HTMLElement): string => (dataset.key ?? dataset.question)!

/** How far down in its list a row is. While the list is on its way itself, a browser counts from there, and otherwise from further out. */
const topIn = (list: HTMLElement, row: HTMLElement): number =>
  row.offsetTop - (row.offsetParent === list ? 0 : list.offsetTop)

/** Rows on their way, and how far they still have to go, in pixels. */
const underway = new WeakMap<Element, Playing>()

/** Lets the rows of a short list make room for each other while some of them come and others go. */
export function useMakingRoom(list: RefObject<HTMLElement | null>): void {
  const last = useRef<Map<string, number>>(undefined)
  useLayoutEffect(() => {
    const before = last.current
    const rows = ([...(list.current?.children ?? [])] as HTMLElement[]).map((row) => {
      const [name, top] = [nameOf(row), topIn(list.current!, row)]
      return { row, name, top, height: row.offsetHeight, was: before?.get(name) }
    })
    last.current = new Map(rows.map(({ name, top }) => [name, top]))
    if (!before) return
    // First it is clear for each of them how far it has to go, from where you see it now.
    const ways = rows.map(({ row, top, was }) => {
      if (was === undefined) return null
      const { left, speed } = underway.get(row)?.now() ?? { left: 0, speed: 0 }
      return { from: was - top + left, speed }
    })
    rows.forEach(({ row, top, height }, i) => {
      const way = ways[i]
      if (way) {
        if (Math.abs(way.from) > 0.4)
          underway.set(row, play(row, { transform: (left) => `translateY(${left}px)` }, "glide", way))
        return
      }
      const come = { opacity: (left: number) => 1 - left, transform: (left: number) => `translateY(${left * 6}px)` }
      play(row, come, "swift")
      // What is below it makes room, and uncovers it on its way. So nobody reads one text through another.
      const next = ways.findIndex((each, n) => n > i && each !== null)
      const { from = 0, speed = 0 } = ways[next] ?? {}
      if (from >= 0) return
      const covered = (left: number) => top + height - (rows[next]!.top + left)
      play(row, { clipPath: (left) => `inset(-1rem -1rem ${Math.max(-16, covered(left))}px)` }, "glide", {
        from,
        speed,
      })
    })
  })
}
