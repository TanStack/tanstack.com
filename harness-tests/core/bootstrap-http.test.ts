import { beforeEach, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  user: { userId: 'user', email: 'user@example.test' },
  open: vi.fn(),
  policy: vi.fn(),
  bots: vi.fn(),
  bot: vi.fn(),
  sections: vi.fn(),
  activity: vi.fn(),
}))
vi.mock('~/auth/index.server', () => ({
  getAuthService: () => ({ getCurrentUser: async () => m.user }),
}))
vi.mock('~/server/runtime/host.server', () => ({
  getHostRuntimeEnv: async () => ({
    INCLUDED_MODEL: 'model',
    KODY_ORIGIN: 'https://kody.example.test',
  }),
}))
vi.mock('~/db/client', () => ({
  db: {
    execute: async () => ({
      rows: [{ id: 'personal:user', name: 'Personal' }],
    }),
  },
}))
vi.mock('../../src/chat/access.server', () => ({
  hasChatAccess: async () => true,
}))
vi.mock('../../src/chat/workspace.server', () => ({
  openPersonalChatWorkspace: m.open,
}))
vi.mock('../../src/chat/workspace-policy.server', () => ({
  WorkspacePolicyError: class extends Error {
    status = 404
  },
  readWorkspacePolicy: m.policy,
}))
vi.mock('../../src/chat/server/mcp-environment.server', () => ({
  McpEnvironmentError: class extends Error {},
  getMcpEnvironment: async () => ({}),
}))
vi.mock('../../src/chat/server/bot-workspace-reads', () => ({
  readWorkspaceBots: m.bots,
  readWorkspaceBot: m.bot,
  readBotSections: m.sections,
}))
vi.mock('../../src/chat/server/bot-activity', () => ({
  readBotActivity: m.activity,
}))
vi.mock('../../src/chat/server/saved-actions', () => ({
  SavedActions: class {
    list = async () => []
  },
}))
vi.mock('../../src/chat/server/onboarding', () => ({
  OnboardingError: class extends Error {},
  readOnboarding: async () => ({ workspaceId: 'personal:user' }),
}))
vi.mock('../../src/chat/server/credentials', () => ({
  readCredentials: async () => undefined,
}))
vi.mock('../../src/chat/server/conversation-database', () => ({
  readKodyUsername: async () => undefined,
}))
vi.mock('../../src/chat/server/run-usage', () => ({
  fundedSpendPolicy: { userCapMicros: 1, globalCapMicros: 1 },
  fundedSpendReport: async () => ({
    user_micros: 0,
    global_micros: 0,
    unknown_runs: 0,
  }),
  hasUnlimitedUsage: async () => false,
}))
vi.mock('../../src/chat/server/kody', () => ({ kodyNeedsSignIn: vi.fn() }))
vi.mock('../../src/chat/server/mcp-accounts', () => ({ McpAccounts: vi.fn() }))
vi.mock('../../src/chat/server/browser-execution', () => ({
  browserExecutionRequestAllowed: () => false,
}))

import { handleBootstrap } from '../../src/chat/server/bootstrap-http.server'

const assistant = { id: 'assistant:user', name: 'TanChat' }
const read = async (query = '') => {
  const response = await handleBootstrap(
    new Request(
      `https://tanstack.com/api/chat/bootstrap?workspaceId=personal%3Auser${query}`,
    ),
  )
  return { status: response.status, body: await response.json() }
}
beforeEach(() => {
  vi.clearAllMocks()
  m.policy.mockResolvedValue({ allowMcp: false, dailyTurns: 50 })
  m.bots.mockResolvedValue([assistant, { id: 'other' }])
  m.bot.mockResolvedValue(assistant)
  m.sections.mockResolvedValue([])
  m.activity.mockResolvedValue({})
})

it('leaves out only the conversation list when the client omits it', async () => {
  const full = await read()
  expect(full.body).toMatchObject({
    bots: [assistant, { id: 'other' }],
    sections: [],
    activity: {},
    personalAssistant: assistant,
  })
  vi.clearAllMocks()
  const { bots, sections, activity, ...account } = full.body
  expect(await read('&list=omit')).toEqual({ status: 200, body: account })
  expect(m.bot).toHaveBeenCalledWith('personal:user', 'user', 'assistant:user')
  for (const list of [m.open, m.bots, m.sections, m.activity])
    expect(list).not.toHaveBeenCalled()
})

it('checks workspace access before any read when the list is omitted', async () => {
  const { WorkspacePolicyError } =
    await import('../../src/chat/workspace-policy.server')
  m.policy.mockRejectedValue(new WorkspacePolicyError())
  expect((await read('&list=omit')).status).toBe(404)
  expect(m.bot).not.toHaveBeenCalled()
})
