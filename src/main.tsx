import "./index.css"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { SyncResponse } from "../shared/protocol.ts"
import { App } from "./app.tsx"
import { keepCopy } from "./lib/updates.ts"
import { engine } from "./sync/client.ts"

const data = document.getElementById("snapshot")?.textContent
await engine.load(data ? (JSON.parse(data) as SyncResponse) : null)

// Safari only shows a button as pressed if something on the page listens for touches.
document.addEventListener("touchstart", () => {}, { passive: true })

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
engine.start()
keepCopy()
