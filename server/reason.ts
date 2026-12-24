/** Why something went wrong, down to the first cause. By itself, Node only says "fetch failed", which helps nobody. */
export function reasonOf(error: unknown): string {
  const reasons = new Set<string>()
  const left = [error]
  for (let n = 0; n < 10 && left.length > 0; n++) {
    const each = left.shift()
    if (!(each instanceof Error)) continue
    if (each.message) reasons.add(each.message)
    // A name can stand for several addresses, and then each of them has failed for a reason of its own.
    left.push(...(each instanceof AggregateError ? each.errors : []), each.cause)
  }
  return [...reasons].join(": ") || String(error)
}
