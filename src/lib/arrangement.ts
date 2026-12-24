import { useState } from "react"
import { store, useSubject } from "@/sync/client"
import { type Arranged, arrange, type Wanted } from "./arrange"
import { isWide } from "./cursor"
import { navigate } from "./router"

interface Arrangement extends Arranged {
  signature: string
  revision: number
  shown: number
}
/** At first there are enough of them for the whole screen, so that they all come up together. */
const firstBatch = (): number => Math.max(12, Math.ceil(innerHeight / (isWide() ? 44 : 72)) + 1)
const arrangements = new Map<string, Arrangement>()

/**
 * The list stays exactly as it is while you answer, however the numbers move. It is put
 * together when you arrive or ask for something else, and remembered for when you come back.
 */
export function useArrangement(key: string, wanted: Omit<Wanted, "seed">) {
  const revision = useSubject("catalogue")
  const [, redraw] = useState(0)
  const signature = JSON.stringify(wanted)

  // The list you came from is still there while you search.
  const nameOf = (key: string) => (wanted.search ? `${key} search` : key)
  let current = arrangements.get(nameOf(key))
  const outdated = current?.signature !== signature || (current.ids.length === 0 && current.revision !== revision)
  if (!current || outdated) {
    current = { signature, revision, shown: firstBatch(), ...arrange(store, { ...wanted, seed: Math.random() }) }
    arrangements.set(nameOf(key), current)
  }
  const arrangement = current

  let fresh: string[] = []
  if (arrangement.revision !== revision && wanted.show !== "answered") {
    const known = new Set(arrangement.ids)
    const all = arrange(store, { ...wanted, sort: "new", show: "unanswered", seed: 0 })
    fresh = all.ids.filter((id) => !known.has(id))
  }
  return {
    ids: arrangement.ids,
    close: arrangement.close,
    shown: arrangement.shown,
    showMore(shown: number) {
      arrangement.shown = shown
      redraw((n) => n + 1)
    },
    fresh,
    /** Start again from the top, with the new ones first. By popularity they would come last. */
    refresh(address: string) {
      const { ids, close } = arrange(store, { ...wanted, seed: Math.random() })
      const place = navigate(address)
      arrangements.set(nameOf(place), {
        signature,
        revision,
        shown: firstBatch(),
        ids: [...new Set([...fresh, ...ids])],
        close,
      })
    },
  }
}
