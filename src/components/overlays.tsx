import { CommandMenu } from "@/components/command-menu"
import { Shortcuts } from "@/components/shortcuts"
import { Tips } from "@/components/tips"

export function Overlays() {
  return (
    <>
      <CommandMenu />
      <Shortcuts />
      <Tips />
    </>
  )
}
