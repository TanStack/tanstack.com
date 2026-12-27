import assert from 'node:assert/strict'
import test from 'node:test'
import { openRouterCallbackResponse } from '../src/chat/server/routes/openrouter/callback'

test('OpenRouter callback removes credentials from history and loads no app or external resources', async () => {
  const response = openRouterCallbackResponse()
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.match(
    response.headers.get('content-security-policy') ?? '',
    /default-src 'none'/,
  )
  const html = await response.text()
  assert.match(html, /history.replaceState/)
  assert.match(html, /BroadcastChannel/)
  assert.doesNotMatch(
    html,
    /<script[^>]+src=|window.opener|localStorage|sessionStorage/,
  )
})
