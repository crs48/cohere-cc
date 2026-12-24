import { Component, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { keep } from "@/lib/router"

const SEARCH = "input[type=search]"
interface State {
  failed: boolean
  /** Whether you were typing in the search field when it happened. */
  searching: boolean
}

/**
 * React is not the only one to change a page: browsers translate it, and extensions do as they
 * please. When React no longer finds what it put there, it takes everything away and gives up.
 * This draws it all afresh instead. Only if that does not help, it says so.
 */
export class Recover extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false, searching: false }
  #failures: number[] = []

  static getDerivedStateFromError(): State {
    // The page is still there, and you want to find yourself where you were.
    keep()
    return { failed: true, searching: document.activeElement?.matches(SEARCH) ?? false }
  }

  override componentDidCatch() {
    const now = performance.now()
    this.#failures = [...this.#failures.filter((time) => now - time < 10_000), now]
    if (this.#failures.length < 3) this.setState({ failed: false })
  }

  override componentDidUpdate(_: unknown, before: State) {
    // Letters that miss the field would answer questions: A, S and D do.
    if (before.failed && !this.state.failed && this.state.searching)
      document.querySelector<HTMLElement>(SEARCH)?.focus({ preventScroll: true })
  }

  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="px-6 py-16 text-center">
        <div role="alert">
          <h1 className="mb-5 text-lg font-semibold">Something went wrong</h1>
        </div>
        <Button size="lg" onClick={() => location.reload()}>
          Try again
        </Button>
      </main>
    )
  }
}
