import { Component, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { keep } from "@/lib/router"

/**
 * React is not the only one to change a page: browsers translate it, and extensions do as they
 * please. When React no longer finds what it put there, it takes everything away and gives up.
 * This draws it all afresh instead. Only if that does not help, it says so.
 */
export class Recover extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  #failures: number[] = []

  static getDerivedStateFromError() {
    // The page is still there, and you want to find yourself where you were.
    keep()
    return { failed: true }
  }

  override componentDidCatch() {
    const now = performance.now()
    this.#failures = [...this.#failures.filter((time) => now - time < 10_000), now]
    if (this.#failures.length < 3) this.setState({ failed: false })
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
