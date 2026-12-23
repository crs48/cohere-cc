import { type ComponentProps, type MouseEvent, useSyncExternalStore } from "react"

/**
 * A very small router. Every entry in the browser's history has a key of its own, so a page
 * can remember how you left it for when you come back.
 */
export interface Place {
  key: string
  path: string
  query: URLSearchParams
}

const watchers = new Set<() => void>()
const scrolls = new Map<string, number>()
const newKey = () => Math.random().toString(36).slice(2)

history.scrollRestoration = "manual"
let place = read()

function read(): Place {
  let key = (history.state as { key?: string } | null)?.key
  if (!key) {
    key = newKey()
    history.replaceState({ key }, "")
  }
  return { key, path: location.pathname, query: new URLSearchParams(location.search) }
}

function move(): void {
  place = read()
  for (const callback of watchers) callback()
}

addEventListener("popstate", () => {
  scrolls.set(place.key, scrollY)
  move()
})

/** Returns the key of the new place. */
export function navigate(to: string, { replace = false } = {}): string {
  scrolls.set(place.key, scrollY)
  // Going where you already are starts the page afresh, without a second entry in the history.
  if (replace || to === location.pathname + location.search) history.replaceState({ key: newKey() }, "", to)
  else history.pushState({ key: newKey() }, "", to)
  move()
  return place.key
}

/** Change what the address bar says about a place, unless you have moved on from it. */
export function describe(key: string, address: string): void {
  if (key !== place.key || address === location.pathname + location.search) return
  history.replaceState(history.state, "", address)
}

/** How far down you were when you left this place, if you have been there before. */
export const savedScroll = (key: string): number | undefined => scrolls.get(key)

export function usePlace(): Place {
  return useSyncExternalStore(
    (callback) => {
      watchers.add(callback)
      return () => watchers.delete(callback)
    },
    () => place,
  )
}

export function Link({ to, replace, onClick, ...props }: ComponentProps<"a"> & { to: string; replace?: boolean }) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    const newTab = event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
    if (event.defaultPrevented || newTab) return
    event.preventDefault()
    navigate(to, { replace })
  }
  return <a {...props} href={to} onClick={follow} />
}
