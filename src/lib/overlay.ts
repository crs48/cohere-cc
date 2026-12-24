import { Signal } from "./signal.ts"

/** What lies over the page, if anything: the command menu, or the list of shortcuts. */
export const overlay = new Signal<"menu" | "keys" | null>(null)
