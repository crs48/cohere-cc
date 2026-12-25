import { Avatar } from "@/components/avatar"
import { nameOf, pageOf } from "@/lib/people"
import { Link } from "@/lib/router"
import { cn } from "@/lib/utils"
import type { Person } from "../../shared/protocol.ts"

/** Whose question it is, and the way to what else they think. */
export const AskedBy = ({ person, className }: { person: Person; className?: string }) => (
  <p data-rise className={cn("text-2sm text-muted-foreground", className)}>
    <Link
      to={pageOf(person.did)}
      className="-mx-1.5 inline-flex max-w-full items-center gap-2 rounded-md px-1.5 py-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring-soft"
    >
      <Avatar person={person} className="size-5 text-[0.5625rem]" />
      <span className="min-w-0 wrap-anywhere">{`Asked by ${nameOf(person)}`}</span>
    </Link>
  </p>
)
