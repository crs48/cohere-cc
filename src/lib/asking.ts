import { MAX_BODY, MIN_BODY } from "../../shared/ask.ts"
import type { AskProblem } from "../../shared/protocol.ts"

export function explain(problem: AskProblem | undefined): string {
  switch (problem) {
    case "short":
      return `A question needs at least ${MIN_BODY} characters.`
    case "long":
      return `A question can have at most ${MAX_BODY} characters.`
    case "link":
      return "Questions can’t contain links."
    case "duplicate":
      return "Somebody has already asked that."
    case "limit":
      return "That’s a lot of questions for one day. Try again tomorrow."
    case "topic":
      return "That topic isn’t there any more. Pick another one."
    default:
      return "This question has been taken down."
  }
}

/** Where the "ask" page starts out with something already filled in. */
export function askPath(draft: { text?: string; topic?: string | null } = {}): string {
  const query = new URLSearchParams()
  if (draft.text) query.set("text", draft.text)
  if (draft.topic) query.set("topic", draft.topic)
  return query.size > 0 ? `/ask?${query}` : "/ask"
}

/** What somebody was writing, and the place in the browser's history where they wrote it. */
export interface Draft {
  place: string
  text: string
  topicId: string
}
const DRAFT = "cohere:draft"

/** Hold on to a draft while its writer looks at another question, or the browser reloads the page. */
export function keepDraft(draft: Draft): void {
  try {
    sessionStorage.setItem(DRAFT, JSON.stringify(draft))
  } catch {
    // Then it lasts for as long as they stay on the page.
  }
}

export function savedDraft(place: string): Draft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT) ?? "null") as Draft | null
    return draft?.place === place ? draft : null
  } catch {
    return null
  }
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
export function newQuestionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20))
  return `u_${Array.from(bytes, (byte) => LETTERS[byte % LETTERS.length]).join("")}`
}
