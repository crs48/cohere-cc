import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { asking } from "@/lib/signin"

/** In place of a page that is about you, for somebody of whom we do not know who they are. */
export function SignedOut({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-rise className="px-6 py-16 text-center lg:pt-[16vh]">
      <p className="mb-1.5 text-lg font-semibold">{title}</p>
      <p className="mx-auto mb-5 max-w-sm text-sm text-pretty text-muted-foreground">{children}</p>
      <Button
        size="lg"
        onClick={() => asking.set({})}
        // With large letters it takes two lines, and stays on the screen.
        className="h-auto min-h-11 max-w-full rounded-xl px-5 py-2 whitespace-normal lg:min-h-9 lg:rounded-lg lg:px-3.5"
      >
        Sign in with Bluesky
      </Button>
    </div>
  )
}
