import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import {
  sourceCheckRequest,
  sourceCheckUrl,
  verifySourceCheck,
} from '../src/auth/source-two-factor.server'

const secret = 'test-secret'
const request = sourceCheckRequest(
  'tanstack-source',
  'https://example.com/cb',
  'a'.repeat(43),
)
const now = 1700000000

function payload(claims: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(claims)).toString('base64url')
}

function sign(p: string, key = secret) {
  return createHmac('sha256', key)
    .update('tanstack-source-two-factor-check-v1.' + p)
    .digest('base64url')
}

function assertion(overrides: Record<string, unknown> = {}, key = secret) {
  const p = payload({
    v: 1,
    sub: 'user-1',
    request,
    two_factor_at: 1700000000,
    exp: 1700000600,
    ...overrides,
  })
  return `${p}.${sign(p, key)}`
}

const expected = { sub: 'user-1', request }

test('R is base64url SHA-256 of client_id, redirect_uri and code_challenge', () => {
  assert.equal(request, 'zz5S5kNepxmZedPL9HL-uc9IXYM0QcdAimC8810WAXU')
  assert.match(request, /^[A-Za-z0-9_-]{43}$/)
})

test('the interop vector matches the pinned signature', () => {
  const p = payload({
    v: 1,
    sub: 'user-1',
    request,
    two_factor_at: 1700000000,
    exp: 1700000600,
  })
  assert.equal(
    p,
    'eyJ2IjoxLCJzdWIiOiJ1c2VyLTEiLCJyZXF1ZXN0Ijoieno1UzVrTmVweG1aZWRQTDlITC11YzlJWFlNMFFjZEFpbUM4ODEwV0FYVSIsInR3b19mYWN0b3JfYXQiOjE3MDAwMDAwMDAsImV4cCI6MTcwMDAwMDYwMH0',
  )
  assert.equal(sign(p), '0uDCLUXDI9DaP8cr7cUXdlgcynfar9a8hUtu0dFE8ck')
  assert.deepEqual(
    verifySourceCheck(
      `${p}.0uDCLUXDI9DaP8cr7cUXdlgcynfar9a8hUtu0dFE8ck`,
      secret,
      expected,
      now,
    ),
    {
      valid: true,
      twoFactorAt: 1700000000,
    },
  )
})

test('a valid assertion with two-factor off gives null', () => {
  assert.deepEqual(
    verifySourceCheck(
      assertion({ two_factor_at: null }),
      secret,
      expected,
      now,
    ),
    { valid: true, twoFactorAt: null },
  )
})

test('invalid assertions are refused', () => {
  const refused = { valid: false }
  assert.deepEqual(
    verifySourceCheck(assertion({}, 'other-secret'), secret, expected, now),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(assertion(), undefined, expected, now),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(assertion({ sub: 'user-2' }), secret, expected, now),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(
      assertion({ request: sourceCheckRequest('x', 'https://e.com', 'b') }),
      secret,
      expected,
      now,
    ),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(assertion({ exp: now }), secret, expected, now),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(assertion({ v: 2 }), secret, expected, now),
    refused,
  )
  assert.deepEqual(
    verifySourceCheck(assertion({ two_factor_at: '1' }), secret, expected, now),
    refused,
  )
  const [p, sig] = assertion().split('.')
  for (const malformed of [
    '',
    p,
    `${p}.`,
    `.${sig}`,
    `${p}.${sig}.x`,
    `${p}x.${sig}`,
    `${payload({}).slice(0, 5)}.${sign(payload({}).slice(0, 5))}`,
    `bm90IGpzb24.${sign('bm90IGpzb24')}`,
  ])
    assert.deepEqual(
      verifySourceCheck(malformed, secret, expected, now),
      refused,
    )
})

test('the check URL carries sub, github_id, request and return', () => {
  const url = new URL(
    sourceCheckUrl({
      sub: 'user-1',
      githubId: '42',
      request,
      returnUrl: 'https://tanstack.com/oauth/authorize?client_id=c',
    }),
  )
  assert.equal(
    url.origin + url.pathname,
    'https://source.tanstack.com/auth/tanstack/two-factor',
  )
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    sub: 'user-1',
    github_id: '42',
    request,
    return: 'https://tanstack.com/oauth/authorize?client_id=c',
  })
  assert.equal(
    new URL(
      sourceCheckUrl({ sub: 'user-1', githubId: null, request, returnUrl: '' }),
    ).searchParams.has('github_id'),
    false,
  )
})
