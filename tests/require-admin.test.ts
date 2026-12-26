import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { createServerEntry } from '@tanstack/react-start/server'
import { Pool } from 'pg'
import {
  DrizzleUserRepository,
  getSessionService,
} from '../src/auth/index.server'
import { requireAdmin } from '../src/utils/roles.server'

// Pool.query is replaced below, so nothing connects to this address.
process.env.DATABASE_URL = 'postgres://test@127.0.0.1:1/test'

const userId = '00000000-0000-4000-8000-000000000001'
const now = new Date()

// Each row is [direct capabilities, capabilities of one assigned role].
let capabilityRows: Array<[string, string | null]> = []
let capabilityQueries = 0

mock.method(
  Pool.prototype,
  'query',
  async ({ text }: { text: string }): Promise<{ rows: unknown[] }> => {
    if (!text.includes('"role_assignments"')) return { rows: [] }
    capabilityQueries++
    return { rows: capabilityRows }
  },
)
mock.method(DrizzleUserRepository.prototype, 'findById', async () => ({
  id: userId,
  email: 'user@example.invalid',
  name: null,
  image: null,
  oauthImage: null,
  displayUsername: null,
  capabilities: [],
  adsDisabled: false,
  interestedInHidingAds: false,
  lastUsedFramework: null,
  signupSources: [],
  sessionVersion: 0,
  createdAt: now,
  updatedAt: now,
}))

async function callRequireAdmin({ signedIn }: { signedIn: boolean }) {
  capabilityQueries = 0
  const headers = new Headers()
  if (signedIn) {
    const cookie = await getSessionService().signCookie({
      userId,
      expiresAt: Date.now() + 60_000,
      version: 0,
    })
    headers.set('cookie', `session_token=${encodeURIComponent(cookie)}`)
  }
  let result: ReturnType<typeof requireAdmin> | undefined
  await createServerEntry({
    async fetch() {
      result = requireAdmin()
      await result.catch(() => {})
      return new Response()
    },
  }).fetch(new Request('http://localhost/', { headers }))
  assert.ok(result)
  return result
}

test('requireAdmin rejects a signed-out request', async () => {
  capabilityRows = [['{admin}', null]]
  await assert.rejects(callRequireAdmin({ signedIn: false }), {
    message: 'Not authenticated',
  })
  assert.equal(capabilityQueries, 0)
})

test('requireAdmin rejects users without the admin capability', async () => {
  for (const rows of [
    [],
    [['{}', null]],
    [['{moderate-feedback}', '{moderate-showcases}']],
  ] satisfies Array<typeof capabilityRows>) {
    capabilityRows = rows
    await assert.rejects(callRequireAdmin({ signedIn: true }), {
      message: 'admin capability required',
    })
  }
})

test('requireAdmin accepts a direct admin with one capability query', async () => {
  capabilityRows = [['{admin}', null]]
  const { currentUser } = await callRequireAdmin({ signedIn: true })
  assert.equal(currentUser.userId, userId)
  assert.deepEqual(currentUser.capabilities, ['admin'])
  assert.equal(capabilityQueries, 1)
})

test('requireAdmin accepts a role-based admin and reads roles on every call', async () => {
  capabilityRows = [
    ['{}', '{moderate-feedback}'],
    ['{}', '{admin}'],
  ]
  const { currentUser } = await callRequireAdmin({ signedIn: true })
  assert.deepEqual(currentUser.capabilities, ['moderate-feedback', 'admin'])
  assert.equal(capabilityQueries, 1)

  // Removing the role takes effect on the next request.
  capabilityRows = [['{}', null]]
  await assert.rejects(callRequireAdmin({ signedIn: true }), {
    message: 'admin capability required',
  })
})
