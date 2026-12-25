import { type ComponentType, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Sidebar, TabBar } from "@/components/chrome"
import { Messages, Spoken } from "@/components/messages"
import { Nowhere } from "@/components/nowhere"
import { SignIn } from "@/components/sign-in"
import { Sit } from "@/components/sit"
import { Tips } from "@/components/tips"
import { focusOn, goOn, onHand } from "@/lib/answering"
import { isWide } from "@/lib/cursor"
import { listStart, stop as stopGlide } from "@/lib/glide"
import { notify } from "@/lib/notice"
import { overlay } from "@/lib/overlay"
import { arrive, lastDepth } from "@/lib/passage"
import { savedScroll, usePlace } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { Ask } from "@/pages/ask"
import { People } from "@/pages/people"
import { Privacy } from "@/pages/privacy"
import { Profile } from "@/pages/profile"
import { QuestionPage } from "@/pages/question"
import { Questions } from "@/pages/questions"
import { Review } from "@/pages/review"
import { Topics } from "@/pages/topics"
import { You } from "@/pages/you"

export function App() {
  const { key, path } = usePlace()
  const main = useRef<HTMLElement>(null)
  const arrived = useRef(path)

  // Every new place starts at the top, or where you left it. For another look at the same list
  // it is enough to go back to where the list begins, so that the toolbar stays under your finger.
  useLayoutEffect(() => {
    stopGlide()
    scrollTo(0, savedScroll(key) ?? (arrived.current === path ? listStart(lastDepth()) : 0))
    goOn()
    arrive()
  }, [key, path])
  // Tell people who listen to the page that it is a different one now.
  useEffect(() => {
    if (arrived.current === path) return
    arrived.current = path
    if (!main.current?.contains(document.activeElement)) main.current?.focus({ preventScroll: true })
  }, [path])

  return (
    <>
      <button
        type="button"
        className="skip floating"
        onClick={() => {
          const here = onHand()
          if (here) focusOn(here)
          else main.current?.focus({ preventScroll: true })
        }}
      >
        Skip to content
      </button>
      <div className="flex">
        <Sidebar />
        <main
          ref={main}
          tabIndex={-1}
          className="relative min-h-dvh min-w-0 flex-1 pb-[calc(3.25rem+env(safe-area-inset-bottom))] outline-none low:pb-[calc(2.25rem+env(safe-area-inset-bottom))] lg:my-2 lg:mr-2 lg:min-h-[calc(100dvh-1rem)] lg:bg-background lg:pb-0"
        >
          <Page path={path} />
        </main>
      </div>
      <div className="frame" aria-hidden />
      <TabBar />
      <Messages />
      <Spoken />
      <Tips />
      <Overlays />
      <Sit />
      <SignIn />
    </>
  )
}

/** The command menu and the list of shortcuts. The page does not wait for them, and few phones ever need them. */
function Overlays() {
  const wanted = useSignal(overlay) !== null
  const [Loaded, setLoaded] = useState<ComponentType | null>(null)
  useEffect(() => {
    if (Loaded || !(wanted || isWide())) return
    const load = async () => {
      try {
        const { Overlays } = await import("@/components/overlays")
        setLoaded(() => Overlays)
      } catch {
        // Somebody who has never been here with a connection before does not have it yet.
        if (!wanted) return
        overlay.set(null)
        notify("Can’t open that right now. Check your connection.")
      }
    }
    if (wanted) {
      void load()
      return
    }
    const timer = setTimeout(load, 800)
    return () => clearTimeout(timer)
  }, [wanted, Loaded])
  return Loaded && <Loaded />
}

/** Whoever types an address can get it wrong. */
function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

function Page({ path }: { path: string }) {
  const [, first, id, more] = path.split("/")
  if (path === "/") return <Questions key="/" topicId={null} />
  if (path === "/topics") return <Topics />
  if (path === "/you") return <You />
  if (path === "/ask") return <Ask />
  if (path === "/people") return <People />
  if (path === "/privacy") return <Privacy />
  if (path === "/review") return <Review />
  if (first === "t" && id && !more) return <Questions key={path} topicId={id} />
  if (first === "q" && id && !more) return <QuestionPage key={path} id={id} />
  if (first === "u" && id && !more) return <Profile key={path} did={decode(id)} />
  return <Nowhere title="There’s nothing at this address" />
}
