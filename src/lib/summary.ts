import type { Store } from "../sync/store.ts"
import { trail } from "./arrange.ts"
import { coherence, withMajority } from "./numbers.ts"

export interface TopicSummary {
  questions: number
  answered: number
  /** How one-sided the answers are, over the questions you have answered. Null until there is enough to go on. */
  coherence: number | null
  /** Questions where you took a side and there is a majority to compare with. */
  compared: number
  withMajority: number
}

export interface Summary {
  all: TopicSummary
  /** Includes everything below each topic. */
  byTopic: Map<string, TopicSummary>
  /** Where you are in the smallest minority, the loneliest first. */
  apart: { id: string; share: number }[]
}

/** This many questions make a pattern. Fewer are a coincidence. */
const PATTERN = 3

/** How many questions there are in every topic, and how many of them you have answered. */
export function countTopics(store: Store): { byTopic: Map<string, Pick<TopicSummary, "questions" | "answered">> } {
  const byTopic = new Map<string, { questions: number; answered: number }>()
  for (const { id, topicId } of store.questions.values()) {
    const answered = store.isAnswered(id) ? 1 : 0
    for (const topic of trail(store.topics, topicId)) {
      const count = byTopic.get(topic.id) ?? { questions: 0, answered: 0 }
      byTopic.set(topic.id, { questions: count.questions + 1, answered: count.answered + answered })
    }
  }
  return { byTopic }
}

/** How you compare with everybody else. It only looks at questions you have answered, so it gives nothing away. */
export function summarize(store: Store): Summary {
  const sums = new Map<string | null, TopicSummary & { scores: number[] }>()
  const sumFor = (id: string | null) => {
    let sum = sums.get(id)
    if (!sum) {
      sum = { questions: 0, answered: 0, coherence: null, compared: 0, withMajority: 0, scores: [] }
      sums.set(id, sum)
    }
    return sum
  }
  const apart: Summary["apart"] = []
  const all = sumFor(null)

  for (const question of store.questions.values()) {
    const places = [all, ...trail(store.topics, question.topicId).map((topic) => sumFor(topic.id))]
    for (const sum of places) sum.questions++
    if (!store.isAnswered(question.id)) continue

    const view = store.view(question.id)
    const score = coherence(view)
    const majority = withMajority(view)
    for (const sum of places) {
      sum.answered++
      if (score !== null) sum.scores.push(score)
      if (majority !== null) sum.compared++
      if (majority) sum.withMajority++
    }
    if (majority === false) {
      const mine = view.choice === 1 ? view.agree : view.disagree
      apart.push({ id: question.id, share: mine / (view.agree + view.disagree) })
    }
  }

  const finish = ({ scores, ...sum }: TopicSummary & { scores: number[] }): TopicSummary => ({
    ...sum,
    coherence: scores.length < PATTERN ? null : scores.reduce((a, b) => a + b, 0) / scores.length,
  })
  const byTopic = new Map<string, TopicSummary>()
  for (const [id, sum] of sums) if (id !== null) byTopic.set(id, finish(sum))
  return { all: finish(all), byTopic, apart: apart.sort((a, b) => a.share - b.share) }
}

export { PATTERN }
