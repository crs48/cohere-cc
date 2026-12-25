import { createContext, useContext } from "react"

/** On somebody's page, the questions say what that person says about them, and not how many people do. */
export interface Companion {
  name: string
  said: ReadonlyMap<string, 1 | -1>
}
export const CompanionContext = createContext<Companion | null>(null)
export const useCompanion = (): Companion | null => useContext(CompanionContext)
