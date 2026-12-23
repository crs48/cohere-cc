/*
 * Keeps a copy of the app in the browser, so that it opens at once and works offline.
 * The build fills in the version and the list of files. See vite.config.ts.
 */
const CACHE = "cohere-__VERSION__"
const FILES = ["__FILES__"]
/** Every page is this one file. What is on it comes from the browser's own copy of the questions. */
const SHELL = "/shell"

self.addEventListener("install", (event) => event.waitUntil(install()))
self.addEventListener("activate", (event) => event.waitUntil(activate()))

async function install() {
  const cache = await caches.open(CACHE)
  await cache.addAll([SHELL, ...FILES].map((file) => new Request(file, { cache: "reload" })))
  // In the middle of a deployment the page can come from one version and this list from
  // another. Do not keep a page whose files are missing. The browser tries again later.
  const page = await (await cache.match(SHELL)).text()
  for (const [file] of page.matchAll(/\/assets\/[\w.-]+/g)) {
    if (!FILES.includes(file)) {
      await caches.delete(CACHE)
      throw new Error(`${file} belongs to another version`)
    }
  }
  await self.skipWaiting()
}

async function activate() {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name)
  await self.clients.claim()
}

self.addEventListener("fetch", (event) => {
  const { request } = event
  const { origin, pathname } = new URL(request.url)
  if (request.method !== "GET" || origin !== location.origin) return
  if (pathname.startsWith("/api/") || pathname === "/healthz") return
  const isPage = request.mode === "navigate" && !/\.\w+$/.test(pathname)
  event.respondWith(answer(request, isPage ? SHELL : request))
})

async function answer(request, wanted) {
  const cache = await caches.open(CACHE)
  return (await cache.match(wanted, { ignoreVary: true })) ?? fetch(request)
}
