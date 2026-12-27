import process from 'node:process'
import { Client } from 'pg'
import postgres from 'postgres'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultPolicy } from '../../src/chat/core/types'
import { writeCredentials } from '../../src/chat/server/credentials'
import type { kodyCall } from '../../src/chat/server/kody'
import {
  KODY_ACCOUNT_PROBE_CODE,
  syncKodyAccount,
} from '../../src/chat/server/kody-sync'

const readAccount = vi.hoisted(() => vi.fn())
vi.mock('../../src/chat/server/kody-account', () => ({
  readKodyAccount: readAccount,
}))

const url = new URL(process.env.DATABASE_URL ?? '')
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  !url.pathname.startsWith('/tanchat_test')
)
  throw new Error(
    'Kody sync tests require a migrated local tanchat_test database.',
  )
const db = postgres(url.href, { max: 1 })
const now = 1_800_000_000_000
const env = {
  KODY_ORIGIN: 'https://kody.codes',
  ENCRYPTION_KEY: 'synthetic-kody-sync-test-encryption-key',
}
const tables = {
  actions: 'chat_kody_reference_catalog',
  objects: 'chat_kody_account_reference_catalog',
  skills: 'chat_kody_skill_sync',
}
const all = ['actions', 'objects', 'skills']
let userId: string
let workspaceId: string
let index: string
const inventory = {
  format: 'gum-kody-inventory-v2',
  capabilities: [
    {
      identity: 'search',
      name: 'search',
      description: 'Search the account.',
      domain: 'account',
      source: 'builtin',
    },
  ],
  exports: [],
  counts: { domains: 0, packages: 0, advertisedCapabilities: 1 },
  issues: [],
}
const call = vi.fn<typeof kodyCall>()
const warn = vi.spyOn(console, 'warn')

const sync = (skipProbe = false) =>
  syncKodyAccount(
    env,
    { workspaceId, userId },
    { policy: defaultPolicy, fixture: false, skipProbe },
    call,
  )
const failures = () =>
  warn.mock.calls.map(([line]) => {
    const { source, type } = JSON.parse(line)
    return [source, type]
  })

/** Every refresh, finished or not, first reserves a new revision. */
async function refreshes(run: () => Promise<unknown>) {
  const read = () =>
    db`SELECT 'actions' AS name,revision,fetched_at FROM chat_kody_reference_catalog WHERE user_id=${userId}
      UNION ALL SELECT 'objects',revision,fetched_at FROM chat_kody_account_reference_catalog WHERE user_id=${userId}
      UNION ALL SELECT 'skills',revision,fetched_at FROM chat_kody_skill_sync WHERE user_id=${userId} ORDER BY name`
  const before = await read()
  await run()
  const after = await read()
  return after
    .filter(
      (row) =>
        row.revision !==
        before.find((saved) => saved.name === row.name)?.revision,
    )
    .map((row) => ({ name: row.name, done: Number(row.fetched_at) === now }))
}
const done = (names: string[]) => names.map((name) => ({ name, done: true }))

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  userId = crypto.randomUUID()
  workspaceId = crypto.randomUUID()
  index = 'a'.repeat(64)
  await db`INSERT INTO users(id) VALUES(${userId})`
  await db`INSERT INTO chat_workspaces(id,owner_id,name,policy) VALUES(${workspaceId},${userId},'Workspace',${db.json(defaultPolicy)})`
  await db`INSERT INTO chat_memberships(workspace_id,user_id,role) VALUES(${workspaceId},${userId},'owner')`
  await writeCredentials(env, userId, {
    connection: {
      provider: 'included',
      model: '',
      accountId: '',
      gatewayId: '',
      baseUrl: '',
    },
    kody: { access_token: 'token', client_id: 'client', expires_at: now * 2 },
  })
  call.mockImplementation(async (_env, _userId, _tool, args) => ({
    content: [],
    structuredContent: {
      result:
        args.code === KODY_ACCOUNT_PROBE_CODE
          ? {
              format: 'banks-kody-account-index-v2',
              fingerprint: index,
              counts: { packages: 0, domains: 0, servers: 0 },
            }
          : inventory,
    },
  }))
  const ready = { status: 'ready', items: [], limited: false, more: false }
  readAccount.mockResolvedValue({
    status: 'connected',
    integrations: ready,
    servers: ready,
    jobs: ready,
    workflows: ready,
    runs: ready,
  })
  warn.mockImplementation(() => {})
  // The first sync fills all three catalogs for this account.
  expect(await refreshes(sync)).toEqual(done(all))
  expect(failures()).toEqual([])
  vi.clearAllMocks()
})
afterEach(async () => {
  for (const table of Object.values(tables))
    await db`DELETE FROM ${db(table)} WHERE user_id=${userId}`
  await db`DELETE FROM chat_kody_reference_items WHERE user_id=${userId}`
  await db`DELETE FROM chat_kody_account_probe WHERE user_id=${userId}`
  await db`DELETE FROM users WHERE id=${userId}`
})
afterAll(() => db.end())

it.each([
  { name: 'actions', table: tables.actions },
  { name: 'objects', table: tables.objects },
  { name: 'skills', table: tables.skills },
])('refreshes only $name, only when it is due', async ({ name, table }) => {
  const set = (values: Record<string, string | number>) =>
    db`UPDATE ${db(table)} SET ${db(values)} WHERE user_id=${userId}`
  const cases: [string, () => Promise<unknown>, boolean][] = [
    ['fresh', async () => {}, false],
    ['299,999 ms old', () => set({ fetched_at: now - 299_999 }), false],
    ['300,000 ms old', () => set({ fetched_at: now - 300_000 }), true],
    ['invalidated', () => set({ fetched_at: 0 }), true],
    ['other account', () => set({ account_fingerprint: 'other' }), true],
    [
      'missing',
      () => db`DELETE FROM ${db(table)} WHERE user_id=${userId}`,
      true,
    ],
  ]
  if (name !== 'skills')
    cases.push([
      'oversized',
      () => set({ metadata: '[]'.padEnd(1024 * 1024 + 1) }),
      true,
    ])
  for (const [label, change, due] of cases) {
    await change()
    expect(await refreshes(sync), label).toEqual(due ? done([name]) : [])
    expect(failures(), label).toEqual([])
    await set({ fetched_at: now })
  }
})

it('refreshes every catalog in the tick that sees a changed account', async () => {
  index = 'b'.repeat(64)
  await db`UPDATE chat_kody_account_probe SET checked_at=0 WHERE user_id=${userId}`
  let changed: boolean | undefined
  expect(
    await refreshes(async () => {
      changed = await sync()
    }),
  ).toEqual(done(all))
  expect(changed).toBe(true)
})

it('refreshes nothing without access to a connected account', async () => {
  for (const table of Object.values(tables))
    await db`UPDATE ${db(table)} SET fetched_at=1 WHERE user_id=${userId}`
  const policy = (allowKody: boolean) =>
    db`UPDATE chat_workspaces SET policy=${db.json({ ...defaultPolicy, allowKody })} WHERE id=${workspaceId}`
  await policy(false)
  expect(await refreshes(sync), 'blocked').toEqual([])
  await policy(true)
  const [credentials] =
    await db`DELETE FROM chat_credentials WHERE user_id=${userId} RETURNING *`
  expect(await refreshes(sync), 'disconnected').toEqual([])
  expect(failures()).toEqual([])
  await db`INSERT INTO chat_credentials ${db(credentials!)}`
  await db`DELETE FROM chat_memberships WHERE user_id=${userId}`
  expect(await refreshes(sync), 'membership removed').toEqual([])
  expect(failures()).toEqual([
    ['references', 'KodyReferenceError'],
    ['skills', 'SkillError'],
  ])
  expect(call).not.toHaveBeenCalled()
  expect(readAccount).not.toHaveBeenCalled()
})

it('keeps the probe result and the other refresh when one fails', async () => {
  const respond = call.getMockImplementation()!
  call.mockImplementation((...args) =>
    args[3].code === KODY_ACCOUNT_PROBE_CODE
      ? respond(...args)
      : Promise.reject(new Error('offline')),
  )
  // Stale: the stored catalog still works, so the failure stays silent.
  await db`UPDATE chat_kody_reference_catalog SET fetched_at=1 WHERE user_id=${userId}`
  expect(await refreshes(sync)).toEqual([{ name: 'actions', done: false }])
  expect(failures()).toEqual([])
  // Missing, because the probe saw a change.
  index = 'c'.repeat(64)
  await db`UPDATE chat_kody_account_probe SET checked_at=0 WHERE user_id=${userId}`
  let changed: boolean | undefined
  expect(
    await refreshes(async () => {
      changed = await sync()
    }),
  ).toEqual([
    { name: 'actions', done: false },
    { name: 'objects', done: true },
    { name: 'skills', done: false },
  ])
  expect(changed).toBe(true)
  expect(failures()).toEqual([
    ['references', 'KodyReferenceError'],
    ['skills', 'SkillError'],
  ])
  // The objects refresh reports nothing, even when its catalog was missing.
  call.mockImplementation(respond)
  readAccount.mockRejectedValue(new Error('offline'))
  await db`UPDATE chat_kody_account_reference_catalog SET fetched_at=0 WHERE user_id=${userId}`
  warn.mockClear()
  expect(await refreshes(() => sync(true))).toEqual([
    { name: 'actions', done: true },
    { name: 'objects', done: false },
    { name: 'skills', done: true },
  ])
  expect(failures()).toEqual([])
})

it('checks fresh catalogs with few queries', async () => {
  // The mocked probe call hides one more credential read.
  const query = vi.spyOn(Client.prototype, 'query')
  try {
    await sync()
    expect(query).toHaveBeenCalledTimes(11)
    query.mockClear()
    await db`UPDATE chat_kody_account_probe SET checked_at=0 WHERE user_id=${userId}`
    expect(await sync()).toBe(false)
    expect(query).toHaveBeenCalledTimes(16)
    expect(call).toHaveBeenCalledTimes(1)
  } finally {
    query.mockRestore()
  }
})
