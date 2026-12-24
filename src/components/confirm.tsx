import { AlertDialog } from "@base-ui/react/alert-dialog"
import { type ReactElement, type ReactNode, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { type Look, useComing } from "@/lib/presence"

const VEIL: Look = { opacity: (out) => 1 - out }
const CARD: Look = {
  opacity: (out) => 1 - out,
  transform: (out) => `translateY(${out * 8}px) scale(${1 - out * 0.03})`,
}

interface Props {
  title: string
  /** What would happen. */
  children: ReactNode
  cancel?: string
  action: string
  /** What it says while it is being done. */
  doing?: string
  isDestructive?: boolean
  /** The question stays until this is done, and says so if it fails. */
  onConfirm: () => void | Promise<void>
}

/** Asks once more, before something that can't be undone. */
export function Confirm({ trigger, ...props }: Props & { trigger: ReactElement }) {
  const [open, setOpen] = useState(false)
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger render={trigger} />
      <AlertDialog.Portal>
        <Card open={open} close={() => setOpen(false)} {...props} />
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function Card({
  open,
  close,
  title,
  children,
  cancel = "Cancel",
  action,
  doing = action,
  isDestructive = false,
  onConfirm,
}: Props & { open: boolean; close: () => void }) {
  const [state, setState] = useState<"asking" | "busy" | "failed">("asking")
  const [veil, card] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)]
  useComing(open, veil, VEIL)
  useComing(open, card, CARD)

  const confirm = async () => {
    const work = onConfirm()
    if (!work) return close()
    setState("busy")
    try {
      await work
    } catch {
      setState("failed")
    }
  }
  const size = "h-11 text-[0.9375rem] lg:h-8 lg:px-3 lg:text-[0.8125rem]"
  return (
    <>
      <AlertDialog.Backdrop ref={veil} className="veil" />
      <AlertDialog.Popup
        ref={card}
        className="floating fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-1.5rem)] w-[min(24rem,calc(100vw-1.5rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl p-5 outline-none"
      >
        <AlertDialog.Title className="font-semibold tracking-[-0.012em] lg:text-[0.9375rem]">{title}</AlertDialog.Title>
        <AlertDialog.Description className="mt-1.5 text-sm text-pretty wrap-anywhere text-muted-foreground lg:text-[0.8125rem]">
          {children}
        </AlertDialog.Description>
        {state === "failed" && (
          <p role="alert" className="mt-3 text-sm text-destructive lg:text-[0.8125rem]">
            That didn’t work. Check your connection and try again.
          </p>
        )}
        <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-2 lg:flex lg:justify-end">
          <AlertDialog.Close render={<Button variant="outline" size="lg" className={size} />}>
            {cancel}
          </AlertDialog.Close>
          <Button
            variant={isDestructive ? "destructive" : "default"}
            size="lg"
            className={size}
            disabled={state === "busy"}
            onClick={confirm}
          >
            {state === "busy" ? doing : action}
          </Button>
        </div>
      </AlertDialog.Popup>
    </>
  )
}
