import {
  type Choice,
  PROTOCOL,
  PROTOCOL_HEADER,
  type Question,
  type SignInProblem,
  type SignInReply,
  type SignInRequest,
} from "../../shared/protocol.ts"
import { after, type Engine } from "../sync/engine.ts"
import type { Marks } from "../sync/store.ts"
import { Signal } from "./signal.ts"
import { updateNow } from "./updates.ts"

/**
 * Which words people say yes to when they sign in. The server keeps it with their account, so whoever changes
 * what the page says about answering in public has to change this as well.
 */
export const AGREED = "1"

/** Our server waits up to ten seconds for Bluesky. */
const PATIENCE_MS = 20_000
const HOUR = 60 * 60_000

/** Why nobody gets to Bluesky: it knows no such handle, it does not answer, we do not, or it was tried too often. */
export type Obstacle = "handle" | "unreachable" | "offline" | "limit"

/** What somebody tapped while nobody was signed in. */
export interface Waiting {
  id: string
  choice: Choice
  /** What they have said along with it, as with Shift. */
  marks?: Partial<Marks> | undefined
}

/** What somebody wanted to do when it turned out that they have to sign in first. It is done once they are back. */
export interface Asking {
  answer?: Waiting | undefined
  question?: Question | undefined
}
/** Whether somebody is being asked to sign in right now. */
export const asking = new Signal<Asking | null>(null)

interface Leaving extends Pick<SignInRequest, "handle" | "create">, Asking {}

/** Leaves for Bluesky, which sends them back to this very page. If they cannot leave, this says why. */
export async function signIn({ handle, create, ...asked }: Leaving = {}): Promise<Obstacle | null> {
  const back = location.pathname + location.search
  try {
    const response = await post("/api/signin", { handle, create, back, agreed: AGREED } satisfies SignInRequest)
    if (response.status === 409) await updateNow()
    if (!response.ok) return response.status === 429 ? "limit" : "offline"
    const reply = (await response.json()) as SignInReply
    if ("problem" in reply) return reply.problem
    // Not any sooner, and also if there is nothing to keep, because then whatever is left there goes. Otherwise
    // somebody could give up, and what they had tapped would get the name of whoever signs in next.
    keepForLater(asked)
    location.assign(reply.url)
  } catch {
    return "offline"
  }
  // The other page takes a moment, and until then a button has to stay busy. Whoever comes back can use it again.
  await new Promise((done) => setTimeout(done, 5_000))
  return null
}

/** So many answers and questions have not been sent yet, and would wait here until whoever gave them is back. */
export class Unsent extends Error {
  readonly count: number
  constructor(count: number) {
    super(`${count} have not been sent`)
    this.count = count
  }
}

/**
 * What is saved in this browser stays, for when the same person comes back. Throws if the server cannot be
 * reached, and also (see Unsent) if something could not be sent, unless they want to leave anyway.
 */
export async function signOut(engine: Engine, { anyway = false } = {}): Promise<void> {
  // What they have just said still goes out in their name.
  await engine.flush()
  const { pending } = engine.store
  if (pending > 0 && !anyway) throw new Unsent(pending)
  const response = await post("/api/signout")
  if (!response.ok) throw new Error(`The server answered ${response.status}`)
  engine.leave()
  location.assign("/")
}

function post(path: string, body: object = {}): Promise<Response> {
  const headers = { [PROTOCOL_HEADER]: String(PROTOCOL), "content-type": "application/json" }
  return fetch(path, { method: "POST", headers, body: JSON.stringify(body), signal: after(PATIENCE_MS) })
}

// ---------------------------------------------------------------- coming back

const PROBLEMS: readonly string[] = ["cancelled", "failed", "other-browser"] satisfies SignInProblem[]

/** Why somebody who has just come back is not signed in after all. */
export const signInProblem = new Signal<SignInProblem | null>(null)

/** Takes that out of an address, and returns the rest of it. It is null if there was nothing to take out. */
export function readProblem(address: string): string | null {
  const [start, query] = address.split("?")
  // An address that begins with two slashes leads to another site, and the browser would refuse to go there.
  const path = start!.replace(/^\/+/, "/")
  const params = new URLSearchParams(query)
  const problem = params.get("signin")
  if (problem === null) return null
  if (PROBLEMS.includes(problem)) signInProblem.set(problem as SignInProblem)
  params.delete("signin")
  const rest = String(params)
  return rest ? `${path}?${rest}` : path
}

const AWAY = "cohere:away"

/** Makes a note of what somebody wanted to do when this tab went off to Bluesky. There is only ever one. */
export function keepForLater(asked: Asking): void {
  try {
    sessionStorage.setItem(AWAY, JSON.stringify({ ...asked, at: Date.now() }))
  } catch {
    // Then they have to do it once more.
  }
}

/**
 * What this tab was away for, but only once, and only if `who` has just signed in with it. The address says so.
 * Somebody can also come back without having done that, and find that another one has signed in meanwhile, on
 * another tab. That one has said nothing. It is null unless they have just signed in.
 */
export function comeBack(who: string | null): Asking | null {
  const arrived = new URLSearchParams(location.search).get("signin")
  const kept = takeKept()
  if (!who || who.split("#")[1] !== arrived) return null
  if (!kept || Date.now() - kept.at >= HOUR) return {}
  const { at: _, ...asked } = kept
  return asked
}

function takeKept(): (Asking & { at: number }) | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(AWAY) ?? "null")
    sessionStorage.removeItem(AWAY)
    return kept
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- the next time

const HANDLE = "cohere:handle"

function savedHandle(): string | null {
  try {
    return localStorage.getItem(HANDLE)
  } catch {
    return null
  }
}

/** Who was signed in here last. It stays after they have signed out, so that they need not type it again. */
export const lastHandle = new Signal(savedHandle())
lastHandle.watch(() => {
  const handle = lastHandle.get()
  try {
    if (handle) localStorage.setItem(HANDLE, handle)
    else localStorage.removeItem(HANDLE)
  } catch {
    // Then they have to type it.
  }
})
