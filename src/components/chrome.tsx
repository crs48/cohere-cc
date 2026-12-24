import {
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  Command,
  Keyboard,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Plus,
  SquarePen,
  UsersRound,
} from "lucide-react"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Avatar } from "@/components/avatar"
import { Keys } from "@/components/kbd"
import { Logo } from "@/components/logo"
import { Ring, Tally } from "@/components/progress"
import { Button, buttonVariants } from "@/components/ui/button"
import { childrenOf, trail } from "@/lib/arrange"
import { askPath } from "@/lib/asking"
import { listStart } from "@/lib/glide"
import { isCalm, lasts, play } from "@/lib/motion"
import { formatCount } from "@/lib/numbers"
import { overlay } from "@/lib/overlay"
import { pageOf } from "@/lib/people"
import { type Look, usePresence } from "@/lib/presence"
import { back, canGoBack, Link, usePlace } from "@/lib/router"
import { asking } from "@/lib/signin"
import { countTopics } from "@/lib/summary"
import { cn } from "@/lib/utils"
import { store, useMe, useSubject, useSubjectLater } from "@/sync/client"
import type { Topic } from "../../shared/protocol.ts"

/**
 * The bar across the top of every page. On a phone it carries the logo. On a wide screen that is
 * in the sidebar, and the bar says where you are.
 */
export function Header({
  title,
  back: hasBack = false,
  stays = false,
  children,
}: {
  title?: ReactNode
  /** For a page you open from another one. */
  back?: boolean
  /** On a wide screen it is always there. On a phone it goes with the page, unless it says what the page is about. */
  stays?: boolean
  children?: ReactNode
}) {
  const me = useMe()
  return (
    <header
      data-moves
      className={cn(
        "relative z-20 flex h-14 items-center gap-1 bg-background px-5 lg:sticky lg:top-2 lg:h-12 lg:border-b lg:pr-3",
        stays && "sticky top-0",
      )}
    >
      {hasBack && canGoBack() && (
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Back"
          className="-ml-4 size-11 lg:hidden"
          onClick={() => back("/")}
        >
          <ChevronLeft data-rise="fade" data-same="back" className="size-5.5" strokeWidth={1.75} />
        </Button>
      )}
      <Link
        to="/"
        aria-label="Cohere"
        data-shared="logo"
        className="mr-auto min-w-0 overflow-hidden rounded-md py-1.5 lg:hidden"
      >
        <Logo />
      </Link>
      <div data-rise="fade" className="mr-auto hidden min-w-0 items-center gap-1 text-[0.8125rem] lg:flex">
        {title}
      </div>
      {children}
      {me ? <AskButton className="lg:hidden" /> : <SignInButton />}
    </header>
  )
}

/** What the page is called, in the bar on a wide screen. */
export const Title = ({ children }: { children: ReactNode }) => <h1 className="truncate font-medium">{children}</h1>
/** The same on a phone, where it is at the top of the page. */
export const PageTitle = ({ children }: { children: ReactNode }) => (
  <h1 className="text-[1.375rem] leading-7 font-semibold tracking-[-0.02em] lg:hidden">{children}</h1>
)

/** A list takes all the room there is. Everything else is in a column in the middle, where it is easier to read. */
export const Column = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("mx-auto max-w-4xl", className)}>{children}</div>
)

/** For visitors, on every page. Asking comes later, because that takes an account as well. */
const SignInButton = () => (
  <Button
    variant="outline"
    data-rise="fade"
    data-same="signin"
    onClick={() => asking.set({})}
    className="roomy relative ml-1 h-9 rounded-full px-3.5 lg:h-7 lg:rounded-md lg:px-2.5 lg:text-[0.8125rem]"
  >
    Sign in
  </Button>
)

function AskButton({ className }: { className?: string }) {
  const { path } = usePlace()
  const topic = path.startsWith("/t/") ? path.slice(3) : null
  return (
    <Link
      to={askPath({ topic })}
      aria-label="Ask a question"
      // The sign itself ends where everything else on the page does.
      className={cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "-mr-[0.9625rem] size-11", className)}
    >
      <Plus className="size-5.5" strokeWidth={1.75} />
    </Link>
  )
}

const isMine = (path: string): boolean => store.me !== null && path === pageOf(store.me.did)

const PAGES: { to: string; name: string; icon: LucideIcon; owns: (path: string) => boolean }[] = [
  {
    to: "/",
    name: "Questions",
    icon: ListChecks,
    owns: (path) => path === "/" || path.startsWith("/t/") || path.startsWith("/q/"),
  },
  { to: "/topics", name: "Topics", icon: LayoutGrid, owns: (path) => path === "/topics" },
  {
    to: "/people",
    name: "People",
    icon: UsersRound,
    owns: (path) => path === "/people" || (path.startsWith("/u/") && !isMine(path)),
  },
  { to: "/you", name: "You", icon: CircleUserRound, owns: (path) => path === "/you" || isMine(path) },
]

/** On a phone: tabs along the bottom, in reach of your thumb. */
export function TabBar() {
  const { path } = usePlace()
  return (
    <nav
      data-tabs
      aria-label="Main"
      className="tab-bar fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {PAGES.map(({ to, name, icon, owns }) => (
        <Tab key={to} to={to} icon={icon} current={owns(path)}>
          {name}
          {to === "/you" && <Answered />}
        </Tab>
      ))}
    </nav>
  )
}

function Tab({
  to,
  icon: Icon,
  current,
  children,
}: {
  to: string
  icon: LucideIcon
  current: boolean
  children: ReactNode
}) {
  const icon = useRef<HTMLSpanElement>(null)
  const was = useRef(current)
  useLayoutEffect(() => {
    if (current && !was.current) play(icon.current!, { transform: (left) => `scale(${1 - left * 0.2})` }, "pop")
    was.current = current
  }, [current])
  return (
    <Link
      to={to}
      aria-current={current ? "page" : undefined}
      // The first tap on where you are leads to the beginning of the list, and another one to the top of the page.
      onClick={() => {
        if (current && scrollY <= listStart())
          setTimeout(() => scrollTo({ top: 0, behavior: isCalm() ? "instant" : "smooth" }))
      }}
      className="tab flex h-13 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium outline-none focus-visible:bg-muted low:h-9 low:flex-row low:gap-2 low:text-xs"
    >
      <span ref={icon}>
        <PageIcon to={to} icon={Icon} current={current} className="size-5" />
      </span>
      <span>{children}</span>
    </Link>
  )
}

/** Whoever is signed in sees at a glance that they are, and as whom. */
function PageIcon({
  to,
  icon: Icon,
  current,
  className,
}: {
  to: string
  icon: LucideIcon
  current: boolean
  className: string
}) {
  const me = useMe()
  if (to !== "/you" || !me) return <Icon className={className} strokeWidth={current ? 2.1 : 1.75} />
  return <Avatar person={me} className={cn(className, "me text-[0.5625rem]")} />
}

const ITEM =
  "nav-item flex h-7.5 shrink-0 items-center gap-2.5 rounded-md px-2 text-[0.8125rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"

/** On a wide screen: the same down the side, and every topic. Only one of them all is where you are. */
export function Sidebar() {
  const { path } = usePlace()
  const isHere = ({ owns }: (typeof PAGES)[number]) => owns(path) && !path.startsWith("/t/")
  return (
    <aside className="sticky top-0 z-40 hidden h-dvh w-61 shrink-0 flex-col px-3 pb-3 lg:flex">
      <div className="flex h-14 shrink-0 items-center gap-0.5 pl-2">
        <Link to="/" className="mr-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring-soft">
          <Logo className="text-[0.9375rem]" />
        </Link>
        <Link
          to={askPath({ topic: path.startsWith("/t/") ? path.slice(3) : null })}
          aria-label="Ask a question"
          data-tip="Ask a question"
          data-keys="C"
          className="nav-item flex size-7.5 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"
        >
          <SquarePen className="size-4" strokeWidth={1.75} />
        </Link>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-px">
        {PAGES.map((page) => (
          <Link key={page.to} to={page.to} aria-current={isHere(page) ? "page" : undefined} className={ITEM}>
            <PageIcon to={page.to} icon={page.icon} current={false} className="size-4" />
            <span>
              {page.name}
              {page.to === "/you" && <Answered />}
            </span>
          </Link>
        ))}
      </nav>
      <Areas />
      <div className="mt-2 flex flex-col gap-px">
        <Tool icon={Command} keys={["⌘", "K"]} onClick={() => overlay.set("menu")}>
          Find anything
        </Tool>
        <Tool icon={Keyboard} keys={["?"]} onClick={() => overlay.set("keys")}>
          Keyboard shortcuts
        </Tool>
      </div>
    </aside>
  )
}

function Tool({
  icon: Icon,
  keys,
  onClick,
  children,
}: {
  icon: LucideIcon
  keys: string[]
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" className={ITEM} onClick={onClick}>
      <Icon className="size-4" strokeWidth={1.75} />
      <span className="mr-auto">{children}</span>
      <Keys of={keys} />
    </button>
  )
}

/** All the areas and how far you have got with each, and the topics in those you have been to. */
function Areas() {
  const { path } = usePlace()
  const list = useRef<HTMLElement>(null)
  useSubject("catalogue")
  useSubjectLater("answers")
  const { byTopic } = countTopics(store)
  const here = path.startsWith("/t/") ? trail(store.topics, path.slice(3)).map(({ id }) => id) : []
  // The one you go to opens, and stays open when you go on. If it closed, the list would move away under your mouse.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const [area] = here
  const [last, setLast] = useState<string>()
  if (area !== last) {
    setLast(area)
    if (area) setOpened(new Set([...opened, area]))
  }
  const toggle = (id: string) =>
    setOpened(new Set(opened.has(id) ? [...opened].filter((each) => each !== id) : [...opened, id]))
  // biome-ignore lint/correctness/useExhaustiveDependencies: whenever you are somewhere else
  useEffect(() => {
    const show = () => {
      const current = list.current?.querySelector("[aria-current]")
      current?.scrollIntoView({ block: "nearest", behavior: isCalm() ? "instant" : "smooth" })
    }
    const timer = setTimeout(show, lasts("swift"))
    return () => clearTimeout(timer)
  }, [path])

  const part = (id: string) => {
    const { questions = 0, answered = 0 } = byTopic.get(id) ?? {}
    return questions > 0 ? answered / questions : 0
  }
  const item = ({ id, name }: Topic, className?: string) => (
    <Link to={`/t/${id}`} aria-current={here.at(-1) === id ? "page" : undefined} className={cn(ITEM, className)}>
      <Ring part={part(id)} className="mx-px size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
    </Link>
  )
  return (
    <nav
      ref={list}
      aria-label="Topics"
      className="no-scrollbar -mx-3 mt-6 min-h-0 flex-1 scroll-py-1 overflow-y-auto px-3"
    >
      <ul className="flex flex-col gap-px">
        {childrenOf(store.topics, null).map((area) => {
          const isOpen = opened.has(area.id)
          return (
            <li key={area.id}>
              <div className="group relative">
                {item(area, "pr-8")}
                <button
                  type="button"
                  aria-label={`Topics in ${area.name}`}
                  aria-expanded={isOpen}
                  onClick={() => toggle(area.id)}
                  className="nav-item absolute top-1.25 right-1 flex size-5 items-center justify-center rounded-sm opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring-soft aria-expanded:opacity-100"
                >
                  <ChevronRight
                    className={cn("size-3.5 transition-transform", isOpen && "rotate-90")}
                    strokeWidth={2}
                  />
                </button>
              </div>
              <Branch open={isOpen}>
                {childrenOf(store.topics, area.id).map((topic) => (
                  <li key={topic.id}>{item(topic, "pl-6.5")}</li>
                ))}
              </Branch>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/** A fraction of a row is a fraction of its height, so nobody has to measure it. */
const UNFOLDED: Look = { gridTemplateRows: (out) => `${1 - out}fr`, opacity: (out) => 1 - out }

/** Part of a tree. What is below it makes room as it opens. */
function Branch({ open, children }: { open: boolean; children: ReactNode }) {
  const branch = useRef<HTMLDivElement>(null)
  if (!usePresence(open, branch, UNFOLDED, { going: "swift" })) return null
  return (
    <div ref={branch} inert={!open} className="grid grid-rows-[1fr]">
      <ul className="flex min-h-0 flex-col gap-px overflow-hidden pt-px">{children}</ul>
    </div>
  )
}

function Answered() {
  useSubjectLater("answers")
  useSubject("catalogue")
  const count = store.answered
  return count > 0 ? <Tally text={` · ${formatCount(count)}`} className="font-normal" /> : null
}
