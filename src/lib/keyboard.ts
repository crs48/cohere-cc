import { useSyncExternalStore } from "react"

/** A keyboard on the screen is at least this high, in pixels. Nothing else that comes up there is. */
const HIGH = 140

function isCovered(): boolean {
  if (!visualViewport) return false
  const { height, scale } = visualViewport
  return document.documentElement.clientHeight - height * scale > HIGH
}

/** Whether the keyboard of a phone lies over the lower part of the page. */
export function useIsCovered(): boolean {
  return useSyncExternalStore((callback) => {
    visualViewport?.addEventListener("resize", callback)
    return () => visualViewport?.removeEventListener("resize", callback)
  }, isCovered)
}
