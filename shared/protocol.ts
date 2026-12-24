/**
 * What the browser and the server say to each other.
 *
 *   GET    /api/sync   everything that changed since the cursors the browser holds
 *   POST   /api/push   answers and new questions from this browser, then the same as sync
 *   GET    /api/live   a stream of changes, as other people make them
 *   DELETE /api/me     forget this browser and everything it answered
 *
 * What the owners say to it about new questions is in review.ts.
 */

/** Raise this when an old browser tab could misread a new response. It will reload itself. */
export const PROTOCOL = 1

export const PROTOCOL_HEADER = "x-cohere-protocol"
export const KEY_HEADER = "x-cohere-key"

/** Disagree, pass, agree. */
export type Choice = -1 | 0 | 1

export interface Topic {
  id: string
  parentId: string | null
  name: string
  description: string
  position: number
}

export interface Question {
  id: string
  topicId: string
  body: string
  /** Unix milliseconds. */
  createdAt: number
}

/**
 * `heat` is log2 of the number of answers, where newer ones count for more: it doubles every day.
 * `rev` counts up on every change, so a late message is never applied over a newer one.
 */
export type StatsRow = [id: string, agree: number, pass: number, disagree: number, heat: number | null, rev: number]

/** Without a choice, it is an answer that has been taken back. It counts nowhere. */
export type VoteRow = [questionId: string, choice: Choice | null, at: number]

/** Changes to what everybody sees. Rows are whole, so applying one twice does no harm. */
export interface Changes {
  /** Covers every change after `from`, up to `cursor`. */
  from: number
  cursor: number
  topics: Topic[]
  questions: Question[]
  stats: StatsRow[]
  removedTopics: string[]
  removedQuestions: string[]
}

/** One message on the live stream. */
export interface LiveMessage extends Changes {
  epoch: string
}

export type AskProblem = "short" | "long" | "link" | "duplicate" | "limit" | "topic" | "declined"

export interface AskResult {
  id: string
  /** `review` means it is saved but only its author sees it until the owner approves it. */
  status: "live" | "review" | "rejected"
  problem?: AskProblem
  /** For a duplicate: the question that says the same already. */
  into?: string
}

export interface SyncResponse extends Changes {
  /** Identifies this copy of the database. When it changes, start over. */
  epoch: string
  /** The response is everything, not a difference: replace what you have. */
  reset: boolean
  /** The key the server knows this browser by, or null if it has never answered anything. */
  key: string | null
  /** Your own answers. They have their own cursor because the live stream does not carry them. */
  votes: VoteRow[]
  votesCursor: number
  /** What became of the questions you just sent, and of any others of yours that are not public. */
  asked: AskResult[]
  /** The owner's email address, for anybody who finds something wrong with a question. */
  contact: string | null
  /** Whether somebody reads new questions before everybody gets to see them. Older servers do not say. */
  review?: boolean
}

export interface PushRequest {
  epoch: string | null
  since: number
  votesSince: number
  votes: VoteRow[]
  questions: Question[]
}

export const MAX_VOTES_PER_PUSH = 200
export const MAX_QUESTIONS_PER_PUSH = 10
