import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import type { Hono } from "hono"
import { Engine, type TabMessage } from "../src/sync/engine.ts"
import { Local } from "../src/sync/local.ts"
import { type Accepted, Store } from "../src/sync/store.ts"

export type Network = (path: string, init: RequestInit, go: () => Promise<Response>) => Promise<Response>
export const online: Network = (_path, _init, go) => go()
export const offline: Network = () => Promise.reject(new TypeError("Failed to fetch"))

export interface Tab {
  store: Store
  engine: Engine
  rejected: string[]
  /** What this tab has told its reader about questions that had to wait. */
  accepted: Accepted[]
  /** Everything has been deleted, and in a real browser the page would now load again. */
  forgotten: boolean
  /** Whatever it was doing stops there and then, as when a phone kills the page. */
  close(): void
}

let browsers = 0
const open = new Set<Tab>()

/** One person's browser: the real store, engine and storage, talking to the real server. */
export function browser(app: Hono, network: Network = online, gatherMs = 0, storageMs = 5_000) {
  const name = randomUUID()
  const state = { network, requests: 0, onOutdated: () => {} }
  const ip = `172.16.${++browsers >> 8}.${browsers & 255}`

  const newTab = (): Tab => {
    const store = new Store()
    const rejected: string[] = []
    const accepted: Accepted[] = []
    const channel = new BroadcastChannel(name)
    const engine = new Engine({
      store,
      local: new Local(name),
      channel,
      gatherMs,
      retryMs: 5,
      storageMs,
      onRejected: (list) => rejected.push(...list.map((r) => r.problem ?? "gone")),
      onAccepted: (list) => accepted.push(...list),
      onOutdated: () => state.onOutdated(),
      onForgotten: () => {
        tab.forgotten = true
      },
      fetch: (path, init = {}) => {
        state.requests++
        const headers = new Headers(init.headers)
        headers.set("x-real-ip", ip)
        return state.network(path, init, async () => app.request(path, { ...init, headers }))
      },
    })
    channel.onmessage = (event) => engine.hear((event as MessageEvent<TabMessage>).data)
    const tab: Tab = {
      store,
      engine,
      rejected,
      accepted,
      forgotten: false,
      close() {
        engine.stop()
        channel.close()
        open.delete(tab)
      },
    }
    open.add(tab)
    return tab
  }

  return Object.assign(newTab(), {
    state,
    newTab,
    /** Another tab, once it has loaded what the browser saved. */
    async visit(): Promise<Tab> {
      const tab = newTab()
      await tab.engine.load()
      return tab
    },
  })
}

export function closeAll(): void {
  for (const tab of open) tab.close()
}

export const tally = (store: Store, id: string) => {
  const { choice, agree, pass, disagree } = store.view(id)
  return { choice, agree, pass, disagree }
}
