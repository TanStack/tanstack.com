// Runs before each test file, and before anything reads DATABASE_URL.
const databaseUrl = process.env.DATABASE_URL
if (databaseUrl && !process.env.CHAT_WORKER_DATABASE) {
  const url = new URL(databaseUrl)
  url.pathname += `_worker_${process.env.VITEST_POOL_ID}`
  process.env.DATABASE_URL = url.href
  process.env.CHAT_WORKER_DATABASE = 'true'
}
