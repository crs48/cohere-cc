import { Fragment } from "react"
import { cn } from "@/lib/utils"

const IS_APPLE = /Mac|iPhone|iPad/.test(navigator.platform)
const NAMES: Record<string, string> = IS_APPLE ? { "⌘": "⌘" } : { "⌘": "Ctrl" }
const isHeld = (key: string): boolean => key in NAMES

/** The keys for something, one after the other, or together if the first one is to be held down. */
export function Keys({ of: keys, className }: { of: string[]; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {keys.map((key, i) => (
        <Fragment key={key}>
          {i > 0 && !isHeld(keys[i - 1]!) && <span className="text-xs text-muted-foreground">then</span>}
          <kbd className="key" data-key={key.toLowerCase()}>
            {NAMES[key] ?? key}
          </kbd>
        </Fragment>
      ))}
    </span>
  )
}
