import type { ReactNode } from "react"
import { Header } from "@/components/chrome"
import { buttonVariants } from "@/components/ui/button"
import { Link } from "@/lib/router"

interface Props {
  title: string
  children?: ReactNode
  /** There is something at this address, but not right now. */
  isLate?: boolean
}

/** An address that leads nowhere says so, and shows the way to the questions. */
export function Nowhere({ title, children, isLate = false }: Props) {
  return (
    <>
      <Header back title={!isLate && <p className="font-medium">Not found</p>} />
      <div data-rise className="px-5 pt-[22vh] pb-16 text-center">
        <h1 className="mb-1.5 text-lg font-semibold">{title}</h1>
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
