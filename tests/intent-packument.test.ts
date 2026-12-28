import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fetchPackument,
  selectVersionsToSync,
} from '../src/utils/intent.server'

test('fetchPackument defaults missing fields for unpublished packages', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    Response.json({
      name: 'stream-db',
      time: { unpublished: { time: '2024-01-01T00:00:00.000Z' } },
    })
  try {
    const packument = await fetchPackument('stream-db')
    assert.deepEqual(packument['dist-tags'], {})
    assert.deepEqual(packument.versions, {})
    assert.equal(packument['dist-tags'].latest, undefined)
    assert.deepEqual(selectVersionsToSync(packument, new Set()), [])
  } finally {
    globalThis.fetch = originalFetch
  }
})
