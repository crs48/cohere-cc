/**
 * What the browser and the server say to each other.
 *
 *   GET    /api/sync     everything that changed since the cursors the browser holds
 *   POST   /api/push     your answers and new questions, then the same as sync
 *   GET    /api/live     a stream of changes, as other people make them
 *   POST   /api/signin   where to go to sign in with Bluesky
 *   POST   /api/signout  this browser is nobody's any more
 *   DELETE /api/me       forget you and everything you answered
 *   GET    /api/before   how much this browser answered when nobody had to sign in
 *   DELETE /api/before   forget that
 *
 * What it says about the people around you is in people.ts, and what the owners say to it about new
 * questions is in review.ts.
 */

/** Raise this when an old browser tab could misread a new response. It will reload itself. */
export const PROTOCOL = 3

export const PROTOCOL_HEADER = "x-cohere-protocol"

/**
 * With every request a page says whom it belongs to: <did>#<id>. That proves nothing. The session does,
 * in a cookie that no page can read. But somebody else may have signed in on another tab since, and then
 * the two do not agree, and no answer gets a name that it was not given for.
 */
export const WHO_HEADER = "x-cohere-who"
/** Where a page finds that out. */
export const WHO_COOKIE = "cohere_who"

/** The key that each browser made up for itself when nobody had to sign in. Only /api/before still knows it. */
export const OLD_KEY_HEADER = "x-cohere-key"

/** Disagree, pass, agree. */
export type Choice = -1 | 0 | 1

/** How much somebody cares about a question: a little, as much as about anything else, or a lot. */
export type Care = -1 | 0 | 1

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
  /** Whoever asked it, if they have an account and nothing against being named to everybody. */
  by?: Person
}

/** Somebody on Bluesky, as everybody here sees them. */
export interface Person {
  /** Who they are. The rest can change. */
  did: string
  /** The DID once more if they have no valid one. */
  handle: string
  name: string | null
  /** The address of a small picture. */
  avatar: string | null
}

/** You. Whoever deletes everything and signs in again gets another id, so that nothing old comes back. */
export interface Me extends Person {
  id: string
}

export const whoIs = ({ did, id }: Pick<Me, "did" | "id">): string => `${did}#${id}`

export interface SignInRequest {
  /** Whatever they have typed. Without it, Bluesky asks them who they are. */
  handle?: string
  /** They have no account yet, and want to make one there. */
  create?: boolean
  /** Which page to come back to, as a path on this site. */
  back: string
  /** Which version of the words about answering in public they have said yes to. */
  agreed: string
}

/** The address to go to now. Otherwise nobody has that handle, or Bluesky does not answer. */
export type SignInReply = { url: string } | { problem: "handle" | "unreachable" }

/**
 * What the page they come back to finds in its address, as ?signin= if nobody is signed in after all. If it
 * has worked, the id of whoever has just signed in is there instead.
 */
export type SignInProblem = "cancelled" | "failed" | "other-browser"

/**
 * `heat` is log2 of the number of answers, where newer ones count for more: it doubles every day. There is
 * none while there are only a few of them. `rev` counts up on every change, so a late message is never applied
 * over a newer one. It begins anywhere, because it is nobody's business how many changes there were.
 *
 * The last two say how many of those who agree care a lot, and of those who disagree: in percent, in steps
 * of ten, and only once there are enough of them that this says nothing about any one of them.
 */
export type StatsRow = [
  id: string,
  agree: number,
  pass: number,
  disagree: number,
  heat: number | null,
  rev: number,
  agreeCare: number | null,
  disagreeCare: number | null,
]

/**
 * Without a choice, it is an answer that has been taken back. It counts nowhere. `revisit` says that they want
 * to come back to this question. That goes to nobody but them, and neither does how much they care.
 */
export type VoteRow = [questionId: string, choice: Choice | null, at: number, care: Care, revisit: boolean]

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
  /** Whoever is signed in, or null if nobody is. */
  me: Me | null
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
