import type { ComponentProps } from "react"
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select"
import { childrenOf } from "@/lib/arrange"
import { store } from "@/sync/client"

/** Every topic that can have questions, under the area it belongs to. */
export function TopicSelect(props: ComponentProps<typeof NativeSelect>) {
  return (
    <NativeSelect {...props} className="w-full [&_select]:h-11 [&_select]:text-base">
      <NativeSelectOption value="" disabled>
        Pick a topic
      </NativeSelectOption>
      {childrenOf(store.topics, null).map((area) => (
        <NativeSelectOptGroup key={area.id} label={area.name}>
          {childrenOf(store.topics, area.id).map((topic) => (
            <NativeSelectOption key={topic.id} value={topic.id}>
              {topic.name}
            </NativeSelectOption>
          ))}
        </NativeSelectOptGroup>
      ))}
    </NativeSelect>
  )
}

/** Questions belong to the topics at the bottom of the tree. */
export function leafTopic(id: string): string {
  return store.topics.has(id) && childrenOf(store.topics, id).length === 0 ? id : ""
}
