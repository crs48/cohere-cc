import { gong } from "./gong.ts"
import { plural } from "./numbers.ts"
import { sound } from "./settings.ts"
import { Signal } from "./signal.ts"
import { undisturbed } from "./updates.ts"

/**
 * Some statements want more than a moment. Whoever sits with one says for how long, hears a gong, and has nothing but
 * that statement in front of them until the gong sounds again. Nobody else ever gets to know, not even the server.
 */
export interface Sitting {
  /** The question. */
  id: string
  /** For how long, in minutes. While the circle has not come out far enough to count, it is none at all. */
  minutes: number
  /**
   * First the circle is pulled out of its place in the list, or somebody has only tapped on it and can still say for
   * how long. After the time is over they can answer, or go on.
   */
  stage: "pulling" | "before" | "during" | "after"
  /** When it is over, in milliseconds since 1970. Clocks that only count stand still while a phone sleeps. */
  until: number
  /** Where the circle has come from, if that is somewhere on the page. */
  from?: Spot | undefined
  /** When the gong has been struck last. That can be seen as well, for whoever has turned it off. */
  struck?: number | undefined
}
/** Its middle, and how wide it is, all in pixels on the screen. */
export interface Spot {
  x: number
  y: number
  size: number
  /** How much of the page had made way by then, from 0 to 1. */
  alone?: number
}
export const sitting = new Signal<Sitting | null>(null)
sitting.watch(() => undisturbed.set(sitting.get() !== null))
sound.watch(() => keepTime())

/** How long that can be, in minutes. For a finger, each of them is as far from the one before. */
export const TIMES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30]
export const MINUTE = 60_000
const last = TIMES.length - 1
const atMost = (step: number): number => TIMES[Math.min(last, Math.max(0, step))]!

/** So wide the circle has to be before it counts, and so much wider for every step from one time to the next. */
const [FIRST, STEP] = [28, 18]
/** There is no more than this, however far somebody pulls. */
export const WIDEST = FIRST + STEP * last
/** What it means that somebody has pulled the circle out until it was this wide. */
export const timeAt = (width: number): number => (width < FIRST ? 0 : atMost(Math.floor((width - FIRST) / STEP)))

/** In the middle of the screen, one minute has to be large enough to see it get smaller. */
const SMALLEST = 0.36
/** How large the circle for a time is, as a part of the largest there is room for. */
export const partOf = (minutes: number): number => SMALLEST + (1 - SMALLEST) * (TIMES.indexOf(minutes) / last)
/** The time whose circle comes closest to one that is this large. */
export const timeOf = (part: number): number => atMost(Math.round(((part - SMALLEST) / (1 - SMALLEST)) * last))
/** A longer time, or a shorter one, by so many steps, as long as there is one. */
export const nextTime = (minutes: number, by: number): number => atMost(TIMES.indexOf(minutes) + by)

/** How much longer it is, in words. Nobody has to count along with the last seconds. */
export function timeLeft(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 10_000)) * 10
  return `${seconds >= 60 ? plural(Math.ceil(ms / MINUTE), "minute") : `${seconds} seconds`} left`
}

/** What somebody has taken last is what the next circle starts with. */
let usual = 3
/** The gong still comes if somebody is this late, in milliseconds. Any later, and it would only startle them. */
const LATE_MS = 5_000

/** Everything but this question goes quiet. It begins once they have said for how long. */
export function sitWith(id: string, from?: Spot): void {
  sitting.set({ id, minutes: usual, stage: "before", until: 0, from })
}

/** Another time, for what has not begun yet. */
export function setTime(minutes: number): void {
  const now = sitting.get()
  if (now && now.stage !== "during") sitting.set({ ...now, minutes })
}

/** It begins, or begins again. A browser only lets a page be heard if this comes from a tap or a key. */
export function begin(id: string, minutes: number, from?: Spot): void {
  usual = minutes
  const now = Date.now()
  sitting.set({ id, minutes, stage: "during", until: now + minutes * MINUTE, from, struck: now })
  if (sound.get()) gong.strike()
  keepTime()
  void stayAwake()
}

/** They know what they think before the time is over. There is no gong for that. */
export function endEarly(): void {
  const now = sitting.get()
  if (now?.stage !== "during") return
  sitting.set({ ...now, stage: "after" })
  keepTime()
  gong.rest()
  letSleep()
}

/** They have had enough, or have answered. */
export function getUp(): void {
  sitting.set(null)
  keepTime()
  gong.hush()
  gong.rest()
  letSleep()
}

let timer: ReturnType<typeof setTimeout> | undefined

/** Again whenever the page may have slept. Then its own clock is behind, and so is the one that the gong goes by. */
function keepTime(): void {
  clearTimeout(timer)
  const now = sitting.get()
  if (now?.stage !== "during") {
    gong.callOff()
    return
  }
  const left = now.until - Date.now()
  if (left > 0) {
    timer = setTimeout(keepTime, left)
    if (sound.get()) gong.strikeIn(left / 1_000)
    else gong.callOff()
    return
  }
  const isLate = left < -LATE_MS
  sitting.set({ ...now, stage: "after", struck: isLate ? now.struck : now.until })
  if (sound.get() && !isLate) gong.strikeNow()
  else gong.callOff()
  gong.rest()
  navigator.vibrate?.([40, 160, 40])
  letSleep()
}

/** A phone turns its screen off when nobody touches it, and then this page stands still. */
let lock: { release(): Promise<void> } | null = null
async function stayAwake(): Promise<void> {
  try {
    const mine = await navigator.wakeLock?.request("screen")
    letSleep()
    if (sitting.get()?.stage === "during") lock = mine ?? null
    else void mine?.release()
  } catch {
    // Not every browser can do it, and none does when the battery is low. Then they see that it is over once they look.
  }
}
function letSleep(): void {
  void lock?.release().catch(() => {})
  lock = null
}

/** Whoever has been elsewhere is back. */
function back(): void {
  const now = sitting.get()
  if (document.hidden || now?.stage !== "during") return
  gong.wake()
  // What is on the screen stood still as well.
  sitting.set({ ...now })
  keepTime()
  void stayAwake()
}

export function listenToTime(): void {
  document.addEventListener("visibilitychange", back)
  addEventListener("pageshow", back)
}
