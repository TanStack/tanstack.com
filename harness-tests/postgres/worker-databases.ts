import postgres from 'postgres'

const workers = 4

function workerUrl(databaseUrl: string, worker: number | string) {
  const url = new URL(databaseUrl)
  url.pathname += `_worker_${worker}`
  return url
}

/** Copies the migrated database once per Vitest worker, so files can run in parallel. */
export default async function setup() {
  const databaseUrl = process.env.DATABASE_URL
  // Without a database, the tests themselves explain what they need.
  if (!databaseUrl) return
  const url = new URL(databaseUrl)
  if (
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !url.pathname.startsWith('/tanchat_test')
  )
    throw new Error(
      'Chat runtime tests require a migrated local tanchat_test database.',
    )
  const template = url.pathname.slice(1)
  url.pathname = '/postgres'
  const sql = postgres(url.href, { max: 1, onnotice: () => {} })
  const names = Array.from({ length: workers }, (_, index) =>
    workerUrl(databaseUrl, index + 1).pathname.slice(1),
  )
  for (const name of names) {
    await sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`
    await sql`CREATE DATABASE ${sql(name)} TEMPLATE ${sql(template)}`
  }
  return async () => {
    for (const name of names)
      await sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`
    await sql.end()
  }
}
