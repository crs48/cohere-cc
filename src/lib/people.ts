import type { Neighbor } from "../../shared/people.ts"
import type { Person } from "../../shared/protocol.ts"
import { match } from "./match.ts"

/** Where somebody's page is. A DID is full of colons, and an address may have those as they are. */
export const pageOf = (did: string): string => `/u/${encodeURIComponent(did).replaceAll("%3A", ":")}`

/** What somebody is called: by the name they have picked, or else by their handle. */
export const nameOf = ({ name, handle }: Person): string => name?.trim() || handle

/** Short enough for the middle of a sentence. Some names begin with a flag or a title, and those stay whole. */
export function firstNameOf(person: Person): string {
  const [first = "", second] = nameOf(person).split(/\s+/)
  return second !== undefined && /^\p{L}[\p{L}’'-]+$/u.test(first) ? first : nameOf(person)
}

/** How you know them. */
export function relationOf({ following, follower }: Pick<Neighbor, "following" | "follower">): string {
  if (following && follower) return "You follow each other"
  return following ? "You follow them" : follower ? "Follows you" : ""
}

export const GROUPS = ["everyone", "following", "followers"] as const
export type Group = (typeof GROUPS)[number]
export const ORDERS = ["alike", "different"] as const
export type Order = (typeof ORDERS)[number]

export interface Matched extends Neighbor {
  /** Null as long as you have too little in common to say. */
  match: number | null
}

/** Those you can be compared with come first. For all the others, whoever is closest to that does. */
export function arrangePeople(people: Neighbor[], group: Group, order: Order): Matched[] {
  const way = order === "alike" ? -1 : 1
  return people
    .filter(({ following, follower }) => group === "everyone" || (group === "following" ? following : follower))
    .map((person) => ({ ...person, match: match(person.both, person.same) }))
    .sort((a, b) => {
      if (a.match === null || b.match === null)
        return Number(a.match === null) - Number(b.match === null) || b.both - a.both || compareNames(a, b)
      return way * (a.match - b.match) || b.both - a.both || compareNames(a, b)
    })
}
const compareNames = (a: Person, b: Person): number => nameOf(a).localeCompare(nameOf(b))
