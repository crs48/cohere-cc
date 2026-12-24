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
/** What the address bar should say about each place. It may not have got round to it when you leave. */
const addresses = new Map<string, string>()
const newKey = () => Math.random().toString(36).slice(2)

history.scrollRestoration = "manual"
let place = read()

/** What the browser keeps for us with every entry. `depth` is how many of ours come before it. */
interface Entry {
  key?: string
  depth?: number
}
const depth = (): number => (history.state as Entry | null)?.depth ?? 0

function read(): Place {
  let key = (history.state as Entry | null)?.key
  if (!key) {
    key = newKey()
    history.replaceState({ key, depth: 0 }, "")
  }
  return { key, path: location.pathname, query: new URLSearchParams(location.search) }
}

/** Called just before the page changes, while it still looks the way it did. */
export const leaving: { tell: ((from: Place, to: Place, shown: boolean) => void) | null } = { tell: null }

/** `shown` is whether the way from one page to the other has been shown already. */
function move(shown = false): void {
  const from = place
  place = read()
  settle()
  leaving.tell?.(from, place, shown)
  for (const callback of watchers) callback()
}

/** Going back was somebody's wish here on the page, and not a gesture the browser knows of. */
let asked = false

addEventListener("popstate", (event) => {
  scrolls.set(place.key, scrollY)
  // Whoever swipes back sees the last page slide in. Older browsers do not say so.
  move(!asked && event.hasUAVisualTransition !== false)
  asked = false
})

/** Returns the key of the new place. */
export function navigate(to: string, { replace = false } = {}): string {
  keep()
  // Going where you already are starts the page afresh, without a second entry in the history.
  if (replace || to === location.pathname + location.search)
    history.replaceState({ key: newKey(), depth: depth() }, "", to)
  else history.pushState({ key: newKey(), depth: depth() + 1 }, "", to)
  move()
  return place.key
}

/** Whether there is somewhere on this site to go back to. */
export const canGoBack = (): boolean => depth() > 0

/** Back to where you came from. Whoever has followed a link from elsewhere goes to `otherwise`. */
export function back(otherwise: string): void {
  if (!canGoBack()) {
    navigate(otherwise)
    return
  }
  asked = true
  history.back()
}

let timer = 0

/**
 * Change what the address bar says about the place you are in. It takes a moment, because
 * browsers do not put up with a new address for every keystroke.
 */
export function describe(key: string, address: string): void {
  addresses.set(key, address)
  clearTimeout(timer)
  timer = window.setTimeout(settle, 400)
}

function settle(): void {
  const address = addresses.get(place.key)
  if (address === undefined || address === location.pathname + location.search) return
  history.replaceState(history.state, "", address)
  place = read()
}

/** Remember the place as it is now, because the page is about to change. */
export function keep(): void {
  settle()
  scrolls.set(place.key, scrollY)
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
