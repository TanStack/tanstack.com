import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { runWithHostRuntimeEnv } from '../src/server/runtime/host.server'
import {
  collectDocsManifest,
  isDocsManifest,
} from '../src/utils/docs.functions'
import {
  fetchApiContents,
  fetchGitHubRecursiveTree,
  fetchRepoFile,
  fetchRepoRawFile,
} from '../src/utils/documents.server'
import {
  getCachedDocsArtifact,
  listDocsCacheRepoStats,
  markDocsArtifactsStale,
  markGitHubContentStale,
  pruneStaleCacheRows,
  resetGitHubContentCacheForTest,
} from '../src/utils/github-content-cache.server'
import {
  fetchExampleFiles,
  isFetchExampleFilesResponse,
} from '../src/utils/github-example.server'
import { getPushChanges } from '../src/utils/github-push-changes'
import { createMockR2Bucket } from './github-cache-test-utils'

const repo = 'tanstack/router'
const gitRef = 'main'
const EPOCH = new Date(0).toISOString()
const contentPrefix = `github:file/${repo}/${gitRef}/`

type Repo = Map<string, string>

async function withRepo(
  files: Repo,
  run: (context: {
    bucket: ReturnType<typeof createMockR2Bucket>['bucket']
    objects: ReturnType<typeof createMockR2Bucket>['objects']
    counts: { github: number; reads: number; writes: number }
  }) => Promise<void>,
) {
  resetGitHubContentCacheForTest()
  const previousFetch = globalThis.fetch
  const { bucket, objects } = createMockR2Bucket()
  const counts = { github: 0, reads: 0, writes: 0 }

  globalThis.fetch = async (input) => {
    counts.github += 1
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.hostname === 'raw.githubusercontent.com') {
      const text = files.get(url.pathname.split('/').slice(4).join('/'))
      return new Response(text, { status: text === undefined ? 404 : 200 })
    }
    if (!url.pathname.includes('/git/trees/'))
      return new Response(null, { status: 404 })

    const directories = new Set(
      Array.from(files.keys()).flatMap((path) =>
        path
          .split('/')
          .slice(0, -1)
          .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
      ),
    )
    const entry = (type: string) => (path: string) => ({
      path,
      sha: 'sha',
      type,
      url: 'https://api.github.com',
    })
    return Response.json({
      tree: [
        ...Array.from(directories, entry('tree')),
        ...Array.from(files.keys(), entry('blob')),
      ].sort((a, b) => a.path.localeCompare(b.path)),
    })
  }

  try {
    await runWithHostRuntimeEnv(
      {
        GITHUB_CONTENT_CACHE: {
          ...bucket,
          get: async (key: string) => {
            counts.reads += 1
            return bucket.get(key)
          },
          put: async (...args: Parameters<typeof bucket.put>) => {
            counts.writes += 1
            return bucket.put(...args)
          },
        },
      },
      () => run({ bucket, counts, objects }),
    )
  } finally {
    globalThis.fetch = previousFetch
    resetGitHubContentCacheForTest()
  }
}

const pages = Array.from({ length: 8 }, (_, index) => `docs/a/${index}.md`)
const otherPages = Array.from({ length: 4 }, (_, index) => `docs/b/${index}.md`)
const examples = ['one', 'two'].flatMap((name) =>
  ['package.json', 'src/main.tsx'].map((file) => `examples/${name}/${file}`),
)
const otherFiles = ['README.md', 'package.json', 'packages/core/src/index.ts']
const paths = [
  'docs/config.json',
  ...pages,
  ...otherPages,
  ...examples,
  ...otherFiles,
]

/** Reads every kind of entry, including ones whose path does not exist. */
async function readEverything() {
  await fetchGitHubRecursiveTree(repo, gitRef)
  for (const path of paths) await fetchRepoFile(repo, gitRef, path)
  await fetchRepoRawFile(repo, gitRef, 'docs/a/0.md')
  for (const path of ['', 'docs', 'docs/b', 'examples/one', 'examples/two/src'])
    await fetchApiContents(repo, gitRef, path)
  for (const docsRoot of ['docs/a', 'docs/b']) {
    for (const artifactType of ['docs-manifest', 'docs-path-manifest']) {
      await getCachedDocsArtifact({
        repo,
        gitRef,
        docsRoot,
        artifactType,
        artifactKey: 'default',
        isValue: isDocsManifest,
        build: async () => {
          const nodes = (await fetchApiContents(repo, gitRef, docsRoot)) ?? []
          const manifest = await collectDocsManifest(nodes, docsRoot, (path) =>
            fetchRepoFile(repo, gitRef, path),
          )
          return artifactType === 'docs-manifest'
            ? manifest
            : { paths: manifest.paths, redirects: {} }
        },
      })
    }
  }
  for (const docsRoot of ['examples/one', 'examples/two']) {
    await getCachedDocsArtifact({
      repo,
      gitRef,
      docsRoot,
      artifactType: 'client-example',
      artifactKey: 'workspace-v2',
      isValue: isFetchExampleFilesResponse,
      build: () =>
        fetchExampleFiles(repo, gitRef, docsRoot, { preserveBinary: true }),
    })
  }
}

function createRandom(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
  const pick = <T>(values: Array<T>) =>
    values[Math.floor(next() * values.length)]
  return { next, pick }
}

test('random pushes mark every entry whose content changed', async (t) => {
  const { next, pick } = createRandom(1)
  const createText = (path: string, version: number) => {
    if (!path.endsWith('.md') || next() < 0.5) return `${path} ${version}`
    // Chains, cycles, missing targets and paths that need normalizing.
    const target = pick([...pages, ...otherPages, 'docs/a/../b/0.md'])
    const updated = `updated: 2026-01-${String(1 + (version % 28)).padStart(2, '0')}`
    return next() < 0.6
      ? `---\n${updated}\nref: ${target}\n---\n`
      : `---\n${updated}\n---\n${version}`
  }
  const files: Repo = new Map()
  for (const path of paths) {
    if (next() < 0.8) files.set(path, createText(path, 0))
  }
  let changedEntries = 0
  let unchangedMarked = 0
  let unchangedKept = 0

  t.mock.method(console, 'log', () => {})
  await withRepo(files, async ({ objects }) => {
    for (let push = 1; push <= 150; push += 1) {
      await readEverything()

      const commit = {
        id: 'head',
        added: new Array<string>(),
        modified: new Array<string>(),
        removed: new Array<string>(),
      }
      const size = 1 + Math.floor(next() * 3)
      for (const path of new Set(
        Array.from({ length: size }, () => pick(paths)),
      )) {
        if (!files.has(path)) commit.added.push(path)
        else if (next() < 0.4) commit.removed.push(path)
        else commit.modified.push(path)
      }
      for (const path of commit.removed) files.delete(path)
      for (const path of [...commit.added, ...commit.modified])
        files.set(path, createText(path, push))
      const changes = getPushChanges({
        ref: 'refs/heads/main',
        repository: { full_name: repo },
        after: 'head',
        created: false,
        deleted: false,
        forced: false,
        commits: [commit],
      })
      assert.ok(changes)
      await markGitHubContentStale({ repo, gitRef, changes })
      await markDocsArtifactsStale({ repo, gitRef, changes })

      const cached = new Map(
        Array.from(objects, ([key, object]) => [
          key,
          {
            isMarked: object.customMetadata?.staleAt === EPOCH,
            value: JSON.stringify(JSON.parse(object.value).value),
          },
        ]),
      )
      // Compare with a cache that is filled from the pushed files.
      objects.clear()
      await readEverything()
      assert.deepEqual(new Set(cached.keys()), new Set(objects.keys()))
      for (const [key, object] of objects) {
        const old = cached.get(key)
        const isChanged =
          old?.value !== JSON.stringify(JSON.parse(object.value).value)
        if (isChanged) {
          changedEntries += 1
          assert.ok(
            old?.isMarked,
            `push ${push} left ${key} stale: ${JSON.stringify(commit)}`,
          )
        } else if (old?.isMarked) unchangedMarked += 1
        else unchangedKept += 1
      }
    }
  })
  t.diagnostic(
    `${changedEntries} changed; unchanged: ${unchangedMarked} marked, ${unchangedKept} kept`,
  )
  assert.ok(changedEntries > 500)
  assert.ok(unchangedKept > unchangedMarked * 5)
})

test('an entry with unknown sources is marked once by any push', async () => {
  const files: Repo = new Map([
    ['docs/a/0.md', 'zero'],
    ['docs/a/1.md', 'one'],
    ['docs/a/2.md', 'two'],
  ])
  await withRepo(files, async ({ objects }) => {
    for (const path of files.keys()) await fetchRepoFile(repo, gitRef, path)
    // An entry that an earlier version of the site stored.
    const legacy = objects.get(`${contentPrefix}docs/a/0.md`)
    assert.ok(legacy?.customMetadata)
    delete legacy.customMetadata.sources
    const mark = (path: string) =>
      markGitHubContentStale({
        repo,
        gitRef,
        changes: { addedOrRemoved: [], changed: [path] },
      })
    assert.equal(await mark('src/index.ts'), 1)
    assert.equal(await mark('src/index.ts'), 0)
    // A refresh of the entry can be in progress when its own file changes.
    assert.equal(await mark('docs/a/0.md'), 1)
  })
})

const artifacts: Array<
  [string, string, string, 'added' | 'modified', boolean]
> = [
  ['docs-manifest', 'docs/a', 'docs/a/0.md', 'modified', true],
  // A page in docs/a can take its front matter from this one.
  ['docs-manifest', 'docs/a', 'docs/b/0.md', 'modified', true],
  ['docs-manifest', 'docs/a', 'src/index.ts', 'added', false],
  ['docs-path-manifest', 'docs/a', 'docs/a/0.md', 'added', true],
  ['docs-path-manifest', 'docs/a', 'docs/a/0.md', 'modified', false],
  ['docs-path-manifest', 'docs/a', 'docs/ab/0.md', 'added', false],
  ['client-example', 'examples/one', 'examples/one/a.ts', 'modified', true],
  ['client-example', 'examples/one', 'examples/one-b/a.ts', 'added', false],
  // The index stores the revision of the branch, so every push changes it.
  ['charts-catalog-index', 'benchmarks', 'src/index.ts', 'modified', true],
  ['a-new-type', 'docs', 'src/index.ts', 'modified', true],
]

for (const [artifactType, docsRoot, path, kind, isMarked] of artifacts) {
  test(`${kind} ${path} ${isMarked ? 'marks' : 'keeps'} ${artifactType} of ${docsRoot}`, async () => {
    await withRepo(new Map(), async () => {
      await getCachedDocsArtifact({
        repo,
        gitRef,
        docsRoot,
        artifactType,
        artifactKey: 'default',
        isValue: (value): value is string => typeof value === 'string',
        build: async () => 'built',
      })
      const changes = {
        addedOrRemoved: kind === 'added' ? [path] : [],
        changed: [path],
      }
      assert.equal(
        await markDocsArtifactsStale({ repo, gitRef, changes }),
        isMarked ? 1 : 0,
      )
    })
  })
}

async function postPush(payload: unknown) {
  const { Route } = await import('../src/routes/api/github/webhook')
  const handlers = Route.options.server?.handlers
  assert.ok(handlers && typeof handlers === 'object' && 'POST' in handlers)
  const post = handlers.POST
  assert.ok(typeof post === 'function')
  const body = JSON.stringify(payload)
  const signature = createHmac('sha256', 'secret').update(body).digest('hex')
  const response: unknown = await Reflect.apply(post, undefined, [
    {
      request: new Request('https://tanstack.com/api/github/webhook', {
        method: 'POST',
        body,
        headers: {
          'x-github-event': 'push',
          'x-hub-signature-256': `sha256=${signature}`,
        },
      }),
    },
  ])
  assert.ok(response instanceof Response)
  assert.equal(response.status, 200)
  const result: unknown = await response.json()
  return result
}

const headKey = `docs-invalidated-head/${repo}/${gitRef}`

/** Pushes to the repo through the webhook, one commit after the other. */
async function withWebhook(
  run: (
    context: Parameters<Parameters<typeof withRepo>[1]>[0] & {
      files: Repo
      push: (
        before: string,
        after: string,
        modified: Array<string>,
        forced?: boolean,
      ) => Promise<unknown>
      read: () => Promise<void>
    },
  ) => Promise<void>,
) {
  const { env } = await import('../src/utils/env')
  const previousSecret = env.GITHUB_WEBHOOK_SECRET
  env.GITHUB_WEBHOOK_SECRET = 'secret'
  const files: Repo = new Map([
    ['docs/base.md', 'base'],
    ['docs/alias.md', '---\nref: docs/base.md\n---\n'],
    ['docs/other.md', 'other'],
  ])
  const push = (
    before: string,
    after: string,
    modified: Array<string>,
    forced = false,
  ) =>
    postPush({
      ref: 'refs/heads/main',
      repository: { full_name: 'TanStack/router' },
      before,
      after,
      created: false,
      deleted: false,
      forced,
      commits: [{ id: after, added: [], modified, removed: [] }],
    })
  const read = async () => {
    for (const path of files.keys()) await fetchRepoFile(repo, gitRef, path)
  }
  try {
    await withRepo(files, async (context) => {
      await read()
      await run({ ...context, files, push, read })
    })
  } finally {
    env.GITHUB_WEBHOOK_SECRET = previousSecret
  }
}

const code = ['packages/router/src/index.ts']

test('the webhook leaves entries that a push did not change', async () => {
  await withWebhook(async ({ counts, files, push, read }) => {
    // The first push has no record of the push before it.
    await push('a', 'b', code)
    await read()
    const reset = () =>
      Object.assign(counts, { github: 0, reads: 0, writes: 0 })

    reset()
    await push('b', 'c', code)
    // Only the record of the last handled push.
    assert.deepEqual(counts, { github: 0, reads: 1, writes: 1 })

    // The page that takes its text from the changed one is invalidated too.
    files.set('docs/base.md', 'new base')
    reset()
    await push('c', 'd', ['docs/base.md'])
    assert.equal(counts.writes, 2 + 1)
    assert.equal(await fetchRepoFile(repo, gitRef, 'docs/alias.md'), 'new base')

    await read()
    reset()
    await push('d', 'e', code, true)
    assert.equal(counts.writes, 3 + 1)
  })
})

test('a push after a missed one refreshes the missed file', async () => {
  await withWebhook(async ({ files, push, read }) => {
    await push('a', 'b', code)
    await read()
    // The delivery of b..c is lost.
    files.set('docs/other.md', 'missed')
    await push('c', 'd', code)
    assert.equal(await fetchRepoFile(repo, gitRef, 'docs/other.md'), 'missed')
  })
})

test('a push whose invalidation failed is not recorded as handled', async (t) => {
  t.mock.method(console, 'error', () => {})
  await withWebhook(async ({ bucket, files, objects, push, read }) => {
    await push('a', 'b', code)
    await read()
    const { put } = bucket
    bucket.put = async () => {
      throw new Error('storage failed')
    }
    files.set('docs/other.md', 'missed')
    await assert.rejects(push('b', 'c', ['docs/other.md']))
    bucket.put = put
    assert.equal(objects.get(headKey)?.value, 'b')

    await push('c', 'd', code)
    assert.equal(await fetchRepoFile(repo, gitRef, 'docs/other.md'), 'missed')
  })
})

test('an old delivery that is recorded last causes one more full check', async () => {
  await withWebhook(async ({ counts, objects, push, read }) => {
    await push('a', 'b', code)
    await push('b', 'c', code)
    // GitHub sends a..b again, or its first delivery finishes after b..c.
    await push('a', 'b', code)
    assert.equal(objects.get(headKey)?.value, 'b')
    await read()
    counts.writes = 0
    await push('c', 'd', code)
    assert.equal(counts.writes, 3 + 1)
    await read()
    counts.writes = 0
    await push('d', 'e', code)
    assert.equal(counts.writes, 1)
  })
})

test('the record of the last push is not a cache entry', async () => {
  await withWebhook(async ({ objects, push }) => {
    await push('a', 'b', code)
    assert.equal(await markGitHubContentStale({ repo, gitRef }), 3)
    assert.equal(await markDocsArtifactsStale({ repo, gitRef }), 0)
    assert.equal((await listDocsCacheRepoStats())[0]?.totalEntries, 3)
    await pruneStaleCacheRows({ maxAgeMs: -1000, negativeMaxAgeMs: -1000 })
    assert.deepEqual(Array.from(objects.keys()), [headKey])
  })
})
