import type { View } from "../sync/store.ts"

type Tally = Pick<View, "agree" | "pass" | "disagree" | "total">

/** Whole percentages that add up to exactly 100. */
export function shares({ agree, pass, disagree, total }: Tally): { agree: number; pass: number; disagree: number } {
  const parts = [agree, pass, disagree].map((count) => {
    const exact = total === 0 ? 0 : (count / total) * 100
    return { whole: Math.floor(exact), rest: exact % 1 }
  })
  let missing = total === 0 ? 0 : 100 - parts.reduce((sum, part) => sum + part.whole, 0)
  for (const part of [...parts].sort((a, b) => b.rest - a.rest)) {
    if (missing-- > 0) part.whole++
  }
  return { agree: parts[0]!.whole, pass: parts[1]!.whole, disagree: parts[2]!.whole }
}

const exact = new Intl.NumberFormat("en-US")
const rough = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
export const formatCount = (count: number): string => (count < 10_000 ? exact : rough).format(count)

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${formatCount(count)} ${count === 1 ? one : many}`

/** With fewer people than this taking sides, a percentage says more about chance than about people. */
export const ENOUGH = 5

/** 1 if everybody who took a side took the same one, 0 for an even split, null if it is too soon to say. */
export function coherence({ agree, disagree }: Tally): number | null {
  const sides = agree + disagree
  return sides < ENOUGH ? null : Math.abs(agree - disagree) / sides
}

/** Whether you are on the side most people took. Null if you passed, it is a tie, or it is too soon to say. */
export function withMajority({ choice, agree, disagree }: View): boolean | null {
  if (!choice || agree + disagree < ENOUGH || agree === disagree) return null
  return agree > disagree === (choice === 1)
}
