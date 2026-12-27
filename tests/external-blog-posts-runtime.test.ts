import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer, type ServerResponse } from 'node:http'
import { build } from 'esbuild'
import { Miniflare, type MiniflareOptions } from 'miniflare'

const HOUR_MS = 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

function feed(slug: string) {
  return JSON.stringify({
    records: [
      {
        uri: `at://${slug}`,
        value: {
          title: `React Query ${slug}`,
          path: `/blog/${slug}`,
          publishedAt: '2026-01-02T00:00:00Z',
        },
      },
    ],
  })
}

// Runs the real module in workerd, so the Cache API and waitUntil are native.
test('external blog posts are served from the shared cache while the feed is slow or broken', async () => {
  const bundle = await build({
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    external: ['node:*'],
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { runWithHostRuntimeContext } from './src/server/runtime/host.server';
        import { getBlobStorageCache } from './src/server/runtime/blob-storage.server';
        import { getExternalBlogPosts } from './src/utils/external-blog-posts.server';
        const realNow = Date.now;
        const realFetch = globalThis.fetch;
        export default {
          async fetch(request, env, context) {
            const url = new URL(request.url);
            if (url.pathname === '/corrupt') {
              await getBlobStorageCache('githubContentCache').put('external-blog-posts:tkdodo', {
                metadata: {}, text: url.searchParams.get('text'),
              });
              return new Response('ok');
            }
            const offset = Number(url.searchParams.get('offset'));
            Date.now = () => realNow() + offset;
            globalThis.fetch = (_url, init) => realFetch(env.FEED_URL, init);
            const posts = await runWithHostRuntimeContext(context, () => getExternalBlogPosts());
            return Response.json(posts.map((post) => post.slug));
          }
        };
      `,
    },
    plugins: [
      {
        name: 'unused-database',
        setup(builder) {
          builder.onResolve({ filter: /^~\/db\/client$/ }, () => ({
            path: 'database',
            namespace: 'fixture',
          }))
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
            contents:
              'export function retainDatabaseContext(task) { return task }',
          }))
        },
      },
    ],
  })

  let feedRequests = 0
  let respond: (response: ServerResponse) => void = (response) => {
    response.end(feed('first'))
  }
  const feedServer = createServer((_request, response) => {
    feedRequests++
    respond(response)
  })
  await new Promise<void>((resolve) =>
    feedServer.listen(0, '127.0.0.1', resolve),
  )
  const address = feedServer.address()
  assert.ok(address && typeof address !== 'string')

  let isolate = 0
  // A changed binding makes workerd start a new isolate. Its Cache API stays.
  const options = (): MiniflareOptions => ({
    workers: [
      {
        config: {
          name: 'external-blog-posts-test',
          compatibilityDate: '2026-06-19',
          compatibilityFlags: ['nodejs_compat'],
          manifest: {
            mainModule: 'index.js',
            modules: {
              'index.js': { type: 'esm', contents: bundle.outputFiles[0].text },
            },
          },
          env: {
            FEED_URL: {
              type: 'text',
              value: `http://127.0.0.1:${address.port}`,
            },
            ISOLATE: { type: 'text', value: String(isolate++) },
          },
        },
      },
    ],
  })
  const runtime = new Miniflare(options())
  const newIsolate = async () => {
    await runtime.setOptions(options())
    feedRequests = 0
  }
  const getSlugs = async (offset = 0) =>
    (await runtime.dispatchFetch(`https://test/?offset=${offset}`)).json()
  const waitFor = async (condition: () => boolean | Promise<boolean>) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await condition()) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('condition was not reached')
  }
  const corrupt = (text: string) =>
    runtime.dispatchFetch(
      `https://test/corrupt?text=${encodeURIComponent(text)}`,
    )

  try {
    assert.deepEqual(
      await Promise.all([getSlugs(), getSlugs(), getSlugs()]),
      [['tkdodo-first'], ['tkdodo-first'], ['tkdodo-first']],
      'the first fill waits for the feed',
    )
    assert.equal(feedRequests, 1, 'concurrent first fills share one request')

    const hanging: Array<ServerResponse> = []
    respond = (response) => {
      hanging.push(response)
    }
    await newIsolate()
    assert.deepEqual(await getSlugs(), ['tkdodo-first'])
    assert.equal(feedRequests, 0, 'a new isolate reuses the fresh posts')

    // The feed never answers here, so an answer proves nothing waited for it.
    const stale = 2 * HOUR_MS
    assert.deepEqual(
      await Promise.all([getSlugs(stale), getSlugs(stale), getSlugs(stale)]),
      [['tkdodo-first'], ['tkdodo-first'], ['tkdodo-first']],
      'stale posts are served while the feed hangs',
    )
    await waitFor(() => feedRequests > 0)
    assert.equal(feedRequests, 1, 'concurrent refreshes share one request')
    for (const response of hanging) response.destroy()

    const failures: Array<[string, (response: ServerResponse) => void]> = [
      [
        'status 500',
        (response) => {
          response.statusCode = 500
          response.end('broken')
        },
      ],
      ['a body that is not JSON', (response) => response.end('<html>')],
      ['no records', (response) => response.end('{"records":[]}')],
      ['a dropped connection', (response) => response.destroy()],
    ]
    for (const [name, failure] of failures) {
      respond = failure
      await newIsolate()
      assert.deepEqual(await getSlugs(stale), ['tkdodo-first'], name)
      await waitFor(() => feedRequests === 1)
      // Give the failed refresh time to settle before asking again.
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.deepEqual(await getSlugs(stale), ['tkdodo-first'], name)
      assert.equal(feedRequests, 1, `${name}: the feed is not retried at once`)
      await getSlugs(stale + 2 * MINUTE_MS)
      await waitFor(() => feedRequests === 2)
    }
    respond = (response) => response.end(feed('second'))
    await newIsolate()
    assert.deepEqual(
      await getSlugs(),
      ['tkdodo-first'],
      'failed refreshes left the stored posts alone',
    )

    assert.deepEqual(await getSlugs(stale), ['tkdodo-first'])
    await waitFor(
      async () => JSON.stringify(await getSlugs(stale)) === '["tkdodo-second"]',
    )
    await newIsolate()
    assert.deepEqual(
      await getSlugs(stale + MINUTE_MS),
      ['tkdodo-second'],
      'a good refresh is shared with later isolates',
    )
    assert.equal(feedRequests, 0)

    for (const text of [
      'not json',
      '{"refreshedAt":1,"posts":[{"slug":1}]}',
      `{"refreshedAt":${Date.now()},"posts":[]}`,
    ]) {
      await corrupt(text)
      await newIsolate()
      assert.deepEqual(
        await getSlugs(),
        ['tkdodo-second'],
        'unusable stored posts are refetched',
      )
      assert.equal(feedRequests, 1)
    }
  } finally {
    feedServer.closeAllConnections()
    await new Promise<void>((resolve) => feedServer.close(() => resolve()))
    await runtime.dispose()
  }
})
