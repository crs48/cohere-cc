import { type ReactNode, useEffect, useState } from "react"
import { Confirm } from "@/components/confirm"
import { Button } from "@/components/ui/button"
import { notify } from "@/lib/notice"
import { plural } from "@/lib/numbers"
import { asking } from "@/lib/signin"
import { adopt, before, discard, useMe } from "@/sync/client"

const SIZE = "h-11 lg:h-8 lg:text-[0.8125rem]"

/**
 * What this browser has answered when nobody needed an account. It has no name on it, and only whoever sits
 * in front of it can say whose it is, and what is to become of it.
 */
export function FromBefore() {
  const me = useMe()
  const [count, setCount] = useState(0)
  const [state, setState] = useState<"asking" | "busy" | "failed">("asking")
  const look = async () => setCount((await before())?.answers.filter(([, choice]) => choice !== null).length ?? 0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: once is enough
  useEffect(() => void look(), [])
  if (count === 0) return null

  const add = async () => {
    setState("busy")
    try {
      await adopt()
      notify(`Added ${plural(count, "answer")} to your account`)
      setCount(0)
    } catch {
      setState("failed")
    }
  }
  return (
    <section data-rise className="mx-5 mt-4 mb-2 rounded-xl p-4 shadow-(--raised-edge) lg:mt-0 lg:mb-7">
      <h2 className="text-[0.9375rem] font-medium lg:text-[0.8125rem]">
        {`${plural(count, "answer")} from before you had an account`}
      </h2>
      <Words>
        {me
          ? "This browser answered them when nobody had to sign in. They count, but there is no name on them. If they’re yours, you can add them to your account. Then they’re public, like all your answers."
          : "This browser answered them when nobody had to sign in. They count, but there is no name on them. Sign in to add them to your account."}
      </Words>
      {state === "failed" && (
        <p role="alert" className="mt-2 text-sm text-destructive lg:text-[0.8125rem]">
          That didn’t work. Check your connection and try again.
        </p>
      )}
      <div className="mt-3.5 flex flex-wrap gap-2">
        {me ? (
          <Button size="lg" className={SIZE} disabled={state === "busy"} onClick={add}>
            {state === "busy" ? "Adding…" : "Add them to my account"}
          </Button>
        ) : (
          <Button size="lg" className={SIZE} onClick={() => asking.set({})}>
            Sign in
          </Button>
        )}
        <Confirm
          trigger={
            <Button variant="outline" size="lg" className={SIZE} disabled={state === "busy"}>
              Delete them
            </Button>
          }
          title={`Delete ${plural(count, "answer")}?`}
          cancel="Keep them"
          action="Delete"
          doing="Deleting…"
          isDestructive
          onConfirm={async () => {
            await discard()
            setCount(0)
          }}
        >
          They disappear from this browser and from everybody’s totals. This can’t be undone.
        </Confirm>
      </div>
    </section>
  )
}

const Words = ({ children }: { children: ReactNode }) => (
  <p className="mt-0.5 text-sm text-pretty text-muted-foreground lg:text-[0.8125rem]">{children}</p>
)
