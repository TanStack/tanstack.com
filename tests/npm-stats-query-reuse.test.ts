import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test, { beforeEach, mock } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type {
  PackageGroup,
  TimeRange,
} from '../src/components/npm-stats/shared'

type BulkRequest = {
  data: {
    packageGroups: Array<{ packages: Array<{ name: string }> }>
    startDate: string
    endDate: string
  }
}

const day = '2026-06-01'

async function respond({ data }: BulkRequest) {
  return data.packageGroups.map((group) => ({
    packages: group.packages.map(({ name }) => ({
      name,
      hidden: undefined,
      downloads: name === 'empty' ? [] : [{ day, downloads: name.length }],
      incomplete: name === 'partial',
    })),
    start: data.startDate,
    end: data.endDate,
    error: null,
  }))
}

const fetchBulk = mock.fn(respond)
Object.assign(globalThis, { __fetchNpmDownloadsBulk: fetchBulk })

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier.endsWith('/stats-queries.functions')
      ? {
          url: 'data:text/javascript,export const fetchNpmDownloadsBulk = (input) => globalThis.__fetchNpmDownloadsBulk(input)',
          format: 'module',
          shortCircuit: true,
        }
      : nextResolve(specifier, context),
})

const { npmQueryOptions } =
  await import('../src/components/npm-stats/npmQueryOptions')

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  fetchBulk.mock.resetCalls()
})

const groups = (...names: Array<string>): Array<PackageGroup> =>
  names.map((name) => ({ packages: [{ name }] }))

const load = (
  packageGroups: Array<PackageGroup>,
  range: TimeRange = '365-days',
) => client.fetchQuery(npmQueryOptions({ packageGroups, range }))

// The package names of every request since the last call
function takeRequests() {
  const requests = fetchBulk.mock.calls.map((call) =>
    call.arguments[0].data.packageGroups.map((group) =>
      group.packages.map((pkg) => pkg.name),
    ),
  )
  fetchBulk.mock.resetCalls()
  return requests
}

test('adding a package requests only that package and keeps the order', async () => {
  const before = await load(groups('react', 'vue'))
  assert.deepEqual(takeRequests(), [[['react', 'vue']]])

  const after = await load(groups('react', 'svelte', 'vue'))
  assert.deepEqual(takeRequests(), [[['svelte']]])
  assert.deepEqual(
    after.map((group) => group.packages[0]),
    [
      { name: 'react', downloads: [{ day, downloads: 5 }] },
      { name: 'svelte', downloads: [{ day, downloads: 6 }] },
      { name: 'vue', downloads: [{ day, downloads: 3 }] },
    ],
  )
  assert.equal(
    after[0]?.packages[0]?.downloads,
    before[0]?.packages[0]?.downloads,
  )
})

test('removing, regrouping and dropping a baseline request nothing', async () => {
  const baseline = {
    packages: [{ name: 'react', hidden: true }],
    baseline: true,
  }
  const before = await load([...groups('vue', 'svelte'), baseline])
  takeRequests()
  const vue = before[0]?.packages[0]?.downloads
  const svelte = before[1]?.packages[0]?.downloads

  const removed = await load([...groups('svelte'), baseline])
  const regrouped = await load([
    { packages: [{ name: 'svelte' }, { name: 'vue' }] },
    baseline,
  ])
  const withoutBaseline = await load(groups('vue', 'svelte'))

  assert.deepEqual(takeRequests(), [])
  assert.equal(removed[0]?.packages[0]?.downloads, svelte)
  assert.equal(regrouped[0]?.packages[0]?.downloads, svelte)
  assert.equal(regrouped[0]?.packages[1]?.downloads, vue)
  assert.equal(withoutBaseline[0]?.packages[0]?.downloads, vue)
  assert.equal(withoutBaseline[1]?.packages[0]?.downloads, svelte)
})

test('a package present twice is requested once', async () => {
  const first = await load(groups('react', 'vue', 'react'))
  assert.deepEqual(takeRequests(), [[['react', 'vue']]])
  assert.equal(first.length, 3)
  assert.equal(first[0]?.packages[0]?.downloads.length, 1)
  assert.equal(first[2]?.packages[0]?.downloads.length, 1)

  await load(groups('react', 'svelte', 'svelte'))
  assert.deepEqual(takeRequests(), [[['svelte']]])
})

test('refreshing the same comparison requests everything again', async () => {
  await load(groups('react'))
  await load(groups('react', 'vue'))
  takeRequests()

  await load(groups('react', 'vue'))
  assert.deepEqual(takeRequests(), [[['react', 'vue']]])
})

test('a different range or end date is not reused', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 5, 10) })
  await load(groups('react'))
  takeRequests()

  await load(groups('react', 'vue'), '30-days')
  assert.deepEqual(takeRequests(), [[['react', 'vue']]])

  t.mock.timers.setTime(Date.UTC(2026, 5, 11))
  await load(groups('react', 'vue'))
  assert.deepEqual(takeRequests(), [[['react', 'vue']]])
})

test('failed requests and empty packages are requested again', async (t) => {
  t.mock.method(console, 'error', () => {})
  fetchBulk.mock.mockImplementationOnce(() =>
    Promise.reject(new Error('offline')),
  )
  const failed = await load(groups('react'))
  assert.match(failed[0]?.error ?? '', /Failed to fetch/)
  takeRequests()

  await load(groups('react', 'empty'))
  assert.deepEqual(takeRequests(), [[['react', 'empty']]])

  await load(groups('react', 'empty', 'vue'))
  assert.deepEqual(takeRequests(), [[['empty', 'vue']]])
})

test('a package with missing data shows an error and is requested again', async () => {
  const [react, partial] = await load(groups('react', 'partial'))
  assert.equal(react?.error, undefined)
  assert.match(partial?.error ?? '', /missing/)
  takeRequests()

  await load(groups('react', 'partial', 'vue'))
  assert.deepEqual(takeRequests(), [[['partial', 'vue']]])
})

test('hidden comes from the new comparison, not the reused one', async () => {
  await load([{ packages: [{ name: 'react', hidden: true }] }])
  const [, visible] = await load(groups('vue', 'react'))
  assert.equal(visible?.packages[0]?.hidden, undefined)

  const [, hidden] = await load([
    ...groups('svelte'),
    { packages: [{ name: 'vue', hidden: true }] },
  ])
  assert.equal(hidden?.packages[0]?.hidden, true)
})
