import { Dialog } from "@base-ui/react/dialog"
import { SquarePen, X } from "lucide-react"
import { type FormEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Status } from "@/components/glyph"
import { Button } from "@/components/ui/button"
import { alongWith } from "@/lib/answering"
import { isWide, lastInput } from "@/lib/cursor"
import { placeOf } from "@/lib/parts"
import { type Look, useComing } from "@/lib/presence"
import { usePullDown } from "@/lib/pull-down"
import { placeAmong } from "@/lib/reveal"
import { cover, Link } from "@/lib/router"
import { useSignal } from "@/lib/signal"
import { type Asking, asking, lastHandle, type Obstacle, signIn } from "@/lib/signin"
import { cn } from "@/lib/utils"
import { useQuestion } from "@/sync/client"
import type { Choice } from "../../shared/protocol.ts"

const VEIL: Look = { opacity: (out) => 1 - out }
const CARD: Look = {
  opacity: (out) => 1 - out,
  transform: (out) => `translateY(${out * 8}px) scale(${1 - out * 0.03})`,
}
/** On a phone it comes up from below, to where the thumb is. */
const SHEET: Look = { transform: (out) => `translateY(${out * 100}%)` }

const close = () => asking.set(null)

/** Asks somebody to sign in who has just done something that takes an account. An answer waits until they are back. */
export function SignIn() {
  const asked = useSignal(asking)
  const shown = asked !== null
  useEffect(() => (shown ? cover(close) : undefined), [shown])
  return (
    <Dialog.Root open={shown} onOpenChange={(open) => !open && close()}>
      <Dialog.Portal>
        <Sheet asked={asked} />
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Sheet({ asked }: { asked: Asking | null }) {
  const [veil, sheet] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  const shown = asked !== null
  // On its way out it still says the same.
  const last = useRef(asked)
  if (shown) last.current = asked
  const { answer, question } = last.current ?? {}
  const wide = isWide()
  const from = usePullDown({ sheet, veil, shown: shown && !wide, close })
  const way = wide ? {} : ({ coming: "glide", going: "swift", from } as const)
  useComing(shown, veil, VEIL, way)
  useComing(shown, sheet, wide ? CARD : SHEET, way)
  const before = useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (shown) before.current = whereFrom(last.current)
    else if (before.current instanceof HTMLElement) before.current.focus({ preventScroll: true })
  }, [shown])
  return (
    <>
      <Dialog.Backdrop ref={veil} className="veil" />
      <Dialog.Popup
        ref={sheet}
        // By then the focus is where it was, unless that has gone, like the message that led here.
        finalFocus={() => !before.current?.isConnected}
        className="floating sheet"
      >
        <Dialog.Title className="pr-10 text-lg leading-6 font-semibold lg:text-base">
          {`Sign in to ${answer ? "answer" : question ? "ask" : "Cohere"}`}
        </Dialog.Title>
        <Dialog.Close
          render={<Button variant="ghost" size="icon-lg" aria-label="Close" />}
          className="absolute top-2.5 right-2.5 size-11 text-muted-foreground lg:top-3 lg:right-3 lg:size-8"
        >
          <X className="size-5 lg:size-4" strokeWidth={1.75} />
        </Dialog.Close>
        <Entrance asked={{ answer, question }} />
      </Dialog.Popup>
    </>
  )
}

/**
 * What has the focus, or should have it. Safari does not put it on a button that is pressed, but leaves it on the page
 * as a whole. The dialog would then give it back to the very first link there.
 */
function whereFrom(asked: Asking | null): Element | null {
  const { activeElement } = document
  if (!asked?.answer || lastInput() === "keys" || !activeElement?.matches("body, main")) return activeElement
  const { id, choice } = asked.answer
  return placeOf(id)?.querySelectorAll(".answer")[placeAmong(choice)] ?? activeElement
}

const SAID: Record<Choice, string> = { 1: "You agree", 0: "You pass", [-1]: "You disagree" }

const OBSTACLES: Record<Obstacle, string> = {
  handle: "Bluesky doesn’t know that handle. Is it spelled right?",
  unreachable: "Bluesky isn’t answering right now. Try again in a moment.",
  offline: "That didn’t work. Check your connection and try again.",
  limit: "That’s a lot of tries in a row. Wait a few minutes, then try again.",
}

function Entrance({ asked }: { asked: Asking }) {
  const known = useSignal(lastHandle)
  const [typing, setTyping] = useState(false)
  const [busy, setBusy] = useState<"main" | "other" | "create" | null>(null)
  const [problem, setProblem] = useState<Obstacle | null>(null)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  // Safari itself only brings the cursor into view. With very large letters, half of the field would be cut off.
  useLayoutEffect(() => {
    if (typing) input.current!.scrollIntoView({ block: "nearest" })
  }, [typing])

  const leave = async (which: NonNullable<typeof busy>, how: { handle?: string; create?: true } = {}) => {
    if (busy) return
    setBusy(which)
    setProblem(null)
    const problem = await signIn({ ...how, ...asked })
    setBusy(null)
    setProblem(problem)
    // That is where they have to go now anyway.
    if (problem === "handle") input.current?.select()
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const handle = input.current!.value.trim()
    if (handle) void leave("main", { handle })
    else input.current!.focus()
  }

  return (
    <>
      <p className="mt-1.5 text-sm text-pretty text-muted-foreground lg:text-2sm">
        {asked.question
          ? "Everybody can see who asks a question. Yours goes out as soon as you’re back."
          : "You’ll see how you compare with everyone, with the people you follow on Bluesky, and with your followers."}
      </p>
      <Held {...asked} />
      {typing ? (
        <form onSubmit={submit} noValidate className="mt-4">
          <label htmlFor={id} className="mb-1.5 block text-sm font-medium lg:text-2sm">
            Your Bluesky handle
          </label>
          <input
            ref={input}
            id={id}
            name="handle"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="you.bsky.social"
            // biome-ignore lint/a11y/noAutofocus: they have just asked for it
            autoFocus
            aria-invalid={problem === "handle" || undefined}
            aria-describedby={`${id}-problem`}
            className="h-12 w-full scroll-mt-10 scroll-mb-4 rounded-xl bg-raised px-3.5 text-base shadow-(--raised-edge) outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring-soft aria-invalid:ring-1 aria-invalid:ring-destructive lg:h-9 lg:rounded-lg lg:px-3 lg:text-sm"
          />
          <Trouble id={`${id}-problem`} problem={problem} />
          <Main type="submit" busy={busy === "main"}>
            Continue
          </Main>
          <Others>
            <Other onClick={() => setTyping(false)}>Back</Other>
          </Others>
        </form>
      ) : (
        <>
          <Main busy={busy === "main"} onClick={() => leave("main", known ? { handle: known } : {})}>
            {known ? `Continue as @${known}` : "Continue with Bluesky"}
          </Main>
          <Trouble id={`${id}-problem`} problem={problem} />
          <Others>
            {known ? (
              <Other busy={busy === "other"} onClick={() => leave("other")}>
                Use another account
              </Other>
            ) : (
              <Other busy={busy === "create"} onClick={() => leave("create", { create: true })}>
                Create an account
              </Other>
            )}
            <Other onClick={() => setTyping(true)}>Type your handle</Other>
          </Others>
        </>
      )}
      {/* Whoever changes what this says has to change AGREED as well. */}
      <p className="mt-4 text-xs leading-4.5 text-pretty text-muted-foreground">
        Your answers and questions are public, with your name on them. If you pass, it is only counted. By signing in
        you agree to that, and that you are 18 or older.{" "}
        <Link to="/privacy" onClick={close} className="font-medium text-foreground underline underline-offset-2">
          Privacy
        </Link>
      </p>
    </>
  )
}

/** What they have tapped or written. It is not lost, and that is worth saying. */
function Held({ answer, question }: Asking) {
  const answered = useQuestion(answer?.id ?? "")
  const { body } = question ?? answered ?? {}
  if (!body) return null
  return (
    <div className="mt-4 flex gap-2.5 rounded-xl bg-lens px-3.5 py-3 [--icon:1.125rem] lg:[--icon:1rem]">
      {answer ? (
        <Status choice={answer.choice} />
      ) : (
        <SquarePen
          className="mt-0.5 size-4.5 shrink-0 text-muted-foreground lg:size-4"
          strokeWidth={1.75}
          aria-hidden
        />
      )}
      <p className="min-w-0 text-md leading-5.5 font-medium text-pretty wrap-anywhere lg:text-sm lg:leading-5">
        <span>{body}</span>
        <span className="mt-0.5 block text-2sm font-normal text-muted-foreground lg:text-xs lg:leading-5">
          {answer ? `${SAID[answer.choice]}${alongWith(answer.marks)}` : "Your question"}
        </span>
      </p>
    </div>
  )
}

function Main({ busy, children, ...props }: { busy: boolean; children: string } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      size="lg"
      disabled={busy}
      className="mt-4 h-12 w-full min-w-0 rounded-xl px-4 text-base lg:h-9 lg:rounded-lg lg:text-2sm"
      {...props}
    >
      <span className="truncate">{busy ? "One moment…" : children}</span>
    </Button>
  )
}

const Others = ({ children }: { children: ReactNode }) => (
  <div className="mt-1 flex flex-wrap justify-center gap-x-1 lg:mt-1.5">{children}</div>
)

function Other({ busy = false, children, onClick }: { busy?: boolean; children: string; onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      disabled={busy}
      onClick={onClick}
      className="h-11 px-3 text-sm text-muted-foreground lg:h-8 lg:px-2.5 lg:text-2sm"
    >
      {busy ? "One moment…" : children}
    </Button>
  )
}

function Trouble({ id, problem }: { id: string; problem: Obstacle | null }) {
  return (
    <p id={id} role="alert" className={cn("text-2sm text-pretty text-destructive", problem && "mt-2")}>
      {problem && OBSTACLES[problem]}
    </p>
  )
}
