import type {
  AskProblem,
  Changes,
  Choice,
  LiveMessage,
  Me,
  Question,
  StatsRow,
  SyncResponse,
  Topic,
  VoteRow,
} from "../../shared/protocol.ts"
import { Circle, type SavedCircle } from "./circle.ts"

/** Your answer to one question. */
export interface Vote {
  questionId: string
  /** Null if you have taken it back. This stays all the same, or an older answer could come back from somewhere. */
  choice: Choice | null
  at: number
  /** What the server's tally already includes for you, or null for nothing. */
  counted: Choice | null
  /** Still to be confirmed by the server. */
  dirty: boolean
}

/** A question you asked that is not public yet, and perhaps never will be. */
export interface Asked {
  question: Question
  /** One that was rejected stays until you have dealt with it, so that your words are not lost. */
  status: "sending" | "review" | "rejected"
  problem?: AskProblem | undefined
  /** For a duplicate: the question that says the same already. */
  into?: string
  /** It has been waiting for approval, even if it has to be sent once more. */
  waited?: true
}

/** A question of yours that had to wait for approval, and has got it. */
export interface Accepted {
  /** The way you asked it. */
  mine: Question
  /** What everybody sees: the same one, perhaps reworded, or another one that yours was joined with. */
  now: Question
}

export interface Meta {
  epoch: string | null
  cursor: number
  votesCursor: number
  /** The owner's email address, for anybody who finds something wrong with a question. */
  contact?: string | null
  /** Whether somebody reads new questions before everybody gets to see them. */
  review?: boolean | undefined
  /** Whoever is signed in, the way the server last had them. */
  me?: Me | null
}

/** What changed, for writing to IndexedDB. */
export interface Patch {
  /** Throw away the saved topics, questions and tallies first. */
  replace: boolean
  /** Otherwise, the cursor these changes follow on from. */
  from: number
  topics: Topic[]
  questions: Question[]
  stats: StatsRow[]
  votes: Vote[]
  asked: Asked[]
  removedTopics: string[]
  removedQuestions: string[]
  removedVotes: string[]
  removedAsked: string[]
  meta: Meta
  /** Whose answers these are. */
  who: string | null
}

export interface Saved extends Pick<Patch, "topics" | "questions" | "stats" | "votes" | "asked" | "who"> {
  /** Null if the page was closed before the questions were saved. */
  meta: Meta | null
  circle?: SavedCircle | null
}

/** What one question shows on screen. Replaced and never changed, so React can compare it by identity. */
export interface View {
  choice: Choice | null
  agree: number
  pass: number
  disagree: number
  total: number
}

/**
 * Things to watch besides single questions:
 *   catalogue   questions or topics came, went or changed
 *   answers     you answered something
 *   tallies     somebody did
 *   connection  we reached the server, or lost it
 *   me          you have another name or picture
 */
export type Subject = "catalogue" | "answers" | "tallies" | "connection" | "me"

export interface Connection {
  /** Whether the last attempt to reach the server worked. */
  online: boolean
  /** Whether we have caught up with the server since the page opened. */
  caughtUp: boolean
  /** The server does not know any more who this is. What you answer waits here until you have signed in again. */
  signedOut: boolean
}

/**
 * Everything the app shows, in memory. Reads are instant and answering never waits for
 * anything: the screen shows the server's tally, less what it already counted for you,
 * plus what you just said. When the server confirms, the numbers stay as they are.
 */
export class Store {
  readonly topics = new Map<string, Topic>()
  readonly questions = new Map<string, Question>()
  readonly stats = new Map<string, StatsRow>()
  readonly votes = new Map<string, Vote>()
  readonly asked = new Map<string, Asked>()
  readonly circle = new Circle()
  meta: Meta = { epoch: null, cursor: 0, votesCursor: 0 }
  /** Whose page this is, or null if nobody is signed in. As long as it is open, it is nobody else's. */
  readonly who: string | null
  connection: Connection = { online: true, caughtUp: false, signedOut: false }

  readonly #views = new Map<string, View>()
  readonly #watchers = new Map<string, Set<() => void>>()
  readonly #revisions: Record<Subject, number> = { catalogue: 0, answers: 0, tallies: 0, connection: 0, me: 0 }
  /** You, as long as the server has not said more than `who` does. */
  readonly #unnamed: Me | null

  constructor(who: string | null = null) {
    this.who = who
    const [did = "", id = ""] = who?.split("#") ?? []
    this.#unnamed = who === null ? null : { did, id, handle: did, name: null, avatar: null }
  }

  // ---------------------------------------------------------------- reading

  /** You, or null if nobody is signed in. */
  get me(): Me | null {
    return this.#unnamed && (this.meta.me ?? this.#unnamed)
  }

  get contact(): string | null {
    return this.meta.contact ?? null
  }

  get review(): boolean {
    return this.meta.review ?? true
  }

  /** Whether nobody but you can see this question yet, and somebody has to approve it first. */
  isWaiting(id: string): boolean {
    const status = this.asked.get(id)?.status
    return status === "review" || (status === "sending" && this.review)
  }

  /** Whether you have an answer to this question. `votes` also has those that you have taken back. */
  isAnswered(id: string): boolean {
    return (this.votes.get(id)?.choice ?? null) !== null
  }

  question(id: string): Question | undefined {
    const asked = this.asked.get(id)
    return this.questions.get(id) ?? (asked?.status === "rejected" ? undefined : asked?.question)
  }

  /** The first question of yours that was rejected, if there is one you have not dealt with. */
  get rejected(): Asked | undefined {
    const rejected = [...this.asked.values()].filter(({ status }) => status === "rejected")
    return rejected.sort((a, b) => a.question.createdAt - b.question.createdAt)[0]
  }

  view(id: string): View {
    let view = this.#views.get(id)
    if (!view) {
      view = this.#compute(id)
      this.#views.set(id, view)
    }
    return view
  }

  #compute(id: string): View {
    const row = this.stats.get(id)
    const vote = this.votes.get(id)
    const count = (choice: Choice, tally: number | undefined): number => {
      // With no tally yet there is nothing to take our own answer back out of.
      const others = row ? tally! - (vote?.counted === choice ? 1 : 0) : 0
      return Math.max(0, others) + (vote?.choice === choice ? 1 : 0)
    }
    const agree = count(1, row?.[1])
    const pass = count(0, row?.[2])
    const disagree = count(-1, row?.[3])
    return { choice: vote?.choice ?? null, agree, pass, disagree, total: agree + pass + disagree }
  }

  revision(subject: Subject): number {
    return this.#revisions[subject]
  }

  /** Call back when a question, or a whole subject, changes. Returns a function that stops. */
  watch(target: Subject | (string & {}), callback: () => void): () => void {
    const watchers = this.#watchers.get(target) ?? new Set()
    this.#watchers.set(target, watchers.add(callback))
    return () => {
      watchers.delete(callback)
      if (watchers.size === 0 && this.#watchers.get(target) === watchers) this.#watchers.delete(target)
    }
  }

  #announce(ids: Iterable<string>, subjects: Iterable<Subject>): void {
    const callbacks = new Set<() => void>()
    for (const id of ids) {
      this.#views.delete(id)
      for (const callback of this.#watchers.get(id) ?? []) callbacks.add(callback)
    }
    for (const subject of subjects) {
      this.#revisions[subject]++
      for (const callback of this.#watchers.get(subject) ?? []) callbacks.add(callback)
    }
    for (const callback of callbacks) callback()
  }

  // ---------------------------------------------------------------- your own changes

  /** Without a choice, you take back what you have said. */
  answer(id: string, choice: Choice | null, now: number): Patch | null {
    const before = this.votes.get(id)
    if ((before?.choice ?? null) === choice) return null
    const vote: Vote = {
      questionId: id,
      choice,
      // Clocks get set back now and then. A later answer must still be the later one.
      at: Math.max(now, (before?.at ?? 0) + 1),
      counted: before?.counted ?? null,
      dirty: true,
    }
    this.votes.set(id, vote)
    this.#announce([id], ["answers"])
    return this.#patch({ votes: [vote] })
  }

  /** Answers from another time, which you have only now said are yours. What you have said since stays. */
  takeOver(rows: VoteRow[]): Patch {
    const votes = rows.flatMap(([questionId, choice, at]): Vote[] => {
      const mine = this.votes.get(questionId)
      if (mine && mine.at >= at) return []
      return [{ questionId, choice, at, counted: mine?.counted ?? null, dirty: true }]
    })
    for (const vote of votes) this.votes.set(vote.questionId, vote)
    this.#announce(
      votes.map((vote) => vote.questionId),
      ["answers"],
    )
    return this.#patch({ votes })
  }

  ask(question: Question): Patch {
    const asked: Asked = { question, status: "sending" }
    this.asked.set(question.id, asked)
    this.#announce([question.id], ["catalogue"])
    return this.#patch({ asked: [asked] })
  }

  /** You have dealt with a question that was rejected. */
  dismiss(id: string): Patch {
    this.asked.delete(id)
    this.#announce([id], ["catalogue"])
    return this.#patch({ removedAsked: [id] })
  }

  /** Answers another tab has just given or had confirmed, with the tallies that go with them. */
  adopt({ epoch, votes, stats }: { epoch: string | null; votes: Vote[]; stats: StatsRow[] }): void {
    const changed = new Set<string>()
    // What was counted before the database was replaced says nothing about the one there is now.
    const isSameDatabase = epoch === this.meta.epoch
    if (isSameDatabase) for (const row of stats) if (this.#keepNewer(row)) changed.add(row[0])
    for (const vote of votes) {
      const mine = this.votes.get(vote.questionId)
      if (mine && (vote.at < mine.at || (vote.at === mine.at && (vote.dirty || !mine.dirty)))) continue
      if (isSameDatabase) this.votes.set(vote.questionId, vote)
      else if (vote.dirty) this.votes.set(vote.questionId, { ...vote, counted: mine?.counted ?? null })
      else continue
      changed.add(vote.questionId)
    }
    if (changed.size > 0) this.#announce(changed, ["answers", "tallies"])
  }

  /** How many of the questions that are here you have answered. */
  get answered(): number {
    let count = 0
    for (const id of this.votes.keys()) if (this.questions.has(id) && this.isAnswered(id)) count++
    return count
  }

  get pending(): number {
    let count = 0
    for (const vote of this.votes.values()) if (vote.dirty) count++
    for (const { status } of this.asked.values()) if (status === "sending") count++
    return count
  }

  /** What to send next. An answer to a question you just asked never travels ahead of the question. */
  outbox(maxVotes: number, maxQuestions: number): { votes: Vote[]; questions: Question[] } {
    const unsent = [...this.asked.values()].filter((asked) => asked.status === "sending")
    const questions = unsent.slice(0, maxQuestions).map((asked) => asked.question)
    const waiting = new Set(unsent.slice(maxQuestions).map((asked) => asked.question.id))
    const votes: Vote[] = []
    for (const vote of this.votes.values()) {
      if (votes.length === maxVotes) break
      if (vote.dirty && !waiting.has(vote.questionId)) votes.push(vote)
    }
    return { votes, questions }
  }

  // ---------------------------------------------------------------- changes from elsewhere

  setConnection(change: Partial<Connection>): void {
    const now = { ...this.connection, ...change }
    if (isAlike(now, this.connection)) return
    this.connection = now
    this.#announce([], ["connection"])
  }

  /** Start from what this browser saved last time. */
  hydrate(saved: Saved): void {
    for (const topic of saved.topics) this.topics.set(topic.id, topic)
    for (const question of saved.questions) this.questions.set(question.id, question)
    for (const row of saved.stats) this.stats.set(row[0], row)
    for (const vote of saved.votes) this.votes.set(vote.questionId, vote)
    for (const asked of saved.asked) this.asked.set(asked.question.id, asked)
    if (saved.meta) this.meta = saved.meta
    if (saved.circle) this.circle.take({ reset: true, ...saved.circle })
    this.#announceAll()
  }

  /** The answer to a request. `sent` is what went out with it. */
  applyResponse(response: SyncResponse, sent: Vote[] = []): { patch: Patch; rejected: Asked[]; accepted: Accepted[] } {
    const changed = new Set<string>()
    const votes = new Map<string, Vote>()
    const removedVotes: string[] = []
    const before = this.meta
    const changes = response.reset ? this.#replace(response) : this.#merge(response, changed)
    const { asked, removedAsked, rejected, accepted } = this.#settle(response, changed)

    // When a question of yours is joined with another one, the server takes your answer along. If
    // you have changed your mind just now, it does not know that yet, and has to hear it from here.
    const late = new Map<string, Vote>()
    for (const { mine, now } of accepted) {
      const vote = this.votes.get(mine.id)
      if (!vote || mine.id === now.id) continue
      this.votes.delete(mine.id)
      removedVotes.push(mine.id)
      changed.add(mine.id)
      // As on the server: what you have said about the other one stays, unless you had taken that back by then.
      const other = this.votes.get(now.id)
      if (vote.dirty && (!other || (other.choice === null && other.at < vote.at))) late.set(now.id, vote)
    }

    // Your answers, as the server has them. They are from the same instant as the tallies above.
    const theirs = new Set(response.votes.map((row) => row[0]))
    const sentAt = new Map(sent.map((vote) => [vote.questionId, vote.at]))
    for (const row of response.votes) {
      const [id] = row
      votes.set(id, reconcile(this.votes.get(id), row, sentAt.get(id), response.reset))
    }
    for (const [id, { choice, at }] of late) {
      const theirs = votes.get(id) ?? (response.reset ? undefined : this.votes.get(id))
      if (theirs && (theirs.at >= at || theirs.choice === choice)) continue
      votes.set(id, { questionId: id, choice, at, counted: theirs?.counted ?? null, dirty: true })
    }
    for (const [id, at] of sentAt) {
      if (theirs.has(id)) continue
      const mine = this.votes.get(id)
      if (!mine) continue
      if (mine.at === at) {
        // It was sent and there is no trace of it, so the question is gone.
        this.votes.delete(id)
        removedVotes.push(id)
        changed.add(id)
      } else {
        votes.set(id, { ...mine, counted: null })
      }
    }
    if (response.reset) {
      // The database has forgotten some of your answers, most likely because it was restored
      // from a backup. You still have them, so send them again.
      for (const mine of this.votes.values()) {
        const id = mine.questionId
        if (theirs.has(id) || votes.has(id)) continue
        votes.set(id, { ...mine, counted: null, dirty: true })
      }
    }
    for (const [id, vote] of votes) {
      // One that is no news goes along to be saved all the same, in case that failed the first time.
      const mine = this.votes.get(id)
      if (mine && isAlike(mine, vote)) continue
      this.votes.set(id, vote)
      changed.add(id)
    }

    this.meta = {
      epoch: response.epoch,
      cursor: response.reset ? response.cursor : Math.max(before.cursor, response.cursor),
      votesCursor: response.reset ? response.votesCursor : Math.max(before.votesCursor, response.votesCursor),
      contact: response.contact ?? null,
      review: response.review,
      // The same as before stays the same object, so that nothing is drawn again for it.
      me: before.me && response.me && isAlike(before.me, response.me) ? before.me : response.me,
    }

    const patch = this.#patch({
      ...changes,
      from: before.cursor,
      votes: [...votes.values()],
      asked,
      removedVotes,
      removedAsked,
    })
    if (response.reset) this.#announceAll()
    else {
      const subjects = this.#subjects(patch, changed)
      if (this.contact !== (before.contact ?? null) || this.meta.review !== before.review) subjects.push("catalogue")
      if (this.meta.me !== before.me) subjects.push("me")
      this.#announce(changed, subjects)
    }
    return { patch, rejected, accepted }
  }

  /**
   * A message from the live stream. `complete` is false if some of it could not be used,
   * or if it does not follow on from what we have, in which case it is time to sync.
   */
  applyLive(message: LiveMessage): { patch: Patch | null; complete: boolean; accepted: Accepted[] } {
    if (message.epoch !== this.meta.epoch || message.from > this.meta.cursor)
      return { patch: null, complete: false, accepted: [] }
    const changed = new Set<string>()
    // The stream has everybody's tallies but not your own answers, so while one of yours is
    // on its way there is no telling whether a tally already includes it. Leave that tally
    // out, and leave the cursor where it is, so that the next sync brings it again.
    const stats = message.stats.filter(([id]) => !this.votes.get(id)?.dirty)
    // Nor does it say what became of a question of yours that was waiting for approval.
    const declined = message.removedQuestions.some((id) => this.asked.has(id))
    const complete = stats.length === message.stats.length && !declined
    const changes = this.#merge({ ...message, stats }, changed)
    const { removedAsked, accepted } = this.#published()
    const from = this.meta.cursor
    if (complete) this.meta = { ...this.meta, cursor: Math.max(from, message.cursor) }
    const patch = this.#patch({ ...changes, from, removedAsked })
    this.#announce(changed, this.#subjects(patch, changed))
    return { patch, complete, accepted }
  }

  #replace(response: SyncResponse): Partial<Patch> {
    this.topics.clear()
    this.questions.clear()
    this.stats.clear()
    for (const topic of response.topics) this.topics.set(topic.id, topic)
    for (const question of response.questions) this.questions.set(question.id, question)
    for (const row of response.stats) this.stats.set(row[0], row)
    const { topics, questions, stats } = response
    return { replace: true, topics, questions, stats }
  }

  #merge(changes: Changes, changed: Set<string>): Partial<Patch> {
    const patch: Partial<Patch> = { stats: [] }
    // A slow reply can arrive after the live stream has moved on. Its questions are old news.
    if (changes.cursor >= this.meta.cursor) {
      for (const topic of changes.topics) this.topics.set(topic.id, topic)
      for (const question of changes.questions) {
        this.questions.set(question.id, question)
        changed.add(question.id)
      }
      for (const id of changes.removedTopics) this.topics.delete(id)
      for (const id of changes.removedQuestions) {
        this.questions.delete(id)
        // If it ever comes back, its tallies come with it.
        this.stats.delete(id)
        changed.add(id)
      }
      const { topics, questions, removedTopics, removedQuestions } = changes
      Object.assign(patch, { topics, questions, removedTopics, removedQuestions })
    }
    // Tallies carry their own revision number, so those can be judged one by one.
    for (const row of changes.stats) {
      if (this.#keepNewer(row)) changed.add(row[0])
      // One that we have already goes along to be saved, in case that failed the first time.
      if (this.stats.get(row[0])![5] === row[5]) patch.stats!.push(row)
    }
    return patch
  }

  #keepNewer(row: StatsRow): boolean {
    if (row[5] <= (this.stats.get(row[0])?.[5] ?? -1)) return false
    this.stats.set(row[0], row)
    return true
  }

  /** What became of the questions you asked. */
  #settle(response: SyncResponse, changed: Set<string>) {
    const asked: Asked[] = []
    const { removedAsked, accepted } = this.#published()
    if (response.reset) {
      // Ask again about any we were waiting to hear about. The server knows them by id.
      for (const [id, mine] of this.asked) {
        if (mine.status !== "review") continue
        const again: Asked = { ...mine, status: "sending", waited: true }
        this.asked.set(id, again)
        asked.push(again)
      }
    }
    for (const { id, status, problem, into } of response.asked) {
      const mine = this.asked.get(id)
      if (!mine || mine.status === "rejected") continue
      const other = into && hasWaited(mine) ? this.questions.get(into) : undefined
      if (other) accepted.push({ mine: mine.question, now: other })
      if (other || status === "live") {
        this.asked.delete(id)
        removedAsked.push(id)
      } else {
        const now: Asked = { question: mine.question, status, problem, ...(into && { into }) }
        this.asked.set(id, now)
        asked.push(now)
      }
      changed.add(id)
    }
    return { asked, removedAsked, accepted, rejected: asked.filter(({ status }) => status === "rejected") }
  }

  /** Questions of yours that everybody can see now need no special treatment any more. */
  #published(): { removedAsked: string[]; accepted: Accepted[] } {
    const removedAsked: string[] = []
    const accepted: Accepted[] = []
    for (const [id, mine] of this.asked) {
      const now = this.questions.get(id)
      if (!now) continue
      this.asked.delete(id)
      removedAsked.push(id)
      if (hasWaited(mine)) accepted.push({ mine: mine.question, now })
    }
    return { removedAsked, accepted }
  }

  #subjects(patch: Patch, changed: Set<string>): Subject[] {
    const subjects: Subject[] = []
    const { topics, questions, asked, removedTopics, removedQuestions, removedAsked } = patch
    if ([topics, questions, asked, removedTopics, removedQuestions, removedAsked].some((list) => list.length > 0)) {
      subjects.push("catalogue")
    }
    if ([...patch.votes.map((vote) => vote.questionId), ...patch.removedVotes].some((id) => changed.has(id))) {
      subjects.push("answers")
    }
    if (patch.stats.some((row) => changed.has(row[0]))) subjects.push("tallies")
    return subjects
  }

  #announceAll(): void {
    const everything = new Set([...this.#views.keys(), ...this.#watchers.keys()])
    this.#announce(everything, ["catalogue", "answers", "tallies", "me"])
  }

  #patch(changes: Partial<Patch>): Patch {
    return {
      replace: false,
      from: this.meta.cursor,
      topics: [],
      questions: [],
      stats: [],
      votes: [],
      asked: [],
      removedTopics: [],
      removedQuestions: [],
      removedVotes: [],
      removedAsked: [],
      ...changes,
      meta: this.meta,
      who: this.who,
    }
  }
}

const hasWaited = (mine: Asked): boolean => mine.status === "review" || mine.waited === true

/**
 * Combine your answer with the server's copy of it. `sentAt` says which answer was just
 * sent, if one was. `reset` means the tallies have been replaced, with only the server's
 * copy counted in them.
 */
function reconcile(mine: Vote | undefined, row: VoteRow, sentAt: number | undefined, reset: boolean): Vote {
  const [questionId, choice, at] = row
  const theirs: Vote = { questionId, choice, at, counted: choice, dirty: false }
  if (!mine || at >= mine.at) return theirs
  // The server has settled on this for the answer we sent. It may have set the time back, if our clock is fast.
  if (mine.at === sentAt) return { ...theirs, at: mine.at }
  // You changed your mind while the last one was on its way.
  if (mine.dirty) return { ...mine, counted: choice }
  // Yours was confirmed, but the database has since gone back to an earlier copy. Send it again.
  if (reset && choice !== mine.choice) return { ...mine, counted: choice, dirty: true }
  // An old reply that comes after another tab has already heard better.
  return mine
}

/** For small things without anything nested in them. */
const isAlike = <T extends object>(a: T, b: T): boolean =>
  (Object.keys({ ...a, ...b }) as (keyof T)[]).every((name) => a[name] === b[name])
