import { WifiOff, X } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef } from "react"
import { explain } from "@/lib/asking"
import { play } from "@/lib/motion"
import { notice, spoken } from "@/lib/notice"
import { plural } from "@/lib/numbers"
import { type Look, usePresence } from "@/lib/presence"
import { usePlace } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { asking } from "@/lib/signin"
import { cn } from "@/lib/utils"
import { engine, reword, store, useConnection, useSubject } from "@/sync/client"

const BUTTON =
  "nav-item flex h-8 shrink-0 items-center rounded-lg px-2.5 font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring-soft"

/** For those who listen to the page: what came of their answer. */
export function Spoken() {
  return (
    <p aria-live="polite" className="sr-only">
      {useSignal(spoken)}
    </p>
  )
}

/** The bottom of the screen says one thing at a time: out of reach of nobody, and in the way of nothing. */
export function Messages() {
  const message = useSignal(notice)
  const { online, signedOut } = useConnection()
  const { path } = usePlace()
  useSubject("answers")
  useSubject("catalogue")
  // While you are writing one question, nothing gets in the way with another.
  const rejected = message || path === "/ask" ? undefined : store.rejected
  return (
    <div role="status" className="messages">
      <Message shown={message !== null} about={message?.text}>
        <p className={cn("min-w-0 py-1.5", message?.action ? "pr-1" : "pr-2")}>{message?.text}</p>
        {message?.action && (
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              message.action!.run()
              notice.set(null)
            }}
          >
            {message.action.label}
          </button>
        )}
      </Message>
      <Message shown={rejected !== undefined} about={rejected?.question.id}>
        {rejected && (
          <>
            <p className="min-w-0 py-1.5 pr-1">
              <span className="block truncate text-muted-foreground">{rejected.question.body}</span>
              <span>{explain(rejected.problem)}</span>
            </p>
            <button type="button" className={BUTTON} onClick={() => reword(rejected)}>
              Edit
            </button>
            <button
              type="button"
              aria-label="Dismiss"
              className={cn(BUTTON, "-ml-1 w-8 justify-center px-0 text-muted-foreground")}
              onClick={() => engine.dismiss(rejected.question.id)}
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </>
        )}
      </Message>
      <Message shown={!message && !rejected && signedOut}>
        <p className="min-w-0 py-1.5 pr-1">
          {store.pending > 0
            ? `You’re signed out. Sign in again to send ${plural(store.pending, "answer")}.`
            : "You’re signed out."}
        </p>
        <button type="button" className={BUTTON} onClick={() => asking.set({})}>
          Sign in
        </button>
      </Message>
      <Message
        shown={!message && !rejected && !signedOut && !online}
        className="gap-2 rounded-full pr-3.5 text-xs text-muted-foreground"
      >
        <WifiOff className="size-3.5" />
        <span className="py-0.5">{store.pending > 0 ? "Offline. Your answers will be sent later." : "Offline"}</span>
      </Message>
    </div>
  )
}

const LOOK: Look = {
  opacity: (out) => 1 - out,
  transform: (out) => `translateY(${out * 12}px) scale(${1 - out * 0.03})`,
}

/** Says something for a while. On its way out it still says the same. */
function Message({
  shown,
  about,
  className,
  children,
}: {
  shown: boolean
  /** What it is about. When that changes, somebody should notice. */
  about?: string
  className?: string
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const present = usePresence(shown, box, LOOK, { coming: "glide", going: "swift" })
  const last = useRef({ about, children })
  const changed = shown && last.current.about !== about
  if (shown) last.current = { about, children }
  useLayoutEffect(() => {
    if (changed && box.current) play(box.current, { transform: (left) => `translateY(${left * 8}px)` }, "swift")
  }, [changed])
  if (!present) return null
  return (
    <div ref={box} inert={!shown} className={cn("message floating", className)}>
      {last.current.children}
    </div>
  )
}
