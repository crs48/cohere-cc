import { Dialog } from "@base-ui/react/dialog"
import { Bell, BellOff, X } from "lucide-react"
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Glyph } from "@/components/glyph"
import { Circle, Pebble } from "@/components/sit-circle"
import { Button } from "@/components/ui/button"
import { answerAnywhere } from "@/lib/answering"
import { used } from "@/lib/cursor"
import { gong } from "@/lib/gong"
import { useIdle } from "@/lib/idle"
import { CHOICES } from "@/lib/keys"
import { type Feel, isCalm, play } from "@/lib/motion"
import { plural } from "@/lib/numbers"
import { titleOf } from "@/lib/parts"
import { homeOf } from "@/lib/pull-out"
import { choiceOf, SIDES } from "@/lib/reveal"
import { cover } from "@/lib/router"
import { sound } from "@/lib/settings"
import { useSignal } from "@/lib/signal"
import { begin, endEarly, getUp, type Sitting, sitting, timeLeft } from "@/lib/sitting"
import { useQuestion, useView } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"
import type { Marks } from "../sync/store.ts"
import { KEYS, LABELS } from "./answers"

/** Somebody takes their time for a question. What that is about is told in src/lib/sitting.ts. */
export function Sit() {
  const now = useSignal(sitting)
  const isPulled = now?.stage === "pulling"
  const shown = now !== null && !isPulled
  useEffect(() => (shown ? cover(getUp) : undefined), [shown])
  return (
    <>
      {isPulled && <Pulled {...now} />}
      <Dialog.Root open={shown} onOpenChange={(open) => !open && getUp()}>
        <Dialog.Portal>
          <Quiet now={shown ? now : null} />
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}

/** The circle has been pulled out of its place. Where all of this is and how much of it can be seen, src/lib/pull-out.ts says. */
const Pulled = ({ id, minutes }: Sitting) => (
  <>
    <div className="hush" aria-hidden>
      <Words id={id} />
    </div>
    <Pebble />
    <p className="how-long" data-shown={minutes > 0 || undefined} aria-hidden>
      {plural(Math.max(1, minutes), "minute")}
    </p>
  </>
)

/** What a question says, in the very place where it is on the page, for as long as all the rest makes way. */
function Words({ id }: { id: string }) {
  const words = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const [title, copy] = [document.getElementById(titleOf(id)), words.current!]
    if (!title) return
    const { left, top, width } = title.getBoundingClientRect()
    const { color, fontSize, fontWeight, letterSpacing, lineHeight, textAlign } = getComputedStyle(title)
    Object.assign(copy.style, { color, fontSize, fontWeight, letterSpacing, lineHeight, textAlign })
    Object.assign(copy.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` })
    copy.style.setProperty("text-wrap", getComputedStyle(title).getPropertyValue("text-wrap"))
    // Somebody may have the page translated.
    copy.textContent = title.textContent
  }, [id])
  return <p ref={words} className="hush-words" />
}

/** The question, a circle that gets smaller, and nothing else. */
function Quiet({ now }: { now: Sitting | null }) {
  const shown = now !== null
  // On its way out it is still the same.
  const last = useRef(now)
  if (shown) last.current = now
  const { id, minutes, stage, until, from } = last.current!
  const question = useQuestion(id)
  const [pulled, setPulled] = useState<number | null>(null)
  const [view, circle] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const idle = useIdle(shown && stage === "during" && pulled === null)
  const before = useRef<Element | null>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: it comes once, and goes once
  useLayoutEffect(() => {
    const [ground, copy] = [".quiet-ground", ".hush-words"].map((part) => view.current!.querySelector(part)!)
    const parts = view.current!.querySelectorAll("[data-fades]")
    if (shown) {
      before.current = document.activeElement
      const alone = from?.alone ?? 0
      play(ground!, { opacity: (left) => 1 - left * (1 - alone) }, "swift")
      play(copy!, { opacity: (left) => left }, "swift", { leaves: true })
      for (const part of parts) play(part, { opacity: (left) => 1 - left }, "glide", { delay: 0.14 })
      return
    }
    if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true })
    if (isCalm() || !homeOf(id)) {
      fade(view.current!, "swift")
      return
    }
    // The circle goes back to its place, and everything else is out of its way.
    for (const part of [ground!, ...parts]) fade(part, "swift")
    play(view.current!, { opacity: () => 1 }, "glide", { leaves: true })
  }, [shown])
  // What had the focus may have gone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: whenever there is something else to do
  useEffect(() => {
    if (!circle.current?.contains(document.activeElement)) circle.current?.focus({ preventScroll: true })
  }, [stage])

  const say = (choice: Choice, marks?: Partial<Marks>) => {
    // From here on, the page says where the focus is.
    before.current = null
    getUp()
    answerAnywhere(id, choice, marks)
  }
  const press = (event: KeyboardEvent) => {
    const choice = CHOICES[event.key.toLowerCase()]
    if (stage !== "after" || choice === undefined || event.repeat) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    used("keys")
    say(choice, event.shiftKey ? (choice === 0 ? { revisit: true } : { care: 1 }) : {})
  }

  return (
    <Dialog.Popup
      ref={view}
      initialFocus={circle}
      // By then it is where it was, unless that has gone.
      finalFocus={() => before.current !== null && !before.current.isConnected}
      className="quiet"
      data-stage={stage}
      data-idle={idle || undefined}
      data-pulled={pulled !== null || undefined}
      onKeyDown={press}
    >
      <div className="quiet-ground" aria-hidden />
      <Words id={id} />
      <div data-fades className="quiet-top">
        <GongSwitch />
        <Dialog.Close render={<Button variant="ghost" size="icon-lg" aria-label="Close" />} className={ICON}>
          <X className="size-5 lg:size-4" strokeWidth={1.75} />
        </Dialog.Close>
      </div>
      <Dialog.Title data-fades className="quiet-words">
        {question?.body}
      </Dialog.Title>
      <Circle ref={circle} now={last.current!} shown={shown} pulled={pulled} onPull={setPulled} />
      <div data-fades className="quiet-below">
        <Part shown={stage === "before"}>
          <p className="quiet-hint">Pull the circle to sit longer</p>
          <Button size="main" onClick={() => begin(id, minutes)}>
            Begin
          </Button>
        </Part>
        <Part shown={stage === "during"}>
          <Left until={until} />
          <Button size="main" variant="outline" onClick={endEarly}>
            I’m ready
          </Button>
        </Part>
        <Part shown={stage === "after"}>
          <button type="button" className="quiet-more" onClick={() => begin(id, minutes)}>
            {plural(minutes, "more minute")}
          </button>
          <Answers id={id} say={say} />
        </Part>
      </div>
      <p role="status" className="sr-only">
        {stage === "after" ? "The time is over." : stage === "during" ? `${plural(minutes, "minute")} from now` : ""}
      </p>
    </Dialog.Popup>
  )
}

/** Takes something away, from wherever it is on its way in. */
function fade(element: Element, feel: Feel): void {
  const from = Number(getComputedStyle(element).opacity)
  play(element, { opacity: (left) => left * from }, feel, { leaves: true })
}

const ICON = "size-11 text-muted-foreground lg:size-8"

function GongSwitch() {
  const isOn = useSignal(sound)
  const Icon = isOn ? Bell : BellOff
  const change = () => {
    sound.set(!isOn)
    // So that they know what they are going to hear.
    if (isOn) gong.hush()
    else gong.strike()
  }
  return (
    <Button
      variant="ghost"
      size="icon-lg"
      aria-label="Gong"
      aria-pressed={isOn}
      data-tip={isOn ? "The gong is on" : "The gong is off"}
      onClick={change}
      className={ICON}
    >
      <Icon className="size-5 lg:size-4" strokeWidth={1.75} />
    </Button>
  )
}

/**
 * All of them are there all the time, one on top of the other, so that nothing has to move when there is another one. What
 * is on its way out can still be seen, but no longer be reached.
 */
const Part = ({ shown, children }: { shown: boolean; children: ReactNode }) => (
  <div className="quiet-part" data-shown={shown || undefined} inert={!shown}>
    {children}
  </div>
)

function Left({ until }: { until: number }) {
  const [text, setText] = useState("")
  useLayoutEffect(() => {
    const tell = () => setText(timeLeft(until - Date.now()))
    tell()
    const timer = setInterval(tell, 1_000)
    return () => clearInterval(timer)
  }, [until])
  return <p className="quiet-time">{text}</p>
}

/** The same three as beside every question. */
function Answers({ id, say }: { id: string; say: (choice: Choice) => void }) {
  const { choice } = useView(id)
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be laid out as a grid in every browser
    <div role="group" aria-label="What do you say now?" className="answers">
      {SIDES.map((side) => (
        <button
          key={side}
          type="button"
          className="answer"
          data-side={side}
          aria-pressed={choice === choiceOf(side)}
          onClick={() => say(choiceOf(side))}
        >
          <span className="mark" aria-hidden>
            <Glyph side={side} />
          </span>
          <span className="word">{LABELS[side]}</span>
          <kbd aria-hidden data-key={KEYS[side]} />
        </button>
      ))}
    </div>
  )
}
