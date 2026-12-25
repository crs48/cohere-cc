import { Search as Glass, X } from "lucide-react"
import { useEffect, useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { focusOn } from "@/lib/answering"
import { cursor, isWide, lastInput, used } from "@/lib/cursor"
import { step } from "@/lib/keys"
import { isMoving } from "@/lib/motion"
import { placeOf } from "@/lib/parts"
import { type Look, useComing, usePresence } from "@/lib/presence"
import type { Search } from "@/lib/searching"

/**
 * The magnifier, and the field that grows out of it. The magnifier goes along with the edge of the
 * field, and back again when you are done. On a phone the cross at the end is the plus that was
 * there before, turned by half a quarter.
 */
export function SearchField({ search: { text, open, type, settle, begin, close, button } }: { search: Search }) {
  const field = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [glass, cross] = [useRef<SVGSVGElement>(null), useRef<SVGSVGElement>(null)]
  /** How far it is from the field's own edge to the button, and from one magnifier to the other. */
  const far = useRef({ edge: 0, glass: 0 })
  // biome-ignore lint/correctness/useExhaustiveDependencies: before it comes and before it goes
  useLayoutEffect(() => {
    if (!field.current || isMoving(field.current)) return
    const left = (element: Element) => element.getBoundingClientRect().left
    far.current = {
      edge: left(button.current!) - left(field.current),
      glass: left(button.current!.querySelector("svg")!) - left(glass.current!),
    }
  }, [open])
  const FIELD: Look = { clipPath: (out) => `inset(0px 0px 0px ${out * far.current.edge}px)` }
  const GLASS: Look = { transform: (out) => `translateX(${out * far.current.glass}px)` }
  // The magnifier uncovers the words as it passes them.
  const WORDS: Look = { clipPath: (out) => `inset(0px 0px 0px ${out * far.current.glass}px)` }
  const CROSS: Look = {
    transform: (out) => `rotate(${out * 45}deg)`,
    opacity: (out) => (isWide() ? 1 - out : 1),
  }
  // On a wide screen it is a long way, and whoever types at once wants to see it.
  const feel = isWide() ? "vanish" : "swift"
  const how = { coming: feel, going: feel, belongs: true } as const
  const present = usePresence(open, field, FIELD, how)
  useComing(open, glass, GLASS, how)
  useComing(open, input, WORDS, how)
  useComing(open, cross, CROSS, how)

  // Not when you come back to a search from before: the keyboard would cover what it found.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens
  useEffect(() => {
    if (open && text === "") input.current?.focus()
  }, [open])
  // The words stay where they are while it closes.
  const last = useRef(text)
  if (open) last.current = text

  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="icon-lg"
        aria-label="Search"
        aria-hidden={open || undefined}
        tabIndex={open ? -1 : undefined}
        data-tip="Search questions"
        data-keys="/"
        data-rise="fade"
        data-same="search"
        className="size-11 text-foreground lg:size-8 lg:text-muted-foreground pointer-coarse:size-11"
        onClick={begin}
      >
        <Glass className={present ? "size-5 opacity-0 lg:size-4" : "size-5 lg:size-4"} strokeWidth={1.75} />
      </Button>
      {present && (
        <search
          ref={field}
          inert={!open}
          className="absolute inset-0 z-20 flex items-center gap-2.5 bg-background px-5 max-lg:h-14 lg:gap-2 lg:pr-3"
        >
          <Glass
            ref={glass}
            className="size-5 shrink-0 lg:size-4 lg:text-muted-foreground"
            strokeWidth={1.75}
            aria-hidden
          />
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder="Search questions and topics"
            aria-label="Search questions and topics"
            value={last.current}
            onChange={(event) => type(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                used("keys")
                close()
              } else if (event.key === "Enter" || event.key === "ArrowDown") {
                event.preventDefault()
                event.currentTarget.blur()
                // On a phone, this only puts the keyboard away.
                if (lastInput() === "touch") return
                // Somebody who types fast is here before the first hit is, which is the one that is highlighted.
                settle()
                const here = cursor.id === null ? null : placeOf(cursor.id)
                if (!here) return
                used("keys")
                if (event.key === "Enter") focusOn(here)
                else step(1)
              }
            }}
            className="h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground lg:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          <Button
            variant="ghost"
            size="icon-lg"
            aria-label="Close search"
            className="-mr-[0.9625rem] size-11 lg:mr-0 lg:size-8 lg:text-muted-foreground pointer-coarse:size-11"
            onClick={close}
          >
            <X ref={cross} className="size-5.5 lg:size-4" strokeWidth={1.75} />
          </Button>
        </search>
      )}
    </>
  )
}
