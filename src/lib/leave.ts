import { engine } from "@/sync/client"
import { notify, withdraw } from "./notice"
import { signOut, Unsent } from "./signin"

/** Signs out, or says what is in the way. Then somebody can stay, or leave all the same. */
export async function leave(anyway = false): Promise<void> {
  // No page can get at the cookie that says who they are. Only the server can take it away.
  if (!navigator.onLine) return notify("You’re offline. You can sign out once you’re back online.")
  try {
    await signOut(engine, { anyway })
  } catch (error) {
    if (!(error instanceof Unsent)) return notify("That didn’t work. Check your connection and try again.")
    // It can be answers, and also questions of their own.
    const text =
      error.count === 1
        ? "What you said last hasn’t been sent yet. It stays on this device until you sign in here again."
        : `The last ${error.count} things you said haven’t been sent yet. They stay on this device until you sign in here again.`
    notify(text, { label: "Sign out anyway", run: () => void leave(true) })
    const stop = engine.store.watch("connection", () => {
      if (engine.store.pending > 0) return
      stop()
      withdraw(text)
    })
  }
}
