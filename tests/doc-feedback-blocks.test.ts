import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const repoRoot = path.resolve(import.meta.dirname, '..')
const chromePath = [
  process.env.CHROME_BIN,
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  chromium.executablePath(),
].find((candidate) => candidate && existsSync(candidate))

// Everything around the feedback scan that needs a router, a session or a server
const stubs: Record<string, string> = {
  './Markdown': `
    import React from 'react'
    export function Markdown({ document }) {
      const [diagram, setDiagram] = React.useState(false)
      const [framework, setFramework] = React.useState('react')
      window.showDiagram = () => setDiagram(true)
      window.setPanel = setFramework
      return <>
        <h2 id="heading">{document.title}</h2>
        <p id="panel">Content for the {framework} framework</p>
        {diagram
          ? <div><p id="label">A label inside the diagram</p></div>
          : <pre id="source">flowchart TD; A; B; C</pre>}
        <ul id="list"><li>A list item<ul><li>A nested list item</li></ul></li></ul>
        <p id="short">Short</p>
      </>
    }`,
  '~/hooks/useCurrentUser': `export const useCurrentUser = () => null`,
  '~/contexts/LoginModalContext': `
    export const useLoginModal = () => ({ openLoginModal() {} })`,
  '~/utils/docFeedback.functions': `
    export const createDocFeedback = {}
    export const deleteDocFeedback = {}
    export const updateDocFeedback = {}
    export const updateDocFeedbackCollapsed = {}`,
  '~/queries/docFeedback': `
    export const getDocFeedbackForPageQueryOptions = () => ({
      queryKey: ['docFeedback'],
      queryFn: () => null,
    })`,
  '~/components/CopyPageDropdown': `export const CopyPageDropdown = () => null`,
}

test(
  'doc feedback scans blocks when the content changes, not on every render',
  { skip: chromePath ? false : 'Chrome is not installed', timeout: 60_000 },
  async () => {
    const bundle = await build({
      stdin: {
        contents: `
          import React from 'react'
          import { flushSync } from 'react-dom'
          import { createRoot } from 'react-dom/client'
          import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
          import { MarkdownContent } from './src/components/markdown/MarkdownContent'

          const digest = crypto.subtle.digest.bind(crypto.subtle)
          window.hashes = 0
          crypto.subtle.digest = (...args) => {
            window.hashes++
            return digest(...args)
          }

          // Hover listeners on the content, to catch any that a rescan leaves behind
          window.hoverListeners = 0
          for (const [name, step] of [['addEventListener', 1], ['removeEventListener', -1]]) {
            const original = EventTarget.prototype[name]
            EventTarget.prototype[name] = function (type, ...args) {
              if (type === 'mouseenter') window.hoverListeners += step
              return original.call(this, type, ...args)
            }
          }

          const client = new QueryClient()
          const root = createRoot(document.getElementById('root'))
          const documents = {
            first: { title: 'The first document' },
            second: { title: 'The second document' },
          }
          window.renderDoc = (name, currentFramework) => flushSync(() => root.render(
            <QueryClientProvider client={client}>
              <MarkdownContent
                title=""
                repo="r"
                branch="b"
                filePath="f"
                libraryId="query"
                libraryVersion="latest"
                pagePath="/docs"
                markdown={documents[name]}
                currentFramework={currentFramework}
              />
            </QueryClientProvider>
          ))
        `,
        loader: 'tsx',
        resolveDir: repoRoot,
      },
      plugins: [
        {
          name: 'doc-feedback-harness',
          setup(build) {
            build.onResolve({ filter: /.*/ }, ({ path }) =>
              path in stubs ? { path, namespace: 'stub' } : undefined,
            )
            build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
              contents: stubs[path],
              loader: 'jsx',
              resolveDir: repoRoot,
            }))
          },
        },
      ],
      bundle: true,
      define: { 'process.env.NODE_ENV': '"production"' },
      format: 'iife',
      jsx: 'automatic',
      platform: 'browser',
      write: false,
    })
    const browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
    })
    try {
      const page = await browser.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      // Web Crypto needs a secure origin
      await page.route('**/*', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<body style="padding: 60px"><div id="root"></div></body>',
        }),
      )
      await page.goto('http://localhost/')
      await page.addScriptTag({ content: bundle.outputFiles[0].text })

      // Runs a change, lets effects and hashing settle, and counts the hashes
      const hashesFor = (change: string) =>
        page.evaluate<number>(`(async () => {
          window.hashes = 0
          ${change}
          await new Promise(resolve => setTimeout(resolve, 100))
          return window.hashes
        })()`)
      const hasButtonOnHover = async (id: string) => {
        await page.mouse.move(0, 0)
        await page.hover(`#${id}`)
        await page.waitForTimeout(50)
        return (await page
          .locator(`#${id} [data-button-portal] button`)
          .count())
          ? true
          : false
      }

      assert.equal(
        await hashesFor(`renderDoc('first', 'react')`),
        4,
        'the first render scans the heading, paragraph, code and list',
      )
      assert.equal(await hasButtonOnHover('source'), true)
      assert.equal(await hasButtonOnHover('short'), false)

      assert.equal(
        await hashesFor(
          `for (let i = 0; i < 5; i++) renderDoc('first', 'react')`,
        ),
        0,
        'rendering the same document again does not rescan',
      )
      assert.equal(await hasButtonOnHover('source'), true)

      assert.equal(
        await hashesFor(`showDiagram()`),
        4,
        'a block that is replaced later is picked up',
      )
      assert.equal(await hasButtonOnHover('label'), true)

      assert.equal(
        await hashesFor(`setPanel('vue'); renderDoc('first', 'vue')`),
        4,
        'switching framework rescans',
      )
      assert.equal(
        await hashesFor(`renderDoc('second', 'vue')`),
        4,
        'another document rescans',
      )
      assert.equal(await hasButtonOnHover('heading'), true)

      await hashesFor(`renderDoc('first', 'vue'); renderDoc('second', 'react')`)
      assert.equal(
        await page.evaluate('window.hoverListeners'),
        4,
        'a scan that is replaced before it finishes leaves no listeners',
      )
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
