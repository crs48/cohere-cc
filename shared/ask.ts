import type { AskProblem } from "./protocol.ts"

export const MIN_BODY = 8
export const MAX_BODY = 140

/** Tidy what someone typed: one line, single spaces, no invisible characters. */
export function tidyBody(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** Characters as people count them, and as Postgres's char_length does. */
export const bodyLength = (body: string): number => [...body].length

const LINK =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|ru|cn|xyz|top|info|biz|shop|site|online|link|app|dev|me|ly|gg)\b)/i

export function checkBody(body: string): AskProblem | null {
  const length = bodyLength(body)
  if (length < MIN_BODY) return "short"
  if (length > MAX_BODY) return "long"
  if (LINK.test(body)) return "link"
  return null
}
