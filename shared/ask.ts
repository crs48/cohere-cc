import type { AskProblem } from "./protocol.ts"

export const MIN_BODY = 8
export const MAX_BODY = 140

/** Every question that somebody asks here has an id that begins like this, and none of the starter questions has. */
export const ASKED = "u_"
export const askedByVisitor = (id: string): boolean => id.startsWith(ASKED)

/** Characters that show nothing or are only half there, except for the three that emoji and some alphabets need. */
const INVISIBLE = /(?!\u200C|\u200D|\uFE0F)[\p{Default_Ignorable_Code_Point}\p{Cs}\u2800\uFFF9-\uFFFB]/gu

/** Those three do nothing after an ordinary letter, except make the same question look new to the database. */
const JOINER = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Zs}])(?:\u200C|\u200D|\uFE0F)+/gu

/** Tidy what someone typed: one line, single spaces, nothing invisible and no towers of accents. */
export function tidyBody(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(INVISIBLE, "")
    .replace(JOINER, "$1")
    .replace(/(\p{M}{4})\p{M}+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

/** Characters as people count them, and as Postgres's char_length does. */
export const bodyLength = (body: string): number => [...body].length

const LINK = /:\/\/|\bwww\.|[\p{L}\p{N}]\.(com|net|org|info|biz|xyz|shop|site|online|io|ai|app|dev|co|me|tv|gg|ly)\b/iu
/** Any other address. But "dogs.They" only lacks a space, "t.ex." is Swedish, and Node.js is a program. */
const ADDRESS = /[\p{L}\p{N}]{2,}\.(?!js\b)\p{Ll}{2,}(?![\p{L}\p{N}])/u

export function checkBody(body: string): AskProblem | null {
  const length = bodyLength(body)
  const letters = body.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  if (length < MIN_BODY || letters < MIN_BODY / 2) return "short"
  if (length > MAX_BODY) return "long"
  if (LINK.test(body) || ADDRESS.test(body)) return "link"
  return null
}
