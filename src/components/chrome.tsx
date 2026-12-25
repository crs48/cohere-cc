import {
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  Keyboard,
  LayoutGrid,
  ListChecks,
  type LucideIcon,
  Plus,
  Search,
  SquarePen,
  UsersRound,
} from "lucide-react"
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react"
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
import { type Look, usePresence } from "@/lib/presence"
import { back, canGoBack, isPart, Link, usePlace } from "@/lib/router"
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
        "relative z-20 flex h-14 items-center gap-1 bg-background px-list lg:sticky lg:top-2 lg:h-12 lg:border-b lg:pr-[calc(0.75rem+var(--aside))]",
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
      <div data-rise="fade" data-apart className="mr-auto hidden min-w-0 items-center gap-1 text-2sm lg:flex">
        {title}
      </div>
      {children}
      {me ? <AskButton className="lg:hidden" /> : <SignInButton />}
    </header>
  )
}

/** What the page is called, in the bar on a wide screen. */
export const Title = ({ children }: { children: string }) => (
  <h1 data-same={`title/${children}`} className="truncate font-medium">
    {children}
  </h1>
)
/** The same on a phone, where it is at the top of the page. */
export const PageTitle = ({ children }: { children: ReactNode }) => (
  <h1 className={cn(PAGE_TITLE, "lg:hidden")}>{children}</h1>
)
export const PAGE_TITLE = "text-2xl leading-8 font-semibold"

/** Every page begins and ends where the list does, so that nothing jumps when you go from one to another. */
export const Column = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("mx-(--aside)", className)}>{children}</div>
)

/** For visitors, on every page. Asking comes later, because that takes an account as well. */
const SignInButton = () => (
  <Button
    variant="outline"
    data-rise="fade"
    data-same="signin"
    onClick={() => asking.set({})}
    className="roomy relative ml-1 h-9 rounded-full px-3.5 lg:h-7 lg:rounded-md lg:px-2.5 lg:text-2sm"
  >
    Sign in
  </Button>
)

/** Whether the plus was a cross when it was drawn last, on whichever page that was. */
let wasCross: boolean | undefined

/** The plus leads to where you ask a question. There it is turned into a cross, as in a search, and leads back. */
function AskButton({ className }: { className?: string }) {
  const { path } = usePlace()
  const isCross = path === "/ask"
  const sign = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    const turned = isCross ? -45 : 45
    if (wasCross !== undefined && wasCross !== isCross)
      play(sign.current!, { transform: (left) => `rotate(${turned * left}deg)` }, "swift")
    wasCross = isCross
  }, [isCross])
  // The sign itself ends where everything else on the page does.
  const look = cn(buttonVariants({ variant: "ghost", size: "icon-lg" }), "-mr-[0.9625rem] size-11", className)
  const plus = <Plus ref={sign} className={cn("size-5.5", isCross && "rotate-45")} strokeWidth={1.75} />
  if (isCross)
    return (
      <button type="button" aria-label="Close" className={look} onClick={() => back("/")}>
        {plus}
      </button>
    )
  return (
    <Link to={askPath({ topic: topicOf(path) })} aria-label="Ask a question" className={look}>
      {plus}
    </Link>
  )
}
const topicOf = (path: string): string | null => (path.startsWith("/t/") ? path.slice(3) : null)

/** Next to each other, their signs look equally large, though they are not. */
const PAGES: { to: string; name: string; icon: LucideIcon; size: string }[] = [
  { to: "/", name: "Questions", icon: ListChecks, size: "size-5.5" },
  { to: "/topics", name: "Topics", icon: LayoutGrid, size: "size-5" },
  { to: "/people", name: "People", icon: UsersRound, size: "size-5" },
  { to: "/you", name: "You", icon: CircleUserRound, size: "size-4.75" },
]

/** On a phone: tabs along the bottom, in reach of your thumb. */
export function TabBar() {
  const { path, home } = usePlace()
  return (
    <nav
      id="tabs"
      aria-label="Main"
      className="tab-bar fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {PAGES.map(({ to, name, icon, size }) => (
        <Tab key={to} to={to} icon={icon} size={size} current={to === home && isPart(path)}>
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
  size,
  current,
  children,
}: {
  to: string
  icon: LucideIcon
  size: string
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
      // As large as somebody wants them to be, as long as the four of them fit beside each other.
      className="tab flex h-13 flex-col items-center rounded-lg justify-center gap-1 text-[min(0.6875rem,5vw)] font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring-soft focus-visible:ring-inset low:h-9 low:flex-row low:gap-2 low:text-xs"
    >
      <span ref={icon} className="flex h-5 items-center">
        <PageIcon to={to} icon={Icon} current={current} className={size} />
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
/** You may be on the page itself, or on one that you have opened from there. */
const currentIf = (isHere: boolean, isPage: boolean) => (isHere ? (isPage ? "page" : "true") : undefined)

const ITEM =
  "nav-item flex h-7.5 shrink-0 items-center gap-2.5 rounded-md px-2 text-2sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring-soft pointer-coarse:h-11"

/** On a wide screen: the same down the side, and every topic. Only one of them all is where you are. */
export function Sidebar() {
  const { path, list } = usePlace()
  return (
    <aside className="sticky top-0 z-40 hidden h-dvh w-61 shrink-0 flex-col px-3 pb-3 lg:flex">
      <div className="flex h-14 shrink-0 items-center gap-0.5 pl-2">
        <Link
          to="/"
          className="mr-auto -ml-1.5 rounded-md px-1.5 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"
        >
          {/* Its name begins where all the others do. */}
          <Logo className="gap-[calc(1.625rem-1.24em)] text-md" />
        </Link>
        <Link
          to={askPath({ topic: topicOf(path) })}
          aria-current={path === "/ask" ? "page" : undefined}
          aria-label="Ask a question"
          data-tip="Ask a question"
          data-keys="C"
          className="nav-item flex size-7.5 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring-soft pointer-coarse:size-11"
        >
          <SquarePen className="size-4" strokeWidth={1.75} />
        </Link>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-px">
        {PAGES.map((page) => (
          <Link
            key={page.to}
            to={page.to}
            aria-current={currentIf(page.to === list && isPart(path), page.to === path)}
            className={ITEM}
          >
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
        <Tool icon={Search} keys={["⌘", "K"]} onClick={() => overlay.set("menu")}>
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
  const { path, list } = usePlace()
  const nav = useRef<HTMLElement>(null)
  useEdges(nav)
  useSubject("catalogue")
  useSubjectLater("answers")
  const { byTopic } = countTopics(store)
  const topicId = topicOf(list)
  const here = topicId === null ? [] : trail(store.topics, topicId).map(({ id }) => id)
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
      const current = nav.current?.querySelector("[aria-current]")
      current?.scrollIntoView({ block: "nearest", behavior: isCalm() ? "instant" : "smooth" })
    }
    const timer = setTimeout(show, lasts("swift"))
    return () => clearTimeout(timer)
  }, [list])

  const part = (id: string) => {
    const { questions = 0, answered = 0 } = byTopic.get(id) ?? {}
    return questions > 0 ? answered / questions : 0
  }
  const item = ({ id, name }: Topic, className?: string) => (
    <Link
      to={`/t/${id}`}
      aria-current={currentIf(here.at(-1) === id && isPart(path), path === list)}
      className={cn(ITEM, className)}
    >
      <Ring part={part(id)} className="mx-px size-3.5 shrink-0" />
      <span className="truncate">{name}</span>
    </Link>
  )
  return (
    <nav
      ref={nav}
      aria-label="Topics"
      className="fading no-scrollbar -mx-3 mt-6 min-h-0 flex-1 scroll-py-8 overflow-y-auto px-3"
    >
      <ul className="flex flex-col gap-px">
        {childrenOf(store.topics, null).map((area) => {
          const isOpen = opened.has(area.id)
          return (
            <li key={area.id}>
              <div className="group relative">
                {/* As far as the arrow, which is only there while the mouse is. */}
                {item(area, "pr-5.5")}
                <button
                  type="button"
                  aria-label={`Topics in ${area.name}`}
                  aria-expanded={isOpen}
                  onClick={() => toggle(area.id)}
                  // A finger finds it without having to look for it, and does not have to be exact.
                  className="nav-item absolute top-1.25 right-1 flex size-5 items-center justify-center rounded-sm opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring-soft aria-expanded:opacity-100 pointer-coarse:top-3 pointer-coarse:opacity-100 pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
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

/** Says whether there is more above or below of what can be scrolled. The style sheet lets it fade out there. */
function useEdges(box: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = box.current!
    const look = () => {
      const { scrollTop, scrollHeight, clientHeight } = element
      element.toggleAttribute("data-before", scrollTop > 4)
      element.toggleAttribute("data-more", scrollHeight - scrollTop - clientHeight > 4)
    }
    const observer = new ResizeObserver(look)
    for (const each of [element, ...element.children]) observer.observe(each)
    element.addEventListener("scroll", look, { passive: true })
    return () => {
      observer.disconnect()
      element.removeEventListener("scroll", look)
    }
  }, [box])
}

/** A fraction of a row is a fraction of its height, so nobody has to measure it. What is there already can be read. */
const UNFOLDED: Look = { gridTemplateRows: (out) => `${1 - out}fr`, opacity: (out) => 1 - out ** 6 }

/** Part of a tree. What is below it makes room as it opens. */
function Branch({ open, children }: { open: boolean; children: ReactNode }) {
  const branch = useRef<HTMLDivElement>(null)
  if (!usePresence(open, branch, UNFOLDED, { going: "swift" })) return null
  return (
    // It is this one that cuts off the topics, and not the list in it: on its way, a list gets only a part of that part.
    <div ref={branch} inert={!open} className="grid grid-rows-[1fr] overflow-hidden">
      <ul className="flex min-h-0 flex-col gap-px pt-px">{children}</ul>
    </div>
  )
}

function Answered() {
  useSubjectLater("answers")
  useSubject("catalogue")
  const count = store.answered
  const place = useRef<HTMLSpanElement>(null)
  const had = useRef(count > 0)
  // The first one makes the word before it give way.
  // biome-ignore lint/correctness/useExhaustiveDependencies: as soon as there is one
  useLayoutEffect(() => {
    const tally = place.current?.firstElementChild
    if (tally && !had.current) makeRoomFor(tally)
    had.current = count > 0
  }, [count])
  return (
    <span ref={place} className="contents">
      {count > 0 && <Tally text={` · ${formatCount(count)}`} className="font-normal" />}
    </span>
  )
}

/** Something new comes up at the end of a line that may be in the middle of its place. The line goes to where it is now. */
function makeRoomFor(end: Element): void {
  const line = end.parentElement!.parentElement!
  const left = () => (line.firstChild instanceof Text ? leftOf(line.firstChild) : 0)
  const now = left()
  end.toggleAttribute("hidden", true)
  const by = left() - now
  end.toggleAttribute("hidden", false)
  if (Math.abs(by) > 0.5) play(line, { transform: (way) => `translateX(${by * way}px)` }, "swift")
  play(end, { opacity: (way) => 1 - way }, "glide")
}
function leftOf(text: Text): number {
  const range = document.createRange()
  range.selectNode(text)
  return range.getBoundingClientRect().left
}
