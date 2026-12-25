import type { Person } from "./protocol.ts"

/**
 * What the server says about the people around you on Bluesky, to nobody but you.
 *
 *   GET /api/circle        what the people you follow and your followers say, as sums for each question
 *   GET /api/people        which of them are here, and how much you agree with each
 *   GET /api/people/:did   one person, and what they said
 *
 * You have to know whom to ask about: nothing lists people by what they answered. And nothing says when
 * somebody answered, or that they passed, which is also how they can take an answer back.
 */

/** How many agree and disagree: first those whom you follow, and then your followers. Somebody can be both. */
export type CircleRow = [questionId: string, agree: number, disagree: number, agree: number, disagree: number]

export interface CircleResponse {
  /** Stands for the database and for who is around you. Send it along the next time. */
  epoch: string
  /** Send it as `since` the next time. It is 0 if something is about to change that only asking for everything shows. */
  cursor: number
  /**
   * These are all the rows there are, because you have asked for them, or because the epoch is another one now.
   * Otherwise only those of questions that somebody has agreed or disagreed with since. That an answer is gone
   * only shows in all of them. With a single person around you, it would say when that person has passed.
   */
  reset: boolean
  /** False while the server is still finding out whom you follow. */
  ready: boolean
  /** How many of them are here. */
  following: number
  followers: number
  rows: CircleRow[]
}

/** With fewer questions in common, how much two people agree would say more about their answers than about them. */
export const ENOUGH = 10

/** Somebody around you. */
export interface Neighbor extends Person {
  /** You follow them. */
  following: boolean
  /** They follow you. */
  follower: boolean
  /**
   * How many questions both of you have agreed or disagreed with, and how often you said the same. Both are 0 as
   * long as there are not ENOUGH of them. They can be a few minutes old.
   */
  both: number
  same: number
}

export interface PeopleResponse {
  ready: boolean
  /** Those with the most questions in common come first. */
  people: Neighbor[]
}

/** Anybody who is here. */
export interface Profile {
  person: Person
  following: boolean
  follower: boolean
  answers: [questionId: string, choice: 1 | -1][]
}
