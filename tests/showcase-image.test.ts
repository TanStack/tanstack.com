import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getShowcaseImagePath } from '../src/utils/showcase-image'
import { readShowcaseImage } from '../src/utils/showcase-image.server'

const upload = 'https://9hzqfznh4u.ufs.sh/f/'
const key = 'DGYZkOCb0MVw_a-1'

function image(headers: Record<string, string>, status = 200) {
  return async () =>
    new Response(status === 200 ? 'bytes' : null, { status, headers })
}

test('only maps files of our own upload app to the image route', () => {
  assert.equal(getShowcaseImagePath(upload + key), `/api/showcase-image/${key}`)
  for (const url of [
    `https://otherapp12.ufs.sh/f/${key}`,
    `https://9hzqfznh4u.ufs.sh.example.com/f/${key}`,
    `https://user@9hzqfznh4u.ufs.sh/f/${key}`,
    `http://9hzqfznh4u.ufs.sh/f/${key}`,
    `${upload}${key}?x=1`,
    `${upload}../${key}`,
    `${upload}a%2Fb`,
    upload,
    '/images/a.png',
  ]) {
    assert.equal(getShowcaseImagePath(url), undefined, url)
  }
})

test('serves a raster upload with only its own headers', async () => {
  const response = await readShowcaseImage(key, async (url, init) => {
    assert.equal(url, upload + key)
    assert.equal(init?.redirect, 'manual')
    assert.equal(init?.headers, undefined)
    assert.ok(init?.signal)
    return image({
      'content-type': 'image/gif',
      'content-length': '5',
      'set-cookie': 'a=b',
    })()
  })
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'bytes')
  assert.deepEqual(Object.fromEntries(response.headers), {
    'cache-control': 'public, max-age=31536000, immutable',
    'content-length': '5',
    'content-type': 'image/gif',
    'x-content-type-options': 'nosniff',
  })
})

test('never requests an invalid key', async () => {
  for (const invalid of ['', '..', 'a/b', '@example.com', 'a'.repeat(129)]) {
    const response = await readShowcaseImage(invalid, async () =>
      assert.fail('invalid keys must not reach the network'),
    )
    assert.equal(response.status, 404)
  }
})

test('refuses everything else without caching the answer', async () => {
  const png = { 'content-type': 'image/png' }
  const cases: Array<[number, typeof fetch]> = [
    [415, image({ 'content-type': 'image/svg+xml', 'content-length': '5' })],
    [415, image({ 'content-type': 'text/html', 'content-length': '5' })],
    [415, image({ 'content-length': '5' })],
    [413, image({ ...png, 'content-length': '8388609' })],
    [502, image(png)],
    [502, image({ ...png, location: 'https://example.com/a.png' }, 302)],
    [502, image(png, 500)],
    [404, image(png, 404)],
    [502, async () => Promise.reject(new DOMException('', 'TimeoutError'))],
  ]
  for (const [status, fetchImage] of cases) {
    const response = await readShowcaseImage(key, fetchImage)
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
})
