import { useState } from "react"
import { store, useSubject } from "@/sync/client"
import { broughtBack } from "./answering"
import { type Arranged, arrange, type Wanted } from "./arrange"
import { isWide } from "./cursor"
import { navigate } from "./router"

interface Arrangement extends Arranged {
  signature: string
  revision: number
  shown: number
}
/**
 * At first there are enough of them for the whole screen, so that they all come up together. If somebody is
 * put back on one that is further down, there are enough for that.
 */
const firstBatch = (ids: string[]): number =>
  Math.max(12, Math.ceil(innerHeight / (isWide() ? 44 : 72)) + 1, ids.indexOf(broughtBack() ?? "") + 12)
const arrangements = new Map<string, Arrangement>()

/**
 * The list stays exactly as it is while you answer, however the numbers move. It is put
 * together when you arrive or ask for something else, and remembered for when you come back.
 */
export function useArrangement(key: string, wanted: Omit<Wanted, "seed">) {
  const catalogue = useSubject("catalogue")
  const [, redraw] = useState(0)
  const signature = JSON.stringify(wanted)

  // The list you came from is still there while you search.
  const nameOf = (key: string) => (wanted.search ? `${key} search` : key)
  let current = arrangements.get(nameOf(key))
  // Nothing is in a list of what you have answered until you have, and that can happen in another tab or on another
  // device. As long as it is empty, it looks out for that.
  const isWaiting = (wanted.show === "answered" || wanted.show === "revisit") && !current?.ids.length
  const revision = catalogue + useSubject(isWaiting ? "answers" : "catalogue")
  const outdated = current?.signature !== signature || (current.ids.length === 0 && current.revision !== revision)
  if (!current || outdated) {
    // Whoever has tapped an answer before they signed in may find that they had answered it long ago, elsewhere.
    const arranged = arrange(store, { ...wanted, seed: Math.random(), also: broughtBack() })
    current = { signature, revision, shown: firstBatch(arranged.ids), ...arranged }
    arrangements.set(nameOf(key), current)
  }
  const arrangement = current

  let fresh: string[] = []
  if (arrangement.revision !== revision && (wanted.show === "unanswered" || wanted.show === "all")) {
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
        shown: firstBatch(ids),
        ids: [...new Set([...fresh, ...ids])],
        close,
      })
    },
  }
}
