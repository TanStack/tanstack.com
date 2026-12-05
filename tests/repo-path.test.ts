import assert from 'node:assert/strict'
import { isValidRepoPath, joinRepoPath } from '../src/utils/repo-path'
import { getExampleStartingPath } from '../src/utils/sandbox'

assert.equal(
  isValidRepoPath(
    'examples/react/start-clerk-basic/src/routes/_authed/posts.$postId.tsx',
  ),
  true,
  'TanStack route params are valid repo path segments',
)

assert.equal(
  isValidRepoPath('examples/react/fixed);'),
  false,
  'malformed example slugs from broken links are rejected',
)

assert.equal(
  isValidRepoPath('examples/react/fixed'),
  true,
  'plain example slugs are valid',
)

assert.equal(
  isValidRepoPath('examples/react/start-clerk-basic/src/routes/__root.tsx'),
  true,
  'underscores remain valid repo path segments',
)

assert.equal(
  isValidRepoPath('examples/svelte/ssr/src/routes/[postId]/+page.ts'),
  true,
  'Svelte bracket-notation route params are valid repo path segments',
)

assert.equal(
  isValidRepoPath(
    'examples/vue/basic-file-based-jsx/src/routes/(group)/inside.tsx',
  ),
  true,
  'route groups are valid repo path segments',
)

assert.equal(
  isValidRepoPath('../src/routes/__root.tsx'),
  false,
  'traversal is rejected',
)

assert.equal(
  isValidRepoPath(
    'examples/solid/solid-start-streaming/src/routes/[...404].tsx',
  ),
  true,
  'catch-all route files with spread notation are valid repo path segments',
)

assert.equal(
  isValidRepoPath('examples/svelte/basic/src/routes/[...slug]/+page.svelte'),
  true,
  'catch-all route directories with spread notation are valid repo path segments',
)

assert.equal(
  isValidRepoPath('src/../routes/__root.tsx'),
  false,
  'nested traversal is rejected',
)

assert.equal(
  isValidRepoPath('src/routes/..'),
  false,
  'trailing traversal is rejected',
)

assert.equal(
  isValidRepoPath('src/./routes/__root.tsx'),
  false,
  'current-directory segments are rejected',
)

assert.equal(
  isValidRepoPath('src/routes//__root.tsx'),
  false,
  'empty path segments are rejected',
)

assert.equal(
  isValidRepoPath('src/routes/app?file.tsx'),
  false,
  'query delimiters are rejected',
)

assert.equal(
  joinRepoPath('examples/react/start-basic', 'src/routes/__root.tsx'),
  'examples/react/start-basic/src/routes/__root.tsx',
  'relative example paths are resolved under the example directory',
)

assert.equal(
  joinRepoPath(
    'examples/react/start-basic',
    'examples/react/start-basic/src/routes/__root.tsx',
  ),
  'examples/react/start-basic/src/routes/__root.tsx',
  'repo-root example paths are not prefixed twice',
)

assert.equal(
  getExampleStartingPath('react', 'start'),
  'src/routes/__root.tsx',
  'Start examples default to the root route file',
)

assert.equal(
  getExampleStartingPath('react', 'ai'),
  'src/routes/index.tsx',
  'AI examples default to the index route file',
)

assert.equal(
  getExampleStartingPath('react', 'router'),
  'src/main.tsx',
  'Router examples default to main.tsx when directory contents are unavailable',
)

assert.equal(
  getExampleStartingPath('octane', 'table'),
  'src/main.tsrx',
  'Octane examples default to main.tsrx',
)

console.log('repo-path tests passed')
