import assert from 'node:assert/strict'
import test from 'node:test'
import { PROVIDER_INFO } from '../src/components/deploy/shared'

test('Render deployment opens the standard Blueprint deployment flow', () => {
  const url = new URL(PROVIDER_INFO.render.deployUrl('tanstack', 'books'))

  assert.equal(url.origin, 'https://render.com')
  assert.equal(url.pathname, '/deploy')
  assert.equal(
    url.searchParams.get('repo'),
    'https://github.com/tanstack/books',
  )
})
