import postgres from "postgres"

export type Sql = postgres.Sql
export type Transaction = postgres.TransactionSql

interface ConnectOptions {
  max?: number
  /** For work that may take longer than any request should. */
  patient?: boolean
}

export function connect(url: string, options: ConnectOptions = {}): Sql {
  return postgres(url, {
    max: options.max ?? 10,
    connect_timeout: 10,
    // If the database is down, say so quickly. Browsers keep answers and try again later.
    queue_timeout: 10,
    // A machine that dies says no goodbye, and its connections stay silent for many minutes.
    // Give up on them and open new ones. (A database that is alive enforces the limit below.)
    query_timeout: options.patient ? 0 : 12,
    // Nothing here should take long. A stuck write would also hold back everyone's sync cursor.
    connection: { application_name: "cohere", statement_timeout: 10_000, idle_in_transaction_session_timeout: 10_000 },
    onnotice: false,
  })
}
