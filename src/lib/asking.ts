import { MAX_BODY } from "../../shared/ask.ts"
import type { AskProblem } from "../../shared/protocol.ts"

export function explain(problem: AskProblem | undefined): string {
  switch (problem) {
    case "short":
      return "A question needs a few more words."
    case "long":
      return `A question can have at most ${MAX_BODY} characters.`
    case "link":
      return "That looks like a link, and questions can’t contain any."
    case "duplicate":
      return "Somebody has already asked that."
    case "limit":
      return "That’s a lot of new questions for now. Try again later."
    case "topic":
      return "That topic isn’t there any more. Pick another one."
    case "declined":
      return "Your question wasn’t approved."
    default:
      return "This question has been taken down."
  }
}

/** Where the "ask" page starts out with something already filled in. */
export function askPath(draft: { text?: string; topic?: string | null } = {}): string {
  const query = new URLSearchParams()
  if (draft.text) query.set("text", draft.text)
  if (draft.topic) query.set("topic", draft.topic)
  return draft.text || draft.topic ? `/ask?${query}` : "/ask"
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
