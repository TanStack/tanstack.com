import assert from 'node:assert/strict'
import test from 'node:test'
import {
  redactByokRequestHeaders,
  redactServerEvent,
} from '../src/utils/sentry-redaction'

test('Sentry events never include BYOK request headers', () => {
  const event = {
    request: {
      headers: {
        Accept: 'application/json',
        'X-Byok-OpenAI': 'openai-secret',
        'x-byok-anthropic': 'anthropic-secret',
        'x-byok-openrouter': 'openrouter-secret',
      },
    },
  }

  assert.equal(redactByokRequestHeaders(event), event)
  assert.deepEqual(event.request.headers, { Accept: 'application/json' })
})

test('server errors omit user identity, cookies and forwarded addresses', () => {
  const event = {
    user: { id: '123' },
    request: {
      headers: {
        'CF-Connecting-IP': '192.0.2.1',
        'x-forwarded-for': '192.0.2.1',
        cookie: 'session=secret',
        Accept: 'text/html',
      },
    },
  }
  assert.deepEqual(redactServerEvent(event), {
    request: { headers: { Accept: 'text/html' } },
  })
})
