import { useState } from "react"
import { nameOf } from "@/lib/people"
import { cn } from "@/lib/utils"
import type { Person } from "../../shared/protocol.ts"

/** The first letters of somebody's name. Some names begin with a flag or a flower, and those count as well. */
function initials(person: Person): string {
  const words = nameOf(person)
    .split(/[\s.]+/)
    .filter(Boolean)
  return words
    .slice(0, person.name?.trim() ? 2 : 1)
    .map((word) => [...word][0]!.toUpperCase())
    .join("")
}

/**
 * Somebody's picture. Below it are the first letters of their name, for as long as it is on its way, and for good
 * if there is none. It has no colour of its own, because colours are for opinions here.
 */
export function Avatar({ person, className }: { person: Person; className?: string }) {
  const { avatar } = person
  const [broken, setBroken] = useState<string | null>(null)
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-lens-edge text-2sm font-medium text-muted-foreground select-none",
        className,
      )}
    >
      <span>{initials(person)}</span>
      {avatar && broken !== avatar && (
        <img
          src={avatar}
          alt=""
          loading="lazy"
          decoding="async"
          // Whoever has the picture need not know on which page it is shown.
          referrerPolicy="no-referrer"
          onError={() => setBroken(avatar)}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  )
}
