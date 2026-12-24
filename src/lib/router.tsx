import { type ComponentProps, type MouseEvent, useSyncExternalStore } from "react"

/**
 * A very small router. Every entry in the browser's history has a key of its own, so a page
 * can remember how you left it for when you come back.
 */
export interface Place {
  key: string
  path: string
  query: URLSearchParams
  /** The page you have come here from, one of those that are always at hand. It stays marked while you are here. */
  home: string
  /** The list you have come here from: one of those pages as well, or a topic. */
  list: string
}

const watchers = new Set<() => void>()
const scrolls = new Map<string, number>()
/** What the address bar should say about each place. It may not have got round to it when you leave. */
const addresses = new Map<string, string>()
const newKey = () => Math.random().toString(36).slice(2)

/** What the browser keeps for us with every entry. `depth` is how many of ours come before it. */
interface Entry {
  key?: string
  depth?: number
  home?: string
  list?: string
  /** Something lay over the page. Apart from that, this is the same as the entry before it. */
  over?: true
}
const entry = (): Entry => (history.state as Entry | null) ?? {}
const depth = (): number => entry().depth ?? 0

/** The pages that can be reached from everywhere. All others belong to the one you have come from. */
const HOMES = new Set(["/", "/topics", "/people", "/you"])
const isTopic = (path: string): boolean => path.startsWith("/t/")
/** Whoever comes here from elsewhere has not been on any of them. */
const homeOf = (path: string): string => (path.startsWith("/u/") ? "/people" : "/")
/** Whether it is one of those or belongs to one. Where you ask a question, for one, is nowhere in particular. */
export const isPart = (path: string): boolean => HOMES.has(path) || isTopic(path) || /^\/[qu]\//.test(path)

history.scrollRestoration = "manual"
let place = read()
// Nothing lies over a page that has just been loaded. Nobody should have to go back twice to get away from it.
if (entry().over) history.back()

function read(): Place {
  if (!entry().key) history.replaceState({ key: newKey(), depth: 0 }, "")
  const { pathname: path, search } = location
  const { key, home = homeOf(path), list = home } = entry()
  const isHome = HOMES.has(path)
  return {
    key: key!,
    path,
    query: new URLSearchParams(search),
    home: isHome ? path : home,
    list: isHome || isTopic(path) ? path : list,
  }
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
/** Takes away what lies over the page, if anything does. */
let uncover: (() => void) | null = null

addEventListener("popstate", (event) => {
  uncover?.()
  // Going forward does not bring it up again.
  if (entry().over) return history.back()
  // The page below it has never been away.
  if (entry().key === place.key) return settle()
  scrolls.set(place.key, scrollY)
  // Whoever swipes back sees the last page slide in. Older browsers do not say so.
  move(!asked && event.hasUAVisualTransition !== false)
  asked = false
})

/** Returns the key of the new place. */
export function navigate(to: string, { replace = false } = {}): string {
  keep()
  const { home, list } = place
  const next = { key: newKey(), home, list }
  // Going where you already are starts the page afresh, without a second entry in the history.
  if (replace || to === location.pathname + location.search) history.replaceState({ ...next, depth: depth() }, "", to)
  // What lies over the page is not a place to come back to.
  else if (entry().over) history.replaceState({ ...next, depth: depth() + 1 }, "", to)
  else history.pushState({ ...next, depth: depth() + 1 }, "", to)
  move()
  return place.key
}

/**
 * Something has come up that covers the page. Whoever goes back then, with the button or the gesture that every phone
 * has for it, wants to be rid of that, and not of the page. So it gets an entry of its own in the history, and going
 * back from there calls `close`. Returns what to do once it has gone, in whichever way.
 */
export function cover(close: () => void): () => void {
  if (!entry().over) history.pushState({ ...entry(), over: true }, "")
  uncover = close
  return () => {
    uncover = null
    // It may be drawn afresh, and be back at once.
    queueMicrotask(() => !uncover && entry().over && history.back())
  }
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
