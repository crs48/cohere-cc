import type { Account } from "./bluesky.ts"
import type { Sql, Transaction } from "./db.ts"

/** Puts what Bluesky says about somebody now in place of what it said before. */
export async function saveAccount(sql: Sql | Transaction, account: Account): Promise<void> {
  await sql`
    update users set
      -- Without a valid handle the last one is better than none.
      handle = coalesce(${account.handle}, handle),
      name = ${account.name},
      avatar = ${account.avatar},
      private = ${account.private},
      gone_at = case when ${account.hidden}::boolean then coalesce(gone_at, now()) end,
      profile_at = now()
    where did = ${account.did}`
}
