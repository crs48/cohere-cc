import { type KeyboardEvent, type PointerEvent, type RefObject, useLayoutEffect, useRef, useState } from "react"
import { between, isCalm, play } from "@/lib/motion"
import { plural } from "@/lib/numbers"
import { aboveOf, DRAWN, homeOf, insideOf, pullWider, spotOf } from "@/lib/pull-out"
import { begin, MINUTE, nextTime, partOf, type Sitting, type Spot, setTime, sitting, TIMES } from "@/lib/sitting"

/** The largest circle is no wider than this, in pixels, and its room is so much wider: some of it reaches out further. */
const LARGEST = 300
const AROUND = 1.2
/** What is left in the middle once the time is over, in pixels. It can be pulled again. */
const SEED = 12

/** It is drawn in one size, and made larger and smaller from there. So a browser can do that without the page. */
export const Pebble = ({ ref }: { ref?: RefObject<HTMLSpanElement | null> }) => (
  <span ref={ref} className="pebble" aria-hidden>
    <span className="halo" />
    <span className="stone" />
  </span>
)

interface Props {
  ref: RefObject<HTMLDivElement | null>
  now: Sitting
  shown: boolean
  /** Somebody is pulling it, and would sit for so many minutes. It is null once they have let go. */
  pulled: number | null
  onPull: (minutes: number | null) => void
}

/**
 * How long somebody sits, and how much of that is left. The line around it is all of the time. What lies in it gets smaller
 * until the time is over. It can be pulled at any time, which begins anew, and with the keys it is a slider.
 */
export function Circle({ ref, now, shown, pulled, onPull }: Props) {
  const { id, minutes, stage, until, from, struck } = now
  const [room, way] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const [whole, pebble] = [useRef<HTMLSpanElement>(null), useRef<HTMLSpanElement>(null)]
  const time = useRef<HTMLSpanElement>(null)
  const largest = useLargest(room)
  const shrinking = useRef<Animation>(undefined)
  const arrived = useRef<Sitting>(undefined)
  /** How wide it was a moment ago, and how wide the line around it. */
  const was = useRef({ size: 0, all: 0 })

  const wide = () => new DOMMatrixReadOnly(getComputedStyle(pebble.current!).transform).a * DRAWN
  /** While it is pulled, it is all of the time itself. */
  const show = (size: number, all?: number) => {
    was.current.all = all ?? size
    const { style } = room.current!
    style.setProperty("--pebble", String(size / DRAWN))
    style.setProperty("--whole", `${was.current.all}px`)
    // At rest, the time is either in it or above it, and never on its edge.
    const { offsetWidth, offsetHeight } = time.current!
    const inside = insideOf(size, offsetWidth)
    const above = (1 - (all ? Math.round(inside) : inside)) * aboveOf(size, offsetHeight)
    style.setProperty("--above", `${above}px`)
  }
  /** Lets it come from somewhere else on the screen to its own place, or go there. */
  const travel = (other: Spot, isGoing: boolean) => {
    const [size, { x, y }] = [wide(), spotOf(room.current!)]
    const transform = (left: number) => {
      const off = isGoing ? 1 - left : left
      const scale = Math.max(0, between(other.size, size, off)) / size
      return `translate(${(other.x - x) * off}px, ${(other.y - y) * off}px) scale(${scale})`
    }
    play(way.current!, { transform }, isGoing ? "glide" : "settle", { leaves: isGoing })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: what these do does not change
  useLayoutEffect(() => {
    if (!largest) return
    const [first, before] = [{ ...was.current }, arrived.current]
    const all = partOf(minutes) * largest
    const left = stage === "during" ? Math.max(0, until - Date.now()) : 0
    const size = stage === "before" ? all : between(all, SEED, left / (minutes * MINUTE))
    arrived.current = now
    show(size, all)
    if (stage === "during") {
      const transform = [size, SEED].map((each) => `scale(${each / DRAWN})`)
      shrinking.current = pebble.current!.animate({ transform }, { duration: left, fill: "forwards" })
    }
    if (!before) {
      if (from && !isCalm()) travel(from, false)
      else play(way.current!, { opacity: (left) => 1 - left }, "glide", { delay: 0.14 })
    } else if (before !== now) {
      play(pebble.current!, { transform: (left) => `scale(${between(first.size, size, left) / DRAWN})` }, "glide")
      play(whole.current!, { transform: (left) => `scale(${between(first.all / all, 1, left)})` }, "glide")
    }
    // They have just let go of it, and see once more for how long.
    if (stage === "during" && struck !== before?.struck)
      play(time.current!, { opacity: (left) => left }, "glide", { delay: 0.6 })
    return () => {
      was.current.size = wide()
      shrinking.current?.cancel()
    }
  }, [now, largest])

  // biome-ignore lint/correctness/useExhaustiveDependencies: it goes once, from wherever it is by then
  useLayoutEffect(() => {
    const home = shown || isCalm() ? null : homeOf(id)
    if (home) travel(home, true)
  }, [shown])

  const pull = (event: PointerEvent<HTMLElement>) =>
    pullWider(event, {
      pebble: pebble.current!,
      largest,
      isOpen: stage === "before",
      start() {
        const size = wide()
        shrinking.current?.cancel()
        show(size)
      },
      follow(size, minutes) {
        show(size)
        onPull(minutes)
      },
      letGo(minutes) {
        onPull(null)
        if (minutes) begin(id, minutes)
        // It goes on as before.
        else sitting.set({ ...sitting.get()! })
      },
    })
  const press = (event: KeyboardEvent) => {
    if (stage === "during" || event.metaKey || event.ctrlKey || event.altKey) return
    const by = STEPS[event.key]
    if (by) setTime(nextTime(minutes, by))
    else if (event.key === "Enter" || event.key === " ") begin(id, minutes)
    else return
    event.preventDefault()
  }

  return (
    <div ref={room} className="quiet-room">
      <div ref={way} className="way" aria-hidden>
        {struck && (
          <span key={struck} className="ripples">
            <i />
            <i />
            <i />
          </span>
        )}
        <span ref={whole} className="whole" />
        <Pebble ref={pebble} />
        <span ref={time} className="quiet-time" data-shown={stage === "before" || pulled !== null || undefined}>
          {plural(pulled ?? minutes, "minute")}
        </span>
      </div>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="How long"
        aria-valuemin={TIMES[0]}
        aria-valuemax={TIMES.at(-1)}
        aria-valuenow={minutes}
        aria-valuetext={plural(minutes, "minute")}
        aria-readonly={stage === "during" || undefined}
        className="handle"
        onPointerDown={pull}
        onKeyDown={press}
        // A tap begins it as well, unless it has begun.
        onClick={() => stage !== "during" && begin(id, minutes)}
      />
    </div>
  )
}

const ALL = TIMES.length
const STEPS: Record<string, number> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
  PageUp: 4,
  PageDown: -4,
  Home: -ALL,
  End: ALL,
}

/** How wide the largest circle can be here. A phone can be turned, and somebody can make their window smaller. */
function useLargest(room: RefObject<HTMLElement | null>): number {
  const [largest, setLargest] = useState(0)
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth, clientHeight } = room.current!
      setLargest(Math.round(Math.min(LARGEST, clientWidth / AROUND, clientHeight / AROUND)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(room.current!)
    return () => observer.disconnect()
  }, [room])
  return largest
}
