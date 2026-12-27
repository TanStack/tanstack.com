import { expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ userId: '' }))
// Sign-in and chat access are tested elsewhere. Everything below them is real.
vi.mock('~/auth/index.server', () => ({
  getAuthService: () => ({ getCurrentUser: async () => m }),
}))
vi.mock('~/chat/access.server', () => ({ hasChatAccess: async () => true }))
vi.mock('~/server/runtime/host.server', async (original) => ({
  ...(await original<typeof import('../../src/server/runtime/host.server')>()),
  getHostRuntimeEnv: async () => ({ CONVERSATIONS: { getByName: vi.fn() } }),
}))
import { conversationHarness } from './fixtures/conversation-runtime'
import { handleConversationThreads } from '../../src/chat/server/conversation-threads-http.server'

const owner = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const source = {
  epoch: 'epoch',
  digest: 'a'.repeat(43),
  role: 'user',
  text: 'Question',
  truncated: false,
}
const found = {
  list: [200, { items: [expect.objectContaining({ title: 'Task' })] }],
  get: [200, expect.objectContaining({ title: 'Task' })],
}
const hidden = [404, { error: 'Conversation not found.' }]
const denied = { list: hidden, get: hidden }

it.each([
  { name: 'the owner', change: '', expected: found },
  { name: 'a non-member', change: '', userId: other, expected: denied },
  {
    name: 'a removed member',
    change: `DELETE FROM chat_memberships WHERE workspace_id='w'`,
    expected: denied,
  },
  {
    name: "another member's conversation",
    change: `INSERT INTO chat_memberships(workspace_id,user_id,role) VALUES('w','${other}','member')`,
    userId: other,
    expected: denied,
  },
  {
    name: 'the wrong workspace',
    change: `INSERT INTO chat_workspaces(id,owner_id,name,policy) SELECT 'w2',owner_id,name,policy FROM chat_workspaces WHERE id='w';
      INSERT INTO chat_memberships(workspace_id,user_id,role) VALUES('w2','${owner}','owner')`,
    workspaceId: 'w2',
    expected: denied,
  },
  {
    name: 'a deleted workspace',
    change: `DELETE FROM chat_workspaces WHERE id='w'`,
    expected: denied,
  },
  {
    name: 'a deleted bot',
    change: `UPDATE chat_bots SET deleted_at=now() WHERE id='b'`,
    expected: {
      list: [200, { items: [] }],
      get: [404, { error: 'Thread not found.' }],
    },
  },
  {
    name: 'a malformed stored policy',
    change: `UPDATE chat_workspaces SET policy='{}' WHERE id='w'`,
    expected: found,
  },
])(
  'lists and gets threads for $name',
  async ({ change, userId = owner, workspaceId = 'w', expected }) => {
    const { db } = await conversationHarness()
    await db`INSERT INTO users(id) VALUES(${other})`
    await db`INSERT INTO chat_conversations(id,bot_id,user_id) VALUES('child','b',${owner})`
    await db`INSERT INTO chat_conversation_threads(conversation_id,parent_conversation_id,bot_id,user_id,source_message_id,source,title) VALUES('child','main-conversation','b',${owner},'message',${db.json(source)},'Task')`
    await db.unsafe(change)
    m.userId = userId
    const read = async (conversationId: string, operation: string) => {
      const response = await handleConversationThreads(
        new Request(
          `https://tanstack.com/api/chat/conversations/${conversationId}/${operation}?workspaceId=${workspaceId}`,
        ),
        conversationId,
        operation,
      )
      return [response.status, await response.json()]
    }
    expect({
      list: await read('main-conversation', 'threads'),
      get: await read('child', 'thread'),
    }).toEqual(expected)
  },
)
