import {
  ChevronLeft,
  CircleUserRound,
  Keyboard,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Plus,
  Search,
  SquarePen,
  WifiOff,
  X,
} from "lucide-react"
import type { ReactNode } from "react"
import { Logo } from "@/components/logo"
import { Ring } from "@/components/progress"
import { Button, buttonVariants } from "@/components/ui/button"
import { childrenOf, trail } from "@/lib/arrange"
import { askPath, explain } from "@/lib/asking"
import { notice } from "@/lib/notice"
import { formatCount } from "@/lib/numbers"
import { overlay } from "@/lib/overlay"
import { back, canGoBack, Link, usePlace } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { countTopics } from "@/lib/summary"
import { cn } from "@/lib/utils"
import { engine, reword, store, useConnection, useSubject, useSubjectLater } from "@/sync/client"
import type { Topic } from "../../shared/protocol.ts"

/**
 * The bar across the top of every page. On a phone it carries the logo. On a wide screen that is
 * in the sidebar, and the bar says where you are.
 */
export function Header({
  title,
  back: hasBack = false,
  children,
}: {
  title?: ReactNode
  /** For a page you open from another one. */
  back?: boolean
  children?: ReactNode
}) {
  return (
    <header
      data-moves
      className="flex h-14 items-center gap-1 px-4 lg:sticky lg:top-2 lg:z-20 lg:h-12 lg:border-b lg:bg-background lg:pr-3 lg:pl-5"
    >
      {hasBack && canGoBack() && (
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Back"
          className="-ml-3 size-11 lg:hidden"
          onClick={() => back("/")}
        >
          <ChevronLeft className="size-5.5" strokeWidth={1.75} />
        </Button>
      )}
      <Link
        to="/"
        aria-label="Cohere"
        data-shared="logo"
        className="mr-auto min-w-0 overflow-hidden rounded-md lg:hidden"
      >
        <Logo />
      </Link>
      <div className="mr-auto hidden min-w-0 items-center gap-1.5 text-[0.8125rem] lg:flex">{title}</div>
      {children}
      <AskButton className="lg:hidden" />
    </header>
  )
}

/** What the page is called: at the top of it, or in the bar on a wide screen. */
export const Title = ({ children }: { children: ReactNode }) => <h1 className="truncate font-medium">{children}</h1>

function AskButton({ className }: { className?: string }) {
  const { path } = usePlace()
  const topic = path.startsWith("/t/") ? path.slice(3) : null
  return (
    <Link
      to={askPath({ topic })}
      aria-label="Ask a question"
      className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "-mr-2 size-11", className)}
    >
      <Plus className="size-5.5" strokeWidth={1.75} />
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
      data-tabs
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-3 border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {PAGES.map(({ to, name, icon: Icon, owns }) => (
        <Link
          key={to}
          to={to}
          aria-current={owns(path) ? "page" : undefined}
          className="tab flex h-13 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium outline-none focus-visible:bg-muted"
        >
          <Icon className="size-5" strokeWidth={owns(path) ? 2.1 : 1.75} />
          <span>
            {name}
            {to === "/you" && <Answered />}
          </span>
        </Link>
      ))}
    </nav>
  )
}

const ITEM =
  "nav-item flex h-7.5 shrink-0 items-center gap-2.5 rounded-md px-2 text-[0.8125rem] font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring-soft"
const TOOL =
  "nav-item flex size-7.5 items-center justify-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring-soft"

/** On a wide screen: the same down the side, and every topic. */
export function Sidebar() {
  const { path } = usePlace()
  return (
    <aside className="sticky top-0 z-40 hidden h-dvh w-61 shrink-0 flex-col px-3 pb-3 lg:flex">
      <div className="flex h-14 shrink-0 items-center gap-0.5 pl-2">
        <Link to="/" className="mr-auto rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring-soft">
          <Logo className="text-[0.9375rem]" />
        </Link>
        <button
          type="button"
          aria-label="Find anything"
          title="Find anything (⌘K)"
          className={TOOL}
          onClick={() => overlay.set("menu")}
        >
          <Search className="size-4" strokeWidth={1.75} />
        </button>
        <Link
          to={askPath({ topic: path.startsWith("/t/") ? path.slice(3) : null })}
          aria-label="Ask a question"
          title="Ask a question (C)"
          className={TOOL}
        >
          <SquarePen className="size-4" strokeWidth={1.75} />
        </Link>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-px">
        {PAGES.map(({ to, name, icon: Icon, owns }) => (
          <Link key={to} to={to} aria-current={owns(path) ? "page" : undefined} className={ITEM}>
            <Icon className="size-4" strokeWidth={1.75} />
            <span>
              {name}
              {to === "/you" && <Answered />}
            </span>
          </Link>
        ))}
      </nav>
      <Areas />
      <button type="button" className={cn(ITEM, "mt-2")} onClick={() => overlay.set("keys")}>
        <Keyboard className="size-4" strokeWidth={1.75} />
        Shortcuts
        <kbd className="ml-auto font-sans text-xs font-normal">?</kbd>
      </button>
    </aside>
  )
}

/** All the areas and how far you have got with each, and the topics in the one you are in. */
function Areas() {
  const { path } = usePlace()
  useSubject("catalogue")
  useSubjectLater("answers")
  const { byTopic } = countTopics(store)
  const here = path.startsWith("/t/") ? trail(store.topics, path.slice(3)).map(({ id }) => id) : []
  const part = (id: string) => {
    const { questions = 0, answered = 0 } = byTopic.get(id) ?? {}
    return questions > 0 ? answered / questions : 0
  }
  const item = ({ id, name }: Topic, className?: string) => (
    <Link to={`/t/${id}`} aria-current={here.at(-1) === id ? "page" : undefined} className={cn(ITEM, className)}>
      <Ring part={part(id)} className="size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
    </Link>
  )
  return (
    <nav aria-label="Topics" className="no-scrollbar -mx-3 mt-5 min-h-0 flex-1 overflow-y-auto px-3">
      <h2 className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">Topics</h2>
      <ul className="flex flex-col gap-px">
        {childrenOf(store.topics, null).map((area) => (
          <li key={area.id}>
            {item(area)}
            {here[0] === area.id && (
              <ul className="my-px flex flex-col gap-px">
                {childrenOf(store.topics, area.id).map((topic) => (
                  <li key={topic.id}>{item(topic, "pl-6.5")}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Answered() {
  useSubjectLater("answers")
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
      className="pointer-events-none fixed inset-x-0 bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-40 flex justify-center p-3 lg:bottom-2"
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
