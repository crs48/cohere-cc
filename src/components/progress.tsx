/** How far you have got with a topic: a ring that closes, and a tick once there is nothing left. */
export function Ring({ part, className }: { part: number; className?: string }) {
  const done = part >= 1
  return (
    <svg viewBox="0 0 14 14" fill="none" className={className} data-done={done || undefined} aria-hidden>
      <circle cx="7" cy="7" r="5.25" className="progress-track" />
      <circle
        cx="7"
        cy="7"
        r="5.25"
        pathLength={1}
        strokeDasharray="1 2"
        strokeDashoffset={1 - part}
        transform="rotate(-90 7 7)"
        className="progress-part"
        opacity={part > 0 ? 1 : 0}
      />
      <path d="M4.6 7.2 6.3 8.9 9.5 5.3" pathLength={1} className="progress-tick" />
    </svg>
  )
}
