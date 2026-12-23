import { CircleUserRound, LayoutGrid, ListChecks, type LucideIcon, Plus, WifiOff, X } from "lucide-react"
import type { ReactNode } from "react"
import { Logo } from "@/components/logo"
import { buttonVariants } from "@/components/ui/button"
import { askPath, explain } from "@/lib/asking"
import { notice } from "@/lib/notice"
import { formatCount } from "@/lib/numbers"
import { Link, usePlace } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { cn } from "@/lib/utils"
import { engine, reword, store, useConnection, useSubject } from "@/sync/client"

/** The bar across the top of every page. */
export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-14 items-center gap-1 px-4 lg:px-5">
      <Link to="/" aria-label="Cohere" className="mr-auto min-w-0 overflow-hidden rounded-md lg:hidden">
        <Logo />
      </Link>
      {children}
      <AskButton className="lg:hidden" />
    </header>
  )
}

function AskButton({ className }: { className?: string }) {
  const { path } = usePlace()
  const topic = path.startsWith("/t/") ? path.slice(3) : null
  return (
    <Link
      to={askPath({ topic })}
      aria-label="Ask a question"
      className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "-mr-2 size-11", className)}
    >
      <Plus className="size-6" />
    </Link>
  )
}

const PAGES: { to: string; name: string; icon: LucideIcon; owns: (path: string) => boolean }[] = [
  {
    to: "/",
    name: "Questions",
    icon: ListChecks,
    owns: (path) => path === "/" || path.startsWith("/t/") || path.startsWith("/q/"),
  },
  { to: "/topics", name: "Topics", icon: LayoutGrid, owns: (path) => path === "/topics" },
  { to: "/you", name: "You", icon: CircleUserRound, owns: (path) => path === "/you" },
]

/** On a phone: tabs along the bottom, in reach of your thumb. */
export function TabBar() {
  const { path } = usePlace()
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {PAGES.map(({ to, name, icon: Icon, owns }) => (
        <Link
          key={to}
          to={to}
          aria-current={owns(path) ? "page" : undefined}
          className="flex h-13 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium text-muted-foreground outline-none focus-visible:bg-muted aria-[current]:text-foreground"
        >
          <Icon className="size-5.5" strokeWidth={owns(path) ? 2.4 : 1.9} />
          <span>
            {name}
            {to === "/you" && <Answered />}
          </span>
        </Link>
      ))}
    </nav>
  )
}

/** On a wide screen: the same, down the side. */
export function Sidebar() {
  const { path } = usePlace()
  return (
    <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 py-4 lg:flex">
      <Link to="/" className="mb-5 self-start rounded-md px-3">
        <Logo />
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-1">
        {PAGES.map(({ to, name, icon: Icon, owns }) => (
          <Link
            key={to}
            to={to}
            aria-current={owns(path) ? "page" : undefined}
            className="flex h-10 items-center gap-3 rounded-lg px-3 font-medium text-muted-foreground hover:bg-muted aria-[current]:bg-muted aria-[current]:text-foreground"
          >
            <Icon className="size-5" />
            <span>
              {name}
              {to === "/you" && <Answered />}
            </span>
          </Link>
        ))}
      </nav>
      <Link to={askPath()} className={cn(buttonVariants({ size: "lg" }), "mt-4 h-10")}>
        <Plus /> Ask a question
      </Link>
      {(path === "/" || path.startsWith("/t/")) && (
        <dl className="mt-auto grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 px-3 text-xs text-muted-foreground">
          {[
            ["D", "Disagree"],
            ["S", "Pass"],
            ["A", "Agree"],
            ["J K", "Next, previous"],
            ["/", "Search"],
          ].map(([key, does]) => (
            <div key={key} className="contents">
              <dt>
                <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans">{key}</kbd>
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      )}
    </aside>
  )
}

function Answered() {
  useSubject("answers")
  useSubject("catalogue")
  const count = store.answered
  return count > 0 ? <span className="font-normal tabular-nums">{` · ${formatCount(count)}`}</span> : null
}

const MESSAGE =
  "pointer-events-auto flex min-w-0 max-w-md items-center gap-2 rounded-lg bg-primary py-1 pr-2 pl-4 text-sm text-primary-foreground shadow-lg"
const MESSAGE_BUTTON = "h-9 shrink-0 rounded px-2 font-semibold underline underline-offset-2"

/** The bottom of the screen says one thing at a time. */
export function Status() {
  const message = useSignal(notice)
  const { online } = useConnection()
  const { path } = usePlace()
  useSubject("answers")
  useSubject("catalogue")
  // While you are writing one question, nothing gets in the way with another.
  const rejected = path === "/ask" ? undefined : store.rejected
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-30 flex justify-center p-3 lg:bottom-0"
    >
      {message ? (
        <div className={MESSAGE}>
          <p className="py-1.5 pr-2">{message.text}</p>
          {message.action && (
            <button
              type="button"
              className={MESSAGE_BUTTON}
              onClick={() => {
                message.action!.run()
                notice.set(null)
              }}
            >
              {message.action.label}
            </button>
          )}
        </div>
      ) : rejected ? (
        <div className={MESSAGE}>
          <p className="min-w-0 py-1.5">
            <span className="block truncate opacity-75">{rejected.question.body}</span>
            <span>{explain(rejected.problem)}</span>
          </p>
          <button type="button" className={MESSAGE_BUTTON} onClick={() => reword(rejected)}>
            Edit
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            className="flex size-9 shrink-0 items-center justify-center rounded"
            onClick={() => engine.dismiss(rejected.question.id)}
          >
            <X className="size-4" />
          </button>
        </div>
      ) : (
        !online && (
          <div className="flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-xs text-muted-foreground shadow-sm">
            <WifiOff className="size-3.5" />
            <span>{store.pending > 0 ? "Offline. Your answers will be sent later." : "Offline"}</span>
          </div>
        )
      )}
    </div>
  )
}
