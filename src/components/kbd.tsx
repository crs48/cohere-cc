import { Fragment } from "react"
import { cn } from "@/lib/utils"

const IS_APPLE = /Mac|iPhone|iPad/.test(navigator.platform)
const NAMES: Record<string, string> = { "⌘": IS_APPLE ? "⌘" : "Ctrl", Enter: "↵" }
const isHeld = (key: string): boolean => key === "⌘" || key === "⇧"

/** What the keys on both sides of it have to do with each other. */
export const Between = ({ children }: { children: string }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
)

/** The keys for something, one after the other, or together if the first one is to be held down. */
export function Keys({ of: keys, className }: { of: string[]; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {keys.map((key, i) => (
        <Fragment key={key}>
          {i > 0 && !isHeld(keys[i - 1]!) && <Between>then</Between>}
          <kbd className="key" data-key={key.toLowerCase()}>
            {NAMES[key] ?? key}
          </kbd>
        </Fragment>
      ))}
    </span>
  )
}
