import { engine, store } from "@/sync/client"
import type { Care } from "../../shared/protocol.ts"
import type { Marks } from "../sync/store.ts"
import { isNobody } from "./answering"
import { lastInput } from "./cursor"
import { say, tell } from "./notice"
import { placeOf } from "./parts"
import { asking } from "./signin"

/** The first tap is for what somebody cares about a lot. Another one makes it a little, and the third takes it back. */
const next = (care: Care): Care => (care === 0 ? 1 : care === 1 ? -1 : 0)

const inWords = (care: Care): string =>
  care === 0 ? "You care as much as usual" : `You care a ${care === 1 ? "lot" : "little"}`

/** Says how much you care about a question on which you have taken a side. */
export function care(id: string, much: Care = next(store.view(id).care)): void {
  if (store.view(id).choice) mark(id, { care: much }, inWords(much))
}

/** Says that you want to come back to a question you have answered, or that you no longer do. */
export function revisit(id: string, wanted = !store.view(id).revisit): void {
  if (store.isAnswered(id)) mark(id, { revisit: wanted }, wanted ? "Saved under Revisit" : "No longer under Revisit")
}

function mark(id: string, marks: Partial<Marks>, text: string): void {
  if (isNobody()) {
    asking.set({})
    return
  }
  if (!engine.mark(id, marks)) return
  if (lastInput() === "touch") navigator.vibrate?.(8)
  const [name] = Object.keys(marks)
  const sign = placeOf(id)?.querySelector<HTMLElement>(`.sign[data-sign="${name}"]`)
  if (sign) tell(sign, text)
  say(`${text}.`)
}
