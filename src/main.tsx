import "./index.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { SyncResponse } from "../shared/protocol.ts"
import { App } from "./app.tsx"
import { Recover } from "./components/recover.tsx"
import { inPlace } from "./lib/answering.ts"
import { follow } from "./lib/follow.ts"
import { listenToKeys } from "./lib/keys.ts"
import { navigate } from "./lib/router.tsx"
import { readProblem, takeWaiting } from "./lib/signin.ts"
import { listenToSwipes } from "./lib/swipe.ts"
import { keepCopy } from "./lib/updates.ts"
import { circle, engine } from "./sync/client.ts"

await engine.load(sentAlong())
comeBack()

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
engine.start()
circle.start(inPlace)
keepCopy()

/** Somebody may have just been to Bluesky to sign in. */
function comeBack(): void {
  const address = readProblem(location.pathname + location.search)
  if (address) navigate(address, { replace: true })
  // What they tapped before they left counts now. If they are not signed in after all, it is gone.
  const waiting = takeWaiting()
  if (waiting) engine.answer(waiting.id, waiting.choice)
}

/** The questions that came with the page, unless the connection broke off in the middle of them. */
function sentAlong(): SyncResponse | null {
  try {
    return JSON.parse(document.getElementById("snapshot")?.textContent ?? "null")
  } catch {
    return null
  }
}
