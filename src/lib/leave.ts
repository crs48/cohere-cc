import { engine } from "@/sync/client"
import { notify } from "./notice"
import { signOut, Unsent } from "./signin"

/** Signs out, or says what is in the way. Then somebody can stay, or leave all the same. */
export async function leave(anyway = false): Promise<void> {
  try {
    await signOut(engine, { anyway })
  } catch (error) {
    if (!(error instanceof Unsent)) return notify("That didn’t work. Check your connection and try again.")
    const text =
      error.count === 1
        ? "Your last answer hasn’t been sent yet. It stays on this device until you sign in here again."
        : `${error.count} answers haven’t been sent yet. They stay on this device until you sign in here again.`
    notify(text, { label: "Sign out anyway", run: () => void leave(true) })
  }
}
