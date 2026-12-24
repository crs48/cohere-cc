import { X } from "lucide-react"
import { Fragment, useEffect, useRef } from "react"
import { Between, Keys } from "@/components/kbd"
import { SHORTCUTS } from "@/lib/keys"
import { play } from "@/lib/motion"
import { overlay } from "@/lib/overlay"
import { type Look, solid, usePresence } from "@/lib/presence"
import { useSignal } from "@/lib/signal"

const CARD: Look = {
  opacity: solid,
  transform: (out) => `translateY(${out * 10}px) scale(${1 - out * 0.04})`,
}

/**
 * Every shortcut there is. It lies over the topics, so that the questions stay in view, and it lets
 * the keys through: you can try them out while you read, and the ones you press light up.
 */
export function Shortcuts() {
  const shown = useSignal(overlay) === "keys"
  const card = useRef<HTMLDivElement>(null)
  const present = usePresence(shown, card, CARD)

  useEffect(() => {
    if (!shown) return
    const before = document.activeElement as HTMLElement | null
    card.current?.focus({ preventScroll: true })
    const light = ({ key, repeat }: KeyboardEvent) => {
      if (repeat) return
      const name = NAMES[key] ?? key.toLowerCase()
      for (const cap of card.current?.querySelectorAll<HTMLElement>(`[data-key="${CSS.escape(name)}"]`) ?? []) {
        play(cap, { transform: (left) => `scale(${1 - left * 0.14})` }, "pop")
        cap.dataset.pressed = ""
        setTimeout(() => delete cap.dataset.pressed, 180)
      }
    }
    addEventListener("keydown", light, true)
    return () => {
      removeEventListener("keydown", light, true)
      // Unless you have gone on to something else, you are back where you were.
      if (card.current?.contains(document.activeElement)) before?.focus({ preventScroll: true })
    }
  }, [shown])

  if (!present) return null
  return (
    <div
      ref={card}
      role="dialog"
      aria-label="Keyboard shortcuts"
      tabIndex={-1}
      data-shortcuts
      inert={!shown}
      className="floating no-scrollbar fixed bottom-2 left-[calc(max(0px,(100vw-90rem)/2)+0.5rem)] z-50 max-h-[calc(100dvh-1rem)] w-57 max-w-[calc(100vw-1rem)] origin-bottom-left overflow-y-auto rounded-xl p-2 text-[0.8125rem] outline-none"
    >
      <div className="flex h-8 items-center justify-between pr-1 pl-2">
        <h2 className="font-medium">Keyboard shortcuts</h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => overlay.set(null)}
          className="nav-item flex size-6 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"
        >
          <X className="size-3.5" strokeWidth={2} />
        </button>
      </div>
      {SHORTCUTS.map(({ title, keys }) => (
        <section key={title}>
          <h3 className="flex h-8 items-end px-2 pb-1.5 text-xs text-muted-foreground">{title}</h3>
          <dl>
            {keys.map(({ keys, does }) => (
              <div key={does} className="flex min-h-7.5 items-center justify-between gap-3 px-2">
                <dt>{does}</dt>
                <dd className="flex items-center gap-1">
                  {keys.map((each, i) => (
                    <Fragment key={each.join()}>
                      {i > 0 && <Between>or</Between>}
                      <Keys of={each} />
                    </Fragment>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

const NAMES: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  Escape: "esc",
  Meta: "⌘",
  Control: "⌘",
}
