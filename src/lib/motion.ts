import { spring } from "motion"
import { animate } from "motion/mini"

/**
 * How things move here. Everything is on one of these springs, so that it all feels as if it were
 * made of the same material. A movement is worked out ahead, frame by frame, and handed to the
 * browser, which plays it off the main thread. So it stays smooth while the page is busy, and it
 * is the same movement in a browser that has never heard of springs.
 */
const SPRINGS = {
  /** What is not wanted any more is out of the way at once. */
  vanish: { visualDuration: 0.07, bounce: 0 },
  /** Follows a key or a pointer: it has to be there before you wonder where it is. */
  swift: { visualDuration: 0.16, bounce: 0 },
  /** The list moving on, and an answer turning into a result. */
  glide: { visualDuration: 0.34, bounce: 0 },
  /** Numbers. They have to stand still by the time you read them. */
  count: { visualDuration: 0.24, bounce: 0 },
  /** Something small that arrives: the tick in its circle. */
  pop: { visualDuration: 0.3, bounce: 0.45 },
  /** Something you let go of. */
  settle: { visualDuration: 0.32, bounce: 0.2 },
} as const
export type Feel = keyof typeof SPRINGS

const STEP_MS = 10
const CALM_MS = 120
/** The browser gets every point of the first tenth of a second. After that a spring runs ever straighter, and fewer will do. */
const isNeeded = (n: number, last: number): boolean => n <= 10 || n % (n <= 24 ? 2 : 4) === 0 || n === last

const reduced = matchMedia("(prefers-reduced-motion: reduce)")
/** Whether somebody has asked for less motion. Then things only fade. */
export const isCalm = (): boolean => reduced.matches

/** What something looks like with `left` still to go: 1 at first, 0 in the end, when it is as the page says it is. */
export type Frames = Record<string, (left: number) => string | number>

export interface Playing {
  /** From now until it is over, in milliseconds. */
  lasts: number
  /** How far it still has to go right now, and how fast that changes, per second. */
  now(): { left: number; speed: number }
  cancel(): void
}

interface Options {
  /** For something that is given in pixels rather than in parts of the whole. */
  from?: number
  /** How fast it is going already, per second and in the same measure as `from`. */
  speed?: number
  /** In seconds. */
  delay?: number
  /** It is on its way out, and looks like that until the page has taken it away. */
  leaves?: boolean
  /** With this little left to go, it is over: nobody could see the rest. */
  enough?: number
}

/** What every element is in the middle of, by what is changing about it. */
const running = new WeakMap<Element, Map<string, Playing>>()

export const isMoving = (element: Element): boolean => (running.get(element)?.size ?? 0) > 0

/** Ends whatever an element is in the middle of: from now on it is as the page says it is. */
export function still(element: Element): void {
  for (const each of new Set(running.get(element)?.values())) each.cancel()
}

/**
 * Shows something on its way to where it is. The page is always in its final state already, so
 * nothing is left behind when a movement is over, or when it is cut short.
 */
export function play(element: Element, frames: Frames, feel: Feel, options: Options = {}): Playing {
  const { from = 1, speed = 0, delay = 0, leaves = false, enough = 0 } = options
  const calm = isCalm()
  const names = Object.keys(frames).filter((name) => !calm || name === "opacity")
  const all = calm ? [from, 0] : way(from, speed, feel)
  const lefts = all.slice(0, Math.max(2, 1 + all.findIndex((left) => Math.abs(left) <= enough)))
  const step = calm ? CALM_MS : STEP_MS
  const start = performance.now() + delay * 1000

  const { style } = element as HTMLElement
  const mine = running.get(element) ?? new Map<string, Playing>()
  running.set(element, mine)
  // Two movements of the same kind would get in each other's way.
  for (const name of names) mine.get(name)?.cancel()
  const clean = () => {
    for (const name of names) {
      if (mine.get(name) !== result) continue
      mine.delete(name)
      style[name as "opacity"] = ""
    }
  }
  const last = lefts.length - 1
  const points = lefts.map((left, n) => ({ left, time: n / last })).filter((_, n) => isNeeded(n, last))
  const playing =
    names.length > 0 &&
    animate(element, Object.fromEntries(names.map((name) => [name, points.map(({ left }) => frames[name]!(left))])), {
      duration: (last * step) / 1000,
      times: points.map(({ time }) => time),
      delay: calm ? 0 : delay,
      ease: "linear",
    })
  if (playing && !leaves) void playing.then(clean)

  const result: Playing = {
    lasts: delay * 1000 + last * step,
    now() {
      const at = (performance.now() - start) / step
      const [before, after] = [Math.max(0, Math.floor(at)), Math.max(0, Math.ceil(at))].map((n) => lefts[n] ?? 0)
      if (at <= 0) return { left: from, speed }
      return { left: before! + (after! - before!) * (at % 1), speed: ((after! - before!) / step) * 1000 }
    },
    cancel() {
      if (!playing) return
      playing.cancel()
      clean()
    },
  }
  for (const name of names) mine.set(name, result)
  return result
}

/** How long a movement takes from start to finish, in milliseconds. */
export const lasts = (feel: Feel): number => (isCalm() ? CALM_MS : (way(1, 0, feel).length - 1) * STEP_MS)

/** When a movement has come so far that something is true, in seconds from its start. */
export function until(feel: Feel, isTrue: (left: number) => boolean): number {
  const lefts = way(1, 0, feel)
  const at = lefts.findIndex(isTrue)
  return ((at < 0 ? lefts.length - 1 : at) * STEP_MS) / 1000
}

const known = new Map<string, number[]>()

/** What is left to go, every 10 milliseconds, on a spring from `from` to nothing. */
function way(from: number, speed: number, feel: Feel): number[] {
  const key = `${feel} ${from} ${speed}`
  let lefts = known.get(key)
  if (lefts) return lefts
  // A spring stops where nobody would see the difference. It judges that in whole numbers, so it gets large ones.
  const scale = 1000 / Math.max(Math.abs(from), Math.abs(speed) / 20, 0.001)
  const { next } = spring({
    ...SPRINGS[feel],
    keyframes: [from * scale, 0],
    velocity: speed * scale,
    restDelta: 0.5,
    restSpeed: 10,
  })
  lefts = []
  for (let ms = 0; ms < 3000; ms += STEP_MS) {
    const { value, done } = next(ms)
    lefts.push(done ? 0 : value / scale)
    if (done) break
  }
  // With nowhere to go there is still a beginning and an end.
  if (lefts.length < 2) lefts.push(0)
  // Most movements start from rest and go all the way. Those are worth remembering.
  if (from === 1 && speed === 0) known.set(key, lefts)
  return lefts
}

/** The way from one number to another. */
export const between = (from: number, to: number, left: number): number => to + (from - to) * left
