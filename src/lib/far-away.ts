import { type RefObject, useLayoutEffect } from "react"

/** In screens. */
const FAR = 1.5

const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) target.toggleAttribute("data-far", !isIntersecting)
  },
  { rootMargin: `${FAR * 100}% 0px` },
)

/** Every question on the page that is looked after. */
const rows = new Set<Element>()

/**
 * A question that nobody is going to see soon is not drawn, though it keeps its place and its height.
 * So the hundredth answer costs no more than the first. `what` is everything its height depends on.
 * When that changes it is drawn once more, or it would keep the old height, and everything below it
 * would jump as soon as somebody comes near.
 */
export function useFarAway(row: RefObject<HTMLElement | null>, ...what: unknown[]): void {
  useLayoutEffect(() => {
    const element = row.current
    if (!element) return
    rows.add(element)
    lookAgain(element)
    return () => {
      rows.delete(element)
      observer.unobserve(element)
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: whoever calls this says what they are
  }, what)
}

/** An observer that starts afresh says at once whether it is far away. By then it has been drawn, and has its new height. */
function lookAgain(row: Element): void {
  row.removeAttribute("data-far")
  observer.unobserve(row)
  observer.observe(row)
}

/** In a window of another width, every question has another height. */
export function measureAll(): void {
  rows.forEach(lookAgain)
}
