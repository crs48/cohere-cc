import "fake-indexeddb/auto"
import { randomUUID } from "node:crypto"
import type { Hono } from "hono"
import { WHO_COOKIE } from "../shared/protocol.ts"
import { Engine, type TabMessage } from "../src/sync/engine.ts"
import { Local } from "../src/sync/local.ts"
import { type Accepted, Store } from "../src/sync/store.ts"
import { Cookies, databaseOf, type SignedIn, signIn } from "./helpers.ts"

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

/** One person's browser: the real store, engine and storage, talking to the real server. Somebody is signed in. */
export function browser(app: Hono, network: Network = online, gatherMs = 0, storageMs = 5_000) {
  const profile = randomUUID()
  const state = { network, requests: 0, onOutdated: () => {} }
  const ip = `172.16.${++browsers >> 8}.${browsers & 255}`
  const cookies = new Cookies()
  let ready: Promise<unknown> = Promise.resolve()

  /** From now on it is theirs. Pages that are open do not notice by themselves. */
  const use = (account: SignedIn): void => {
    cookies.clear()
    cookies.add(account.cookie)
    ready = account.ready
  }
  const account = signIn(databaseOf(app))
  use(account)
  let tabs = 0

  const newTab = (): Tab => {
    const who = cookies.get(WHO_COOKIE)
    const store = new Store(who)
    const rejected: string[] = []
    const accepted: Accepted[] = []
    // As in client.ts.
    const name = `${profile}:${who?.split("#")[0] ?? "nobody"}`
    const channel = new BroadcastChannel(name)
    const local = new Local(name)
    // No page does anything before it has loaded. The first one here is spared that, as nothing is saved yet.
    if (tabs++ === 0) void local.begin(who!)
    const engine = new Engine({
      store,
      local,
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
      fetch: async (path, given = {}) => {
        state.requests++
        const headers = new Headers(given.headers)
        headers.set("x-real-ip", ip)
        headers.set("cookie", String(cookies))
        const init = { ...given, headers }
        const arrive = async () => {
          await ready
          return app.request(path, init)
        }
        // A reply that gets lost on the way changes none of the cookies.
        return cookies.keep(await state.network(path, init, arrive))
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
    /** Whoever was signed in at first. */
    account,
    cookies,
    use,
    state,
    newTab,
    /** Another tab, once it has loaded what the browser saved. */
    async visit(): Promise<Tab> {
      const tab = newTab()
      await tab.engine.load()
      return tab
    },
    /** After they have deleted everything, the same person signs in once more. */
    comeBack(): Promise<Tab> {
      use(signIn(databaseOf(app), { did: account.did }))
      return this.visit()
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
