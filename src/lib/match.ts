/** With fewer questions than this in common, nobody can say. */
export const ENOUGH_TO_MATCH = 10

/**
 * How much two people agree, in percent. `both` is how many questions both have agreed or disagreed with, and
 * `same` how often they said the same. Everybody starts at 50 %, and each question moves that a little, so
 * nobody is a perfect match after ten lucky ones. Null if they have too little in common to say anything.
 */
export function match(both: number, same: number): number | null {
  if (both < ENOUGH_TO_MATCH) return null
  return Math.round((100 * (same + 2)) / (both + 4))
}
