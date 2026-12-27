import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { Pool } from 'pg'
import { searchIntentNpmPackagesPage } from '../src/utils/intent-sync.server'

const databaseUrl = process.env.INTENT_TEST_DATABASE_URL

const page = [
  npmResult('unchanged', '1.0.0', '2026-05-25T23:59:59.999Z'),
  npmResult('failed-version', '1.0.0', '2026-05-20T00:00:00.000Z'),
  npmResult('new-latest', '2.0.0', '2026-05-25T10:00:00.000Z'),
  // Has version 1.0.0 of another package, so only a pair match rejects it
  npmResult('mismatched-pair', '1.0.0', '2026-05-25T10:00:00.000Z'),
  npmResult('unverified', '1.0.0', '2026-05-25T10:00:00.000Z'),
  npmResult('not-in-database', '1.0.0', '2026-05-25T10:00:00.000Z'),
  npmResult('canary-today', '1.0.0', '2026-05-26T09:00:00.000Z'),
  npmResult('exactly-midnight', '1.0.0', '2026-05-26T00:00:00.000Z'),
  npmResult('updated-missing', '1.0.0'),
  npmResult('updated-invalid', '1.0.0', 'not a date'),
]
const candidateNames = [
  'unchanged',
  'failed-version',
  'new-latest',
  'mismatched-pair',
  'unverified',
  'not-in-database',
]

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 4, 26, 12) })
  process.env.DATABASE_URL =
    databaseUrl ?? 'postgres://unused:unused@127.0.0.1:1/unused'
})

afterEach(() => {
  mock.timers.reset()
  mock.restoreAll()
})

test('only packages last indexed before today (UTC) are checked, as pairs', async () => {
  mockNpmSearch(page)
  const query = mock.method(Pool.prototype, 'query', async () => ({
    rows: [['unchanged']],
  }))

  const result = await searchIntentNpmPackagesPage({ from: 0, size: 250 })

  assert.equal(query.mock.callCount(), 1)
  const args: Array<unknown> = query.mock.calls[0]?.arguments ?? []
  assert.deepEqual(args[1], [
    true,
    ...page
      .filter((item) => candidateNames.includes(item.package.name))
      .flatMap((item) => [item.package.name, item.package.version]),
  ])
  assert.deepEqual(result, {
    packageNames: page.map((item) => item.package.name),
    unchangedPackageNames: ['unchanged'],
    total: page.length,
  })
})

test('a page without candidates runs no query', async () => {
  mockNpmSearch(
    page.filter((item) => !candidateNames.includes(item.package.name)),
  )
  const query = mock.method(Pool.prototype, 'query', async () => ({ rows: [] }))

  const result = await searchIntentNpmPackagesPage({ from: 0, size: 250 })

  assert.equal(query.mock.callCount(), 0)
  assert.equal(result.packageNames.length, 4)
  assert.deepEqual(result.unchangedPackageNames, [])
})

test('a database error is logged and skips nothing', async () => {
  mockNpmSearch(page)
  mock.method(Pool.prototype, 'query', async () => {
    throw new Error('database down')
  })
  const log = mock.method(console, 'error', () => {})

  const result = await searchIntentNpmPackagesPage({ from: 0, size: 250 })

  assert.equal(log.mock.callCount(), 1)
  assert.equal(result.packageNames.length, page.length)
  assert.deepEqual(result.unchangedPackageNames, [])
})

test(
  'the update touches and returns only verified packages with a known version',
  {
    skip: databaseUrl
      ? false
      : 'Set INTENT_TEST_DATABASE_URL to a disposable local database',
  },
  async () => {
    assert.ok(databaseUrl)
    const url = new URL(databaseUrl)
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname))
    assert.equal(url.pathname, '/intent_discovery_tests')
    const pool = new Pool({ connectionString: databaseUrl })
    const { db } = await import('../src/db/client')

    try {
      await pool.query(`
        CREATE TABLE intent_packages (
          name varchar(255) PRIMARY KEY,
          verified boolean NOT NULL DEFAULT false,
          last_synced_at timestamptz NOT NULL DEFAULT '2020-01-01'
        );
        CREATE TABLE intent_package_versions (
          package_name varchar(255) NOT NULL REFERENCES intent_packages(name),
          version varchar(100) NOT NULL,
          sync_status varchar(20) NOT NULL DEFAULT 'synced',
          UNIQUE (package_name, version)
        );
        INSERT INTO intent_packages (name, verified) VALUES
          ('unchanged', true), ('failed-version', true), ('new-latest', true),
          ('mismatched-pair', true), ('unverified', false),
          ('canary-today', true), ('exactly-midnight', true),
          ('updated-missing', true), ('updated-invalid', true);
        INSERT INTO intent_package_versions (package_name, version) VALUES
          ('unchanged', '1.0.0'), ('failed-version', '1.0.0'),
          ('new-latest', '1.0.0'), ('mismatched-pair', '2.0.0'),
          ('unverified', '1.0.0'), ('canary-today', '1.0.0'),
          ('exactly-midnight', '1.0.0'), ('updated-missing', '1.0.0'),
          ('updated-invalid', '1.0.0');
        UPDATE intent_package_versions SET sync_status = 'failed'
          WHERE package_name = 'failed-version';
      `)
      mockNpmSearch(page)

      const result = await searchIntentNpmPackagesPage({ from: 0, size: 250 })

      const expected = ['failed-version', 'unchanged']
      assert.deepEqual(result.unchangedPackageNames.sort(), expected)
      const touched = await pool.query(
        `SELECT name FROM intent_packages
         WHERE last_synced_at > now() - interval '1 minute' ORDER BY name`,
      )
      assert.deepEqual(
        touched.rows.map((row) => row.name),
        expected,
      )
    } finally {
      await pool.query(
        'DROP TABLE IF EXISTS intent_package_versions, intent_packages',
      )
      await pool.end()
      await db.$client.end()
    }
  },
)

function npmResult(name: string, version: string, updated?: string) {
  return { package: { name, version }, updated }
}

function mockNpmSearch(objects: Array<ReturnType<typeof npmResult>>) {
  mock.method(globalThis, 'fetch', async () =>
    Response.json({ objects, total: objects.length }),
  )
}
