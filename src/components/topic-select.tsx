import { ChevronDown } from "lucide-react"
import type { ComponentProps } from "react"
import { childrenOf } from "@/lib/arrange"
import { store } from "@/sync/client"

/** Every topic that can have questions, under the area it belongs to. */
export function TopicSelect(props: ComponentProps<"select">) {
  return (
    <span className="topic-select">
      <select {...props}>
        <option value="" disabled>
          Pick a topic
        </option>
        {childrenOf(store.topics, null).map((area) => (
          <optgroup key={area.id} label={area.name}>
            {childrenOf(store.topics, area.id).map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown aria-hidden />
    </span>
  )
}

/** Questions belong to the topics at the bottom of the tree. */
export function leafTopic(id: string): string {
  return store.topics.has(id) && childrenOf(store.topics, id).length === 0 ? id : ""
}
