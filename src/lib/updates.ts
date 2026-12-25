import { Signal } from "./signal.ts"

const HOUR = 60 * 60_000

/** Somebody is sitting with a question. However new the next version is, the page waits until they are done. */
export const undisturbed = new Signal(false)

/**
 * The service worker keeps a copy of the app in the browser, so it opens at once and works
 * offline. When there is a new version it is fetched in the background, and the page
 * switches over the next time nobody is looking at it.
 */
export function keepCopy(): void {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return
  const { serviceWorker } = navigator
  // The first worker ever comes with the version that is on the screen already.
  let installed = serviceWorker.controller !== null
  let outdated = false
  let checked = Date.now()

  const switchOver = () => {
    if (outdated && document.hidden && !undisturbed.get()) location.reload()
  }
  serviceWorker.addEventListener("controllerchange", () => {
    outdated = installed
    installed = true
    switchOver()
  })
  document.addEventListener("visibilitychange", () => {
    switchOver()
    // Browsers look for a new version when a page is opened, but on a phone it can stay open for weeks.
    if (document.hidden || Date.now() - checked < HOUR) return
    checked = Date.now()
    void serviceWorker.ready.then((registration) => registration.update()).catch(() => {})
  })

  const register = () => void serviceWorker.register("/sw.js").catch(() => {})
  if (document.readyState === "complete") register()
  else addEventListener("load", register)
}

/** Whether this page has just been loaded again. If that has not helped, it could go on forever. */
function isReloaded(): boolean {
  const [arrival] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[]
  return arrival?.type === "reload" && performance.now() < 60_000
}

/** Whoever is signed in now gets a page of their own. */
export function loadAgain(): void {
  if (!isReloaded()) location.reload()
}

/** The server no longer understands this version of the page. Get the new one right away. */
export async function updateNow(): Promise<void> {
  // If that is what just happened, the new version is not out everywhere yet. Give it a minute.
  if (isReloaded()) return
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    await registration?.update()
    const incoming = registration?.installing ?? registration?.waiting
    if (incoming) await settled(incoming)
  } catch {
    // Then an ordinary reload has to do.
  }
  await quiet()
  location.reload()
}

/**
 * They are done, but the page is not, for so many milliseconds: what they have answered is saved, the circle goes back to
 * its place, and so does the page in its history. A page that is on its way back there cannot be loaded again.
 */
const AFTERWARDS_MS = 600

const quiet = (): Promise<void> =>
  new Promise((done) => {
    if (!undisturbed.get()) return done()
    let soon: ReturnType<typeof setTimeout> | undefined
    undisturbed.watch(() => {
      clearTimeout(soon)
      if (!undisturbed.get()) soon = setTimeout(done, AFTERWARDS_MS)
    })
  })

/** Wait until a new worker has taken over, or has given up. */
function settled(worker: ServiceWorker): Promise<void> {
  return new Promise((done) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated" || worker.state === "redundant") done()
    })
  })
}
