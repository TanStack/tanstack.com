import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  canSkipCartRequest,
  NO_CART_COOKIE_NAME,
} from '../src/utils/no-cart-cookie'

test('only an exact marker outside the shop skips the cart request', () => {
  const marker = `${NO_CART_COOKIE_NAME}=1`
  assert.equal(canSkipCartRequest('/blog', `a=b; ${marker}; c=d`), true)
  assert.equal(canSkipCartRequest('/shopping', marker), true)
  assert.equal(canSkipCartRequest('/blog', ''), false)
  assert.equal(canSkipCartRequest('/blog', `x${marker}`), false)
  assert.equal(canSkipCartRequest('/blog', `${marker}0`), false)
  assert.equal(canSkipCartRequest('/shop', marker), false)
  assert.equal(canSkipCartRequest('/shop/cart', marker), false)
})

// Runs the real hook against the real cart handlers. Only Start's transport,
// the cookie jar and Shopify are replaced.
test('the cart request is skipped only while the server knows there is no cart', async () => {
  const root = resolve(import.meta.dirname, '..')
  const directory = await mkdtemp(join(tmpdir(), 'no-cart-cookie-'))
  const fixtures: Record<string, string> = {
    '@tanstack/react-start': `
      import { browser } from '@tanstack/react-start/server'
      export function createServerFn() {
        const builder = {
          validator: () => builder,
          handler: (run) => async (input) => {
            browser.requests++
            return run(input ?? {})
          },
        }
        return builder
      }`,
    '@tanstack/react-start/server': `
      export const browser = {jar: new Map(), blocked: false, requests: 0}
      export const getCookie = (name) => browser.jar.get(name)?.value
      export const setCookie = (name, value, options) => {
        if (!browser.blocked) browser.jar.set(name, {value, options})
      }
      export const deleteCookie = (name) => browser.jar.delete(name)
      export const setResponseHeaders = () => {}`,
    '~/server/shopify/fetch': `
      export const shopify = {cart: null, down: false, loseReply: false}
      export async function shopifyServerFetch({query}) {
        if (shopify.down) throw new Error('Shopify unavailable')
        if (query.includes('mutation CartCreate')) {
          shopify.cart = {id: 'cart-1', totalQuantity: 1, lines: {nodes: [{id: 'line-1', quantity: 1}]}}
          if (shopify.loseReply) throw new Error('connection lost')
          return {cartCreate: {cart: shopify.cart, userErrors: []}}
        }
        if (query.includes('mutation')) throw new Error('unexpected mutation')
        return {cart: shopify.cart}
      }`,
  }
  try {
    const result = await build({
      stdin: {
        resolveDir: root,
        contents: `
          import assert from 'node:assert/strict'
          import { createElement } from 'react'
          import { renderToString } from 'react-dom/server'
          import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
          import { browser } from '@tanstack/react-start/server'
          import { shopify } from '~/server/shopify/fetch'
          import { useCart, useAddToCart, CART_QUERY_KEY } from '~/hooks/useCart'

          Object.assign(globalThis, {
            location: {pathname: '/blog'},
            document: {
              get cookie() {
                return [...browser.jar]
                  .filter(([, cookie]) => !cookie.options.httpOnly)
                  .map(([name, cookie]) => name + '=' + cookie.value)
                  .join('; ')
              },
            },
          })

          // A full page load: a new query client, then the mount fetch.
          function open(pathname) {
            location.pathname = pathname
            const client = new QueryClient({defaultOptions: {queries: {retry: false}}})
            let hooks
            function Harness() {
              hooks = {cart: useCart(), add: useAddToCart()}
              return null
            }
            renderToString(createElement(QueryClientProvider, {client}, createElement(Harness)))
            return {...hooks, client}
          }
          async function load(pathname) {
            const before = browser.requests
            const {cart, client} = open(pathname)
            await cart.refetch()
            const {data, status} = client.getQueryState(CART_QUERY_KEY)
            return {quantity: data?.totalQuantity ?? 0, isError: status === 'error', asked: browser.requests - before}
          }
          function reset() {
            browser.jar.clear()
            Object.assign(browser, {blocked: false})
            Object.assign(shopify, {cart: null, down: false, loseReply: false})
          }
          const none = {quantity: 0, isError: false, asked: 1}
          const skipped = {quantity: 0, isError: false, asked: 0}
          const one = {quantity: 1, isError: false, asked: 1}
          const input = {variantId: 'variant-1'}

          export async function verify() {
            // First visit asks once, later pages do not, the shop always does.
            assert.deepEqual(await load('/blog'), none)
            assert.deepEqual(await load('/blog'), skipped)
            assert.deepEqual(await load('/shop'), none)

            // A tab opened before the add sees the cart on its next read.
            const otherTab = open('/blog')
            assert.equal((await otherTab.cart.refetch()).data, null)
            await open('/shop').add.mutateAsync(input)
            assert.equal(browser.jar.has('tanstack_no_cart'), false)
            location.pathname = '/blog'
            assert.equal((await otherTab.cart.refetch()).data.totalQuantity, 1)
            assert.deepEqual(await load('/blog'), one)

            // The marker does not weaken the cart cookie.
            assert.equal(browser.jar.get('tanstack_cart_id').options.httpOnly, true)

            // Emptied carts still exist, so the server is still asked.
            shopify.cart = {...shopify.cart, totalQuantity: 0, lines: {nodes: []}}
            assert.deepEqual(await load('/blog'), none)
            assert.deepEqual(await load('/blog'), none)

            // Expired or checked out: the next answer without a cart is remembered.
            shopify.cart = null
            assert.deepEqual(await load('/blog'), none)
            assert.deepEqual(await load('/blog'), none)
            assert.deepEqual(await load('/blog'), skipped)

            // Cart from before the marker existed.
            reset()
            browser.jar.set('tanstack_cart_id', {value: 'cart-1', options: {httpOnly: true}})
            shopify.cart = {id: 'cart-1', totalQuantity: 1, lines: {nodes: []}}
            assert.deepEqual(await load('/blog'), one)
            assert.deepEqual(await load('/blog'), one)

            // An error is never remembered as no cart.
            shopify.down = true
            assert.deepEqual(await load('/blog'), {quantity: 0, isError: true, asked: 1})
            shopify.down = false
            assert.deepEqual(await load('/blog'), one)

            // A wrong marker is corrected by any shop visit.
            browser.jar.set('tanstack_no_cart', {value: '1', options: {}})
            assert.deepEqual(await load('/shop'), one)
            assert.deepEqual(await load('/blog'), one)

            // A failed add forgets the marker, even when Shopify made the cart.
            reset()
            assert.deepEqual(await load('/blog'), none)
            shopify.loseReply = true
            await assert.rejects(open('/shop').add.mutateAsync(input), /connection lost/)
            assert.deepEqual(await load('/blog'), none)

            // Cookies blocked: ask every time.
            reset()
            browser.blocked = true
            assert.deepEqual(await load('/blog'), none)
            assert.deepEqual(await load('/blog'), none)
          }
        `,
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      banner: {
        js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
      },
      write: false,
      alias: { '~': join(root, 'src') },
      plugins: [
        {
          name: 'start-and-shopify-boundary',
          setup(builder) {
            builder.onResolve({ filter: /.*/ }, ({ path }) =>
              Object.hasOwn(fixtures, path)
                ? { path, namespace: 'fixture' }
                : undefined,
            )
            builder.onLoad(
              { filter: /.*/, namespace: 'fixture' },
              ({ path }) => ({ contents: fixtures[path] }),
            )
          },
        },
      ],
    })
    const file = join(directory, 'fixture.mjs')
    await writeFile(file, result.outputFiles[0].text)
    const fixture = await import(pathToFileURL(file).href)
    await fixture.verify()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
