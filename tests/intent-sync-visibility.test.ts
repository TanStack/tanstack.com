import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { Pool } from 'pg'
import { discoverIntentNpmPackage } from '../src/utils/intent-sync.server'

const NAME = '@acme/skills'
const TARBALL = 'https://registry.npmjs.org/@acme/skills/-/skills-1.0.0.tgz'

// Records every write that reaches Postgres, in order.
let writes: Array<string> = []
const originalFetch = globalThis.fetch
const originalDatabaseUrl = process.env.DATABASE_URL

beforeEach(() => {
  writes = []
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test'
  mock.method(
    Pool.prototype,
    'query',
    async (query: { text: string }, params: Array<unknown>) => {
      if (query.text.startsWith('insert into "intent_packages"')) {
        writes.push(`package verified=${params.includes(true)}`)
      } else if (query.text.startsWith('update "intent_packages"')) {
        writes.push(`package verified=${params.includes(true)}`)
      } else if (
        query.text.startsWith('insert into "intent_package_versions"')
      ) {
        writes.push('version')
      } else {
        assert.match(query.text, /^select /)
      }
      return { rows: [] }
    },
  )
})

afterEach(() => {
  mock.restoreAll()
  globalThis.fetch = originalFetch
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalDatabaseUrl
})

function npmResponds(respond: () => Response) {
  globalThis.fetch = async () => respond()
}

function packument(keywords?: Array<string>) {
  return {
    name: NAME,
    'dist-tags': { latest: '1.0.0' },
    versions: {
      '1.0.0': {
        name: NAME,
        version: '1.0.0',
        keywords,
        dist: { tarball: TARBALL, shasum: 'abc' },
      },
    },
    time: { '1.0.0': '2026-01-01T00:00:00.000Z' },
  }
}

test('a compatible package is written verified once, before its versions', async () => {
  npmResponds(() => Response.json(packument(['tanstack-intent'])))

  assert.equal(await discoverIntentNpmPackage(NAME), 1)
  assert.deepEqual(writes, ['package verified=true', 'version'])
})

for (const status of [429, 503]) {
  test(`npm ${status} rethrows and writes nothing`, async () => {
    npmResponds(() => new Response('nope', { status }))

    await assert.rejects(
      discoverIntentNpmPackage(NAME),
      new RegExp(`Failed to fetch packument for ${NAME}: ${status}`),
    )
    // No write: a verified package stays verified, a new one gets no row.
    assert.deepEqual(writes, [])
  })
}

test('an npm timeout rethrows and writes nothing', async () => {
  globalThis.fetch = async () => {
    throw new DOMException('This operation was aborted', 'AbortError')
  }

  await assert.rejects(discoverIntentNpmPackage(NAME), { name: 'AbortError' })
  assert.deepEqual(writes, [])
})

test('npm 404 demotes the package', async () => {
  npmResponds(() => new Response('{}', { status: 404 }))

  assert.equal(await discoverIntentNpmPackage(NAME), null)
  assert.deepEqual(writes, ['package verified=false'])
})

test('an unpublished package without dist-tags is demoted', async () => {
  npmResponds(() =>
    Response.json({
      name: NAME,
      time: { unpublished: { time: '2026-01-01T00:00:00.000Z' } },
    }),
  )

  assert.equal(await discoverIntentNpmPackage(NAME), null)
  assert.deepEqual(writes, ['package verified=false'])
})

test('a package that lost the intent keyword is demoted', async () => {
  npmResponds(() => Response.json(packument(['other'])))

  assert.equal(await discoverIntentNpmPackage(NAME), null)
  assert.deepEqual(writes, ['package verified=false'])
})
