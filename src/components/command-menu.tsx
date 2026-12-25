import { Dialog } from "@base-ui/react/dialog"
import { Check } from "lucide-react"
import { type KeyboardEvent, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Keys } from "@/components/kbd"
import { useSlidingPill } from "@/components/tabs"
import { idOf, onHand } from "@/lib/answering"
import { type Command, findCommands } from "@/lib/commands"
import { used } from "@/lib/cursor"
import { early } from "@/lib/keys"
import { useMatching } from "@/lib/matching"
import { overlay } from "@/lib/overlay"
import { type Look, solid, useComing } from "@/lib/presence"
import { usePlace } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { cn } from "@/lib/utils"
import { store, usePeople } from "@/sync/client"

const VEIL: Look = { opacity: (out) => 1 - out }
const SHEET: Look = {
  opacity: solid,
  transform: (out) => `translateY(${out * -8}px) scale(${1 - out * 0.025})`,
}

/** Everything there is on this site, a few letters away. */
export function CommandMenu() {
  const shown = useSignal(overlay) === "menu"
  return (
    <Dialog.Root open={shown} onOpenChange={(open) => !open && overlay.set(null)}>
      <Dialog.Portal>
        <Sheet shown={shown} />
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Sheet({ shown }: { shown: boolean }) {
  const [veil, sheet] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const input = useRef<HTMLInputElement>(null)
  const isDone = useRef(false)
  if (shown) isDone.current = false
  // The focus goes back at once, and not only when the menu is gone: whoever types on is on the page already.
  // Not when this effect is cleaned up, because after that React puts the focus back into the menu.
  const before = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (shown) before.current = document.activeElement
    // What a command does may put the focus somewhere itself.
    else if (!isDone.current && before.current instanceof HTMLElement) before.current.focus({ preventScroll: true })
  }, [shown])
  useComing(shown, sheet, SHEET)
  useComing(shown, veil, VEIL)

  const run = (command: Command) => {
    if (isDone.current) return
    isDone.current = true
    // The way it is chosen says nothing about how somebody goes on, but the keys are at hand now.
    used("keys")
    // It happens at once, while the menu is still fading away over it.
    flushSync(() => overlay.set(null))
    command.run()
  }
  return (
    <>
      <Dialog.Backdrop ref={veil} className="veil" />
      <Dialog.Popup
        ref={sheet}
        aria-label="Find anything"
        initialFocus={input}
        finalFocus={false}
        className="floating fixed top-[max(0.75rem,13dvh)] left-1/2 z-50 flex max-h-[min(30rem,calc(100dvh-1.5rem))] w-[min(40rem,calc(100vw-1.5rem))] origin-top -translate-x-1/2 flex-col overflow-hidden rounded-xl outline-none"
      >
        <Search input={input} run={run} />
      </Dialog.Popup>
    </>
  )
}

/** Who is around somebody does not change that fast, and they may open the menu many times. */
const PEOPLE_MS = 10 * 60_000

function Search({ input, run }: { input: React.RefObject<HTMLInputElement | null>; run: (command: Command) => void }) {
  const place = usePlace()
  // The question you were on when the menu opened. The page behind it does not go anywhere meanwhile.
  const [here] = useState(() => {
    const row = onHand()
    return row && idOf(row)
  })
  const [text, setText] = useState(early.text)
  /** So many of the letters that were kept for this field are in it already. */
  const taken = useRef(text.length)
  const typed = useDeferredValue(text.trim())
  const { people } = usePeople(PEOPLE_MS)
  const groups = useMemo(() => findCommands({ typed, place, onHand: here, people }), [typed, place, here, people])
  const commands = useMemo(() => groups.flatMap(({ commands }) => commands), [groups])

  // The first one is what you most likely want, until you go to another.
  const [picked, setPicked] = useState<{ for: string; id: string; slides: boolean } | null>(null)
  const pick = picked?.for === typed ? picked : null
  const current = commands.find(({ id }) => id === pick?.id) ?? commands[0]
  const list = useRef<HTMLDivElement>(null)
  useSlidingPill(list, `${typed} ${current?.id}`, pick?.slides ? "swift" : null)
  useMatching("in-menu", list, ".name", typed, groups)
  // As long as there is more below, the last one fades. Or a row that just fits would look like the end of the list.
  const look = () => {
    const { scrollHeight, scrollTop, clientHeight } = list.current!
    list.current!.toggleAttribute("data-more", scrollHeight - scrollTop - clientHeight > 12)
  }
  useLayoutEffect(look)
  const pointer = useRef({ x: -1, y: -1 })
  const id = useId()

  const step = (by: number, hurried: boolean) => {
    const at = commands.indexOf(current!) + by
    // Past the last one comes the first, but not for somebody who holds the key down.
    const next = commands[(at + commands.length) % commands.length]
    if (next) setPicked({ for: typed, id: next.id, slides: !hurried })
  }
  const choose = (text: string) => {
    // Whoever types fast is ahead of the list, and must not get what it said before.
    const isAhead = text.trim() !== typed
    const first = isAhead ? findCommands({ typed: text.trim(), place, onHand: here, people })[0]?.commands[0] : current
    if (first) run(first)
  }
  /** From now on the keys come here by themselves. Until a moment ago they were still being kept for us. */
  const takeOver = () => {
    const whole = text + early.text.slice(taken.current)
    if (whole !== text) setText(whole)
    if (early.isSent) queueMicrotask(() => choose(whole))
    taken.current = 0
    Object.assign(early, { text: "", isSent: false })
  }
  const press = (event: KeyboardEvent) => {
    // Once it is closed, the keys are for the page again.
    if (event.nativeEvent.isComposing || overlay.get() !== "menu") return
    const key = event.key.toLowerCase()
    const down = key === "arrowdown" || (event.ctrlKey && (key === "n" || key === "j"))
    const up = key === "arrowup" || (event.ctrlKey && (key === "p" || key === "k"))
    if ((down || up) && !(event.repeat && (down ? current === commands.at(-1) : current === commands[0]))) {
      step(down ? 1 : -1, event.repeat)
    } else if (key === "enter") choose(text)
    else if (!down && !up) return
    event.preventDefault()
    event.stopPropagation()
  }

  const question = here ? store.question(here) : undefined
  return (
    <>
      <div className="shrink-0 border-b px-4 pt-3.5">
        {question && (
          <p className="mb-2 -ml-0.5 inline-block max-w-full truncate rounded-md bg-lens px-2 py-1 align-top text-xs text-muted-foreground">
            {question.body}
          </p>
        )}
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={current && `${id}-${current.id}`}
          aria-autocomplete="list"
          aria-label="Search questions, topics and people"
          placeholder="Questions, topics, people…"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onFocus={takeOver}
          onKeyDown={press}
          className="block w-full bg-transparent pt-0.5 pb-3.5 text-lg leading-6 text-ellipsis outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label="Results"
        data-search={typed || undefined}
        onScroll={look}
        // A click there selects nothing, and leaves the focus where you type.
        onMouseDown={(event) => event.preventDefault()}
        className="found relative min-h-0 flex-1 scroll-pt-2 scroll-pb-10 overflow-y-auto overscroll-contain p-2"
      >
        {groups.map(({ name, commands }, i) => (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms
          <div key={name} role="group" aria-labelledby={`${id}-group-${i}`}>
            <h2 id={`${id}-group-${i}`} className="flex h-8 items-end px-2 pb-1.5 text-xs text-muted-foreground">
              {name}
            </h2>
            {commands.map((command) => (
              <Option
                key={command.id}
                id={`${id}-${command.id}`}
                command={command}
                current={command === current}
                onClick={() => run(command)}
                onPointerMove={({ clientX: x, clientY: y }) => {
                  // It is the list that moves under the mouse when you go through it by keys.
                  if (x === pointer.current.x && y === pointer.current.y) return
                  pointer.current = { x, y }
                  if (command !== current) setPicked({ for: typed, id: command.id, slides: false })
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </>
  )
}

function Option({
  id,
  command: { name, icon, keys, note, on },
  current,
  ...props
}: { id: string; command: Command; current: boolean } & Pick<
  React.ComponentProps<"div">,
  "onClick" | "onPointerMove"
>) {
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the focus stays where you type
    <div
      id={id}
      role="option"
      aria-selected={current}
      className={cn(
        "relative isolate flex h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-2sm select-none [&_svg]:size-4 [&_svg]:shrink-0",
        current ? "text-foreground" : "text-foreground/90",
      )}
      {...props}
    >
      {current && <span className="pill -z-1" aria-hidden />}
      <span className="flex w-4.5 shrink-0 justify-center text-muted-foreground">{icon}</span>
      <span className="name min-w-0 flex-1 truncate">{name}</span>
      {on && <Check className="text-muted-foreground" aria-label="Current" />}
      {note && <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{note}</span>}
      {keys && <Keys of={keys} />}
    </div>
  )
}
