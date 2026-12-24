import type { AskProblem, Question } from "./protocol.ts"

/**
 * What the owners' page and the server say to each other. Nobody else ever sees any of it.
 *
 *   GET  /api/review       the questions that wait, the oldest first
 *   POST /api/review/:id   what is to become of one of them
 */

/** The key, as encodeURIComponent writes it, because a header cannot carry every character. */
export const REVIEW_HEADER = "x-cohere-review"

/** Nobody can guess a key of this length, however long they try. */
export const MIN_REVIEW_KEY = 20

export interface Queue {
  /** With the name that everybody is going to see, if there is one. */
  waiting: Question[]
  /** How many there are, in case they do not all fit in one reply. */
  total: number
}

export type Verdict =
  | { action: "publish"; body: string; topicId: string }
  /** It asks the same as this public question, so let the two be one. */
  | { action: "merge"; into: string }
  | { action: "decline" }

export type Settled =
  | {
      done: "live" | "merged" | "declined" | "gone"
      /** Somebody else was quicker, or the reply to an earlier try got lost. Nothing has changed. */
      already: boolean
    }
  | {
      /** Why it still waits. `into` means that the question to join it with is not public any more. */
      problem: AskProblem | "into"
      /** The public question that has the same words. */
      into?: string
    }
