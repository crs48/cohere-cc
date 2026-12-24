import { WHO_COOKIE } from "../../shared/protocol.ts"

/**
 * Whoever is signed in, going by the one cookie that a page can read, or null for nobody. A page asks
 * this when it loads, and belongs to them from then on.
 */
export function whoIn(cookies: string): string | null {
  const cookie = cookies.split("; ").find((each) => each.startsWith(`${WHO_COOKIE}=`))
  try {
    const who = decodeURIComponent(cookie?.slice(WHO_COOKIE.length + 1) ?? "")
    return /^did:[a-z]+:[\w.:%-]+#\d+$/.test(who) ? who : null
  } catch {
    // Anybody can write something there. The server puts it right.
    return null
  }
}

/** Each account has a copy of its own in this browser, so that nobody's answers end up under another name. */
export const nameOfCopy = (who: string | null): string => `cohere:${who?.split("#")[0] ?? "nobody"}`
