import "./index.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { SyncResponse } from "../shared/protocol.ts"
import { App } from "./app.tsx"
import { Recover } from "./components/recover.tsx"
import { listenToAim } from "./lib/aim.ts"
import { inPlace, landLater } from "./lib/answering.ts"
import { moveDraft } from "./lib/asking.ts"
import { follow } from "./lib/follow.ts"
import { listenToKeys } from "./lib/keys.ts"
import { notify } from "./lib/notice.ts"
import { navigate } from "./lib/router.tsx"
import { asking, comeBack, readProblem, signInProblem } from "./lib/signin.ts"
import { listenToTime } from "./lib/sitting.ts"
import { listenToSwipes } from "./lib/swipe.ts"
import { ignoreSecondTaps } from "./lib/twice.ts"
import { keepCopy } from "./lib/updates.ts"
import { before, circle, engine, store } from "./sync/client.ts"

/** Why somebody who is back from Bluesky is not signed in. They hear of it first of all, so this has to come first. */
const PROBLEMS = {
  failed: "Signing in didn’t work.",
  // It can happen with a site on the home screen, when the phone opens Bluesky somewhere else.
  "other-browser": "You began to sign in in another browser. Go back there, or try it here.",
}

await engine.load(sentAlong())
welcomeBack()

// Safari only shows a button as pressed if something on the page listens for touches.
document.addEventListener("touchstart", () => {}, { passive: true })

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Recover>
      <App />
    </Recover>
  </StrictMode>,
)
follow()
listenToKeys()
listenToSwipes()
ignoreSecondTaps()
listenToAim()
listenToTime()
engine.start()
circle.start(inPlace)
keepCopy()

/** Somebody may have just been to Bluesky to sign in. */
function welcomeBack(): void {
  // The address says who has just signed in, so this has to come first.
  const back = comeBack(store.who)
  const address = readProblem(location.pathname + location.search)
  if (address) {
    const place = navigate(address, { replace: true })
    // Only what they were writing right there. Something they had begun before that is still where they left it.
    if (location.pathname === "/ask") moveDraft(place)
  }
  const problem = signInProblem.get()
  if (problem === "cancelled") {
    // Somebody may have signed in on another tab in the meantime.
    if (!store.who) notify("You’re not signed in.")
  } else if (problem) notify(PROBLEMS[problem], { label: "Try again", run: () => asking.set({}) })
  // If they are not signed in after all, what they had tapped is gone.
  if (!back) return
  if (back.answer) landLater(back.answer)
  if (back.question) {
    engine.ask(back.question)
    navigate(`/q/${back.question.id}`, { replace: true })
  }
  void greet()
}

/** Says who they are now, and whether there is something from before that only they can decide about. */
async function greet(): Promise<void> {
  const old = await before()
  const say = () => {
    const me = store.me!
    // Until the server has said more, there is no name to call them by.
    if (me.handle === me.did) return
    stop()
    const text = `Signed in as @${me.handle}`
    if (!old) notify(text)
    else notify(`${text}. This browser has answers from before.`, { label: "Look", run: () => navigate("/you") })
  }
  const stop = store.watch("me", say)
  say()
}

/** The questions that came with the page, unless the connection broke off in the middle of them. */
function sentAlong(): SyncResponse | null {
  try {
    return JSON.parse(document.getElementById("snapshot")?.textContent ?? "null")
  } catch {
    return null
  }
}
