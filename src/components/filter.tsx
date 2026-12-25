import { ChevronDown } from "lucide-react"

/**
 * On a phone, some choices are a menu. It has an edge, as the topics have, because it picks from what there is as
 * they do, while the words before it only put that in order.
 */
export function Filter<T extends string>({
  label,
  value,
  names,
  isChanged,
  onChange,
}: {
  label: string
  value: T
  /** What there is to choose from, and what it is called. */
  names: Record<T, string>
  /** Whether somebody has chosen something else than what it begins with. */
  isChanged: boolean
  onChange: (value: T) => void
}) {
  return (
    <label className="filter" data-active={isChanged || undefined}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {(Object.keys(names) as T[]).map((each) => (
          <option key={each} value={each}>
            {names[each]}
          </option>
        ))}
      </select>
      <span aria-hidden>{names[value]}</span>
      <ChevronDown strokeWidth={2} aria-hidden />
    </label>
  )
}
