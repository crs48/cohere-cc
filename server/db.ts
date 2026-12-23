import postgres from "postgres"

export type Sql = postgres.Sql
export type Transaction = postgres.TransactionSql

export function connect(url: string, options: { max?: number } = {}): Sql {
  return postgres(url, {
    max: options.max ?? 10,
    connect_timeout: 10,
    // If the database is down, say so quickly. Browsers keep answers and try again later.
    queue_timeout: 10,
    // Nothing here should take long. A stuck write would also hold back everyone's sync cursor.
    connection: { application_name: "cohere", statement_timeout: 10_000, idle_in_transaction_session_timeout: 10_000 },
    onnotice: false,
  })
}
