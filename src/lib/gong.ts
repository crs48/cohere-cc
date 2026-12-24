/**
 * A small gong, made of nothing but plain tones, so that there is no file to wait for and it sounds without a connection
 * too. As in real metal, its tones do not go together like those of a string. Each of them is two that are not quite the
 * same, which makes it waver, and the higher they are, the sooner they are gone.
 */
const LOWEST = 208
const TONES = [
  // How high in relation to the lowest one, how loud, for how many seconds, and how far the two are apart, in Hertz.
  { high: 1, loud: 0.24, lasts: 9, apart: 0.7 },
  { high: 1.51, loud: 0.05, lasts: 5, apart: 0.4 },
  { high: 2.74, loud: 0.19, lasts: 6.5, apart: 1.1 },
  { high: 4.07, loud: 0.035, lasts: 3, apart: 0.9 },
  { high: 5.23, loud: 0.08, lasts: 3.4, apart: 1.7 },
  { high: 8.36, loud: 0.025, lasts: 1.5, apart: 2.3 },
]
/** It is struck with something soft: the tones do not begin all at once, and none of them with a click. */
const SOFT = 0.018
/** A slow phone needs a moment to put all of them together, and a tone that is late would begin with a click after all. */
const SOON = 0.05
/** Whoever leaves does not hear the end of it, but it does not break off either. */
const AWAY = 0.15
/** What two clocks may differ, in seconds, until one of them must have been standing still. */
const SAME = 0.15
/** The last one has died away by then, in milliseconds. */
const OVER_MS = 10_000

class Gong {
  #context: AudioContext | null = null
  /** The one that is still to come, on the clock that all sound goes by. That one is on time even in the background. */
  #coming: { at: number; stop: Stop } | null = null
  /** The one that has been struck last. It can be heard for a while. */
  #stop: Stop | null = null
  #resting: ReturnType<typeof setTimeout> | undefined

  /** Now, at the beginning, and a little softer than at the end. */
  strike(): void {
    this.hush()
    const context = this.wake()
    if (context) this.#stop = ring(context, context.currentTime + SOON, 0.75)
  }

  /** In so many seconds, at the end. */
  strikeIn(seconds: number): void {
    const context = this.wake()
    if (!context) return
    const at = context.currentTime + seconds
    if (this.#coming && Math.abs(this.#coming.at - at) < SAME) return
    this.callOff()
    this.#coming = { at, stop: ring(context, at, 1) }
  }

  /** The time is up. Most of the time it has begun to sound by itself. */
  strikeNow(): void {
    const context = this.wake()
    if (!context) return
    const isOn = this.#coming !== null && this.#coming.at - context.currentTime < SAME
    if (!isOn) this.callOff()
    this.#stop = isOn ? this.#coming!.stop : ring(context, context.currentTime + SOON, 1)
    this.#coming = null
  }

  callOff(): void {
    this.#coming?.stop(SOFT)
    this.#coming = null
  }

  /** What can still be heard goes as well. */
  hush(): void {
    this.callOff()
    this.#stop?.(AWAY)
    this.#stop = null
  }

  /** Browsers put it to sleep themselves at times, for one when a call comes in. */
  wake(): AudioContext | null {
    clearTimeout(this.#resting)
    try {
      this.#context ??= new AudioContext()
      if (this.#context.state !== "running") void this.#context.resume().catch(() => {})
      heardAnyway(true)
    } catch {
      // There is a limit to how many of these there can be at once, and some browsers have none at all.
    }
    return this.#context
  }

  /** There is nothing more to come. */
  rest(): void {
    clearTimeout(this.#resting)
    if (!this.#context) return
    this.#resting = setTimeout(() => {
      void this.#context?.suspend().catch(() => {})
      heardAnyway(false)
    }, OVER_MS)
  }
}
export const gong = new Gong()

/**
 * An iPhone that is set to silent keeps every page silent, but not its own timer. This one has been set by hand as well,
 * and somebody waits for it with their eyes closed. There is a button for whoever wants no sound.
 */
function heardAnyway(isHeard: boolean): void {
  const { audioSession } = navigator as Navigator & { audioSession?: { type: string } }
  if (audioSession) audioSession.type = isHeard ? "playback" : "auto"
}

/** Takes it away within a moment, whether it has begun already or not. The larger the number, the longer that takes. */
type Stop = (slow: number) => void

export function ring(context: BaseAudioContext, at: number, loud: number): Stop {
  const out = context.createGain()
  out.gain.value = loud
  out.connect(context.destination)
  const tones = TONES.flatMap(({ high, loud, lasts, apart }) =>
    [-apart / 2, apart / 2].map((off) => {
      const [tone, volume] = [context.createOscillator(), context.createGain()]
      tone.frequency.value = LOWEST * high + off
      volume.gain.setValueAtTime(0, at)
      volume.gain.linearRampToValueAtTime(loud / 2, at + SOFT / Math.sqrt(high))
      volume.gain.exponentialRampToValueAtTime(0.0001, at + lasts)
      volume.gain.linearRampToValueAtTime(0, at + lasts + 0.05)
      tone.connect(volume).connect(out)
      tone.start(at)
      tone.stop(at + lasts + 0.06)
      return tone
    }),
  )
  tones[0]!.onended = () => out.disconnect()
  return (slow) => {
    // Cut off in the middle, it would end with a crack.
    out.gain.setTargetAtTime(0, context.currentTime, slow)
    for (const tone of tones) tone.stop(context.currentTime + slow * 6)
  }
}
