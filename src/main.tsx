import "./index.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { SyncResponse } from "../shared/protocol.ts"
import { App } from "./app.tsx"
import { Recover } from "./components/recover.tsx"
import { listenToAim } from "./lib/aim.ts"
import { follow } from "./lib/follow.ts"
import { listenToKeys } from "./lib/keys.ts"
import { listenToSwipes } from "./lib/swipe.ts"
import { ignoreSecondTaps } from "./lib/twice.ts"
import { keepCopy } from "./lib/updates.ts"
import { engine } from "./sync/client.ts"

await engine.load(sentAlong())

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
engine.start()
keepCopy()

/** The questions that came with the page, unless the connection broke off in the middle of them. */
function sentAlong(): SyncResponse | null {
  try {
    return JSON.parse(document.getElementById("snapshot")?.textContent ?? "null")
  } catch {
    return null
  }
}
