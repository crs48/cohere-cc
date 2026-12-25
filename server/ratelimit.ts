/**
 * A token bucket for each caller: `burst` at once, then `perSecond` after that.
 * Kept in memory, so each server counts for itself. That is enough to blunt abuse.
 */
export function rateLimit({ burst, perSecond }: { burst: number; perSecond: number }, now: () => number = Date.now) {
  const buckets = new Map<string, { tokens: number; at: number }>()
  const level = (bucket: { tokens: number; at: number }) =>
    Math.min(burst, bucket.tokens + ((now() - bucket.at) / 1000) * perSecond)

  return {
    /** True if the caller may go ahead. */
    take(caller: string, cost = 1): boolean {
      if (buckets.size > 10_000) {
        for (const [key, bucket] of buckets) if (level(bucket) >= burst) buckets.delete(key)
      }
      const tokens = level(buckets.get(caller) ?? { tokens: burst, at: now() })
      const allowed = tokens >= cost
      buckets.set(caller, { tokens: allowed ? tokens - cost : tokens, at: now() })
      return allowed
    },
    /** Count something that is done already. Whatever does not fit comes off what the caller gets next. */
    charge(caller: string, cost: number): void {
      const tokens = level(buckets.get(caller) ?? { tokens: burst, at: now() })
      buckets.set(caller, { tokens: tokens - cost, at: now() })
    },
  }
}

/** One IPv6 customer gets a whole /64 of addresses, so count them as one caller. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip
  if (ip.toLowerCase().startsWith("::ffff:") && ip.includes(".")) return ip.slice(7)
  const groups = (ip.split("::")[0] ?? "").split(":").filter(Boolean)
  return [...groups, "0", "0", "0", "0"].slice(0, 4).join(":").toLowerCase()
}

/** Does the jobs of each caller one after the other, and none if there are `most` of them. Nobody else waits for that. */
export function oneByOne(most: number) {
  const queues = new Map<string, { last: Promise<unknown>; size: number }>()
  return async <T>(caller: string, job: () => Promise<T>): Promise<T | null> => {
    const queue = queues.get(caller) ?? { last: Promise.resolve(), size: 0 }
    if (queue.size === most) return null
    queues.set(caller, queue)
    queue.size++
    const work = queue.last.then(job)
    queue.last = work.catch(() => {})
    try {
      return await work
    } finally {
      if (--queue.size === 0) queues.delete(caller)
    }
  }
}

/** Lets at most `most` jobs run at a time. The others wait for their turn, and those that are urgent have it first. */
export function takeTurns(most: number) {
  let running = 0
  const urgent: (() => void)[] = []
  const others: (() => void)[] = []
  return async <T>(job: () => Promise<T>, isUrgent = false): Promise<T> => {
    if (running === most) await new Promise<void>((go) => (isUrgent ? urgent : others).push(go))
    else running++
    try {
      return await job()
    } finally {
      const next = urgent.shift() ?? others.shift()
      if (next) next()
      else running--
    }
  }
}
