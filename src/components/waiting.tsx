import { useView } from "@/sync/client"

/** Below a question of yours that has yet to be approved. */
export function Waiting({ id }: { id: string }) {
  const { choice } = useView(id)
  return (
    <p
      data-rise
      className="mt-5 rounded-xl bg-muted px-4 py-3 text-sm text-pretty text-muted-foreground lg:text-[0.8125rem]"
    >
      Only you can see this question for now. We read every question before others get to see it, and we’ll tell you
      here what became of yours.{choice === null && " You can answer it already."}
    </p>
  )
}
