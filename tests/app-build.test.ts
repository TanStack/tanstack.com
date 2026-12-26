import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { transform } from 'esbuild'

// The ID is new on every deploy, so one copy in a client chunk renames that
// chunk and every chunk that imports it, and returning visitors download them
// all again.
test('client code never contains the build ID', async () => {
  const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => ({
      file,
      code: readFileSync(path.join('src', file), 'utf8'),
    }))
    .filter(({ code }) => code.includes('__GUM_BUILD_ID__'))
  assert.ok(sources.length > 0)

  for (const { file, code } of sources) {
    const compile = (ssr: boolean) =>
      transform(code, {
        loader: 'tsx',
        define: {
          __GUM_BUILD_ID__: '"build-id-of-this-deploy"',
          'import.meta.env.SSR': String(ssr),
        },
        minifySyntax: true,
      })
    assert.match((await compile(true)).code, /build-id-of-this-deploy/, file)
    assert.doesNotMatch(
      (await compile(false)).code,
      /build-id-of-this-deploy/,
      file,
    )
  }
})
