import { useEffect, useLayoutEffect, useRef } from "react"
import { Header, Sidebar, Status, TabBar } from "@/components/chrome"
import { buttonVariants } from "@/components/ui/button"
import { stop as stopGlide } from "@/lib/glide"
import { Link, savedScroll, usePlace } from "@/lib/router"
import { Ask } from "@/pages/ask"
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
    const list = arrived.current === path ? document.querySelector("[data-list]") : null
    const start = list ? Math.min(scrollY, scrollY + list.getBoundingClientRect().top) : 0
    stopGlide()
    scrollTo(0, savedScroll(key) ?? start)
  }, [key, path])
  // Tell people who listen to the page that it is a different one now.
  useEffect(() => {
    if (arrived.current === path) return
    arrived.current = path
    if (!main.current?.contains(document.activeElement)) main.current?.focus({ preventScroll: true })
  }, [path])

  return (
    <>
      <div className="mx-auto flex max-w-2xl lg:max-w-[90rem]">
        <Sidebar />
        <main
          ref={main}
          tabIndex={-1}
          className="relative min-h-dvh min-w-0 flex-1 pb-[calc(3.25rem+env(safe-area-inset-bottom))] outline-none lg:my-2 lg:mr-2 lg:min-h-[calc(100dvh-1rem)] lg:bg-background lg:pb-0"
        >
          <Page path={path} />
        </main>
      </div>
      <div className="frame" aria-hidden />
      <TabBar />
      <Status />
    </>
  )
}

function Page({ path }: { path: string }) {
  const [, first, id, more] = path.split("/")
  if (path === "/") return <Questions key="/" topicId={null} />
  if (path === "/topics") return <Topics />
  if (path === "/you") return <You />
  if (path === "/ask") return <Ask />
  if (path === "/review") return <Review />
  if (first === "t" && id && !more) return <Questions key={path} topicId={id} />
  if (first === "q" && id && !more) return <QuestionPage key={path} id={id} />
  return (
    <>
      <Header />
      <div className="px-6 py-16 text-center">
        <h1 className="mb-5 text-lg font-semibold">There’s nothing at this address</h1>
        <Link to="/" className={buttonVariants({ size: "lg" })}>
          See all questions
        </Link>
      </div>
    </>
  )
}
