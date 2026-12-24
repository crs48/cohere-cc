import type { ReactNode } from "react"
import { Header } from "@/components/chrome"
import { buttonVariants } from "@/components/ui/button"
import { Link } from "@/lib/router"

/** An address that leads nowhere says so, and shows the way to the questions. */
export function Nowhere({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <Header back title={<p className="font-medium">Not found</p>} />
      <div data-rise className="px-6 py-16 text-center lg:pt-[22vh]">
        <h1 className="mb-1.5 text-lg font-semibold tracking-[-0.014em]">{title}</h1>
        <p className="mx-auto mb-5 max-w-sm text-sm text-balance text-muted-foreground">
          {children ?? "Maybe the address has a typing error in it, or it has moved."}
        </p>
        <Link to="/" className={buttonVariants({ size: "main" })}>
          See all questions
        </Link>
      </div>
    </>
  )
}
