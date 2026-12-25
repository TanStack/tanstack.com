import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, beforeEach, mock, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { createMockR2Bucket } from './github-cache-test-utils'

type PageReply = () => Response

const realFetch = globalThis.fetch
let bundleDirectory = ''
let isolate = 0
let store = createMockR2Bucket()
let pages: Array<PageReply> = []
let requests = 0

before(async () => {
  bundleDirectory = await mkdtemp(path.join(tmpdir(), 'oss-sponsors-'))
  const fixtures: Record<string, string> = {
    '@tanstack/react-start': `export const createServerFn = () => ({ handler: (fn) => fn })`,
    '@tanstack/react-start/server': `export const setResponseHeaders = () => {}`,
    '~/utils/env': `export const env = { GITHUB_AUTH_TOKEN: 'test-token' }`,
    '~/utils/gh-sponsor-meta.json': `export default JSON.parse(process.env.TEST_SPONSOR_META ?? '[]')`,
    '~/db/client': `export const retainDatabaseContext = (task) => task`,
  }
  const bundle = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        export { getOssSponsors } from './src/utils/sponsors.functions';
        export {
          runWithHostRuntimeContext,
          runWithHostRuntimeEnv,
        } from './src/server/runtime/host.server';
      `,
    },
    plugins: [
      {
        name: 'fixtures',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) =>
            args.path in fixtures
              ? { path: args.path, namespace: 'fixture' }
              : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
            contents: fixtures[args.path],
          }))
        },
      },
    ],
  })
  await writeFile(
    path.join(bundleDirectory, 'sponsors.mjs'),
    bundle.outputFiles[0].text,
  )
  mock.method(console, 'error', () => {})
  mock.method(console, 'warn', () => {})
  globalThis.fetch = async () => {
    const reply = pages[requests]
    requests += 1
    assert.ok(reply, 'unexpected GitHub request')
    return reply()
  }
})

after(async () => {
  mock.restoreAll()
  globalThis.fetch = realFetch
  delete process.env.TEST_SPONSOR_META
  await rm(bundleDirectory, { recursive: true })
})

beforeEach(() => {
  store = createMockR2Bucket()
  delete process.env.TEST_SPONSOR_META
})

function page(
  logins: Array<string>,
  endCursor?: string,
  dollars = 10,
): PageReply {
  return () =>
    Response.json({
      data: {
        user: {
          sponsorshipsAsMaintainer: {
            pageInfo: { hasNextPage: !!endCursor, endCursor: endCursor ?? '' },
            edges: logins.map((login) => ({
              node: {
                sponsorEntity: {
                  avatarUrl: `https://example.com/${login}.png`,
                  login,
                  name: null,
                  url: `https://example.com/${login}`,
                },
                tier: { monthlyPriceInDollars: dollars },
              },
            })),
          },
        },
      },
    })
}

const failure =
  (status: number): PageReply =>
  () =>
    Response.json({ message: 'failed' }, { status })

// Loads the module with empty memory, like a new Worker instance. The shared
// store stays.
async function loadInNewIsolate(replies: Array<PageReply>) {
  pages = replies
  requests = 0
  const url = pathToFileURL(path.join(bundleDirectory, 'sponsors.mjs'))
  url.search = `?isolate=${isolate++}`
  const { getOssSponsors, runWithHostRuntimeContext, runWithHostRuntimeEnv } =
    await import(url.href)
  // Without a context, a stale copy is refreshed before the call returns.
  return (context?: {
    waitUntil: (task: Promise<unknown>) => void
  }): Promise<Array<{ login: string }>> =>
    runWithHostRuntimeEnv({ GITHUB_CONTENT_CACHE: store.bucket }, () =>
      runWithHostRuntimeContext(context, getOssSponsors),
    )
}

async function getLogins(replies: Array<PageReply>) {
  const getSponsors = await loadInNewIsolate(replies)
  return (await getSponsors()).map((sponsor) => sponsor.login)
}

function expireStore() {
  for (const object of store.objects.values()) {
    if (object.customMetadata) {
      object.customMetadata.staleAt = new Date(Date.now() - 1000).toISOString()
    }
  }
}

test('a new isolate reuses the stored sponsors without calling GitHub', async () => {
  assert.deepEqual(await getLogins([page(['a'], 'next'), page(['b'])]), [
    'a',
    'b',
  ])
  assert.equal(requests, 2)
  assert.equal(store.objects.size, 1)

  assert.deepEqual(await getLogins([]), ['a', 'b'])
  assert.equal(requests, 0)
})

const failures: Array<[string, Array<PageReply>, Array<string>]> = [
  ['page 2 fails', [page(['a'], 'next'), failure(500)], ['a']],
  ['page 2 is rate limited', [page(['a'], 'next'), failure(403)], []],
  ['401', [failure(401)], []],
  ['403', [failure(403)], []],
  ['null user', [() => Response.json({ data: { user: null } })], []],
  ['empty list', [page([])], []],
]

for (const [name, replies, fallback] of failures) {
  test(`${name}: nothing is stored`, async () => {
    const getSponsors = await loadInNewIsolate(replies)
    const logins = (await getSponsors()).map((sponsor) => sponsor.login)
    assert.deepEqual(logins, fallback)
    assert.equal(store.objects.size, 0)

    await getSponsors()
    assert.equal(requests, replies.length, 'GitHub is not retried at once')

    assert.deepEqual(await getLogins([page(['b'])]), ['b'])
  })

  test(`${name}: a stale copy is served and kept`, async () => {
    await getLogins([page(['stored'])])
    expireStore()
    const before = Array.from(store.objects.values(), (object) => object.value)

    assert.deepEqual(await getLogins(replies), ['stored'])
    assert.equal(requests, replies.length)
    assert.deepEqual(
      Array.from(store.objects.values(), (object) => object.value),
      before,
    )
  })
}

test('stale sponsors are served while the refresh runs in the background', async () => {
  await getLogins([page(['old'])])
  expireStore()

  const getSponsors = await loadInNewIsolate([page(['new'])])
  const tasks: Array<Promise<unknown>> = []
  const sponsors = await getSponsors({ waitUntil: (task) => tasks.push(task) })
  assert.deepEqual(
    sponsors.map((sponsor) => sponsor.login),
    ['old'],
  )
  await Promise.all(tasks)
  assert.deepEqual(await getLogins([]), ['new'])
})

test('GitHub is asked directly when the store cannot be read', async (t) => {
  t.mock.method(store.bucket, 'get', async () => {
    throw new Error('R2 unavailable')
  })
  assert.deepEqual(await getLogins([page(['a'])]), ['a'])
  assert.equal(requests, 1)
})

test('metadata marked private hides a sponsor that is already stored', async () => {
  await getLogins([page(['a', 'b'])])

  process.env.TEST_SPONSOR_META = JSON.stringify([
    { login: 'a', private: true },
    { login: 'b', name: 'Renamed' },
  ])
  const getSponsors = await loadInNewIsolate([])
  const sponsors = await getSponsors()

  assert.deepEqual(
    sponsors.map((sponsor) => sponsor.login),
    ['b'],
  )
  assert.equal(requests, 0)

  delete process.env.TEST_SPONSOR_META
  assert.deepEqual(await getLogins([]), ['a', 'b'], 'the stored list is raw')
})

test('the response has no amounts', async () => {
  const getSponsors = await loadInNewIsolate([page(['a'])])
  const [sponsor] = await getSponsors()
  assert.deepEqual(Object.keys(sponsor).sort(), [
    'imageUrl',
    'linkUrl',
    'login',
    'name',
    'size',
  ])
})
