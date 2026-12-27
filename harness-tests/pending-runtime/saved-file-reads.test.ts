import { Client } from 'pg'
import { afterEach, expect, it, vi } from 'vitest'
import { SavedFiles } from '../../src/chat/server/saved-files'
import { prepareAttachmentMessages } from '../../src/chat/server/model-attachments'
import { conversationHarness } from './fixtures/conversation-runtime'

afterEach(() => vi.restoreAllMocks())

const userId = '00000000-0000-4000-8000-000000000001'
const input = (name: string) => ({
  id: crypto.randomUUID(),
  name,
  mediaType: 'text/plain',
  source: 'upload' as const,
})
const bytes = new TextEncoder().encode('Saved text')

/** One saved file in the side thread 'thread' of 'main-conversation'. */
async function savedInThread() {
  const h = await conversationHarness()
  await h.db`INSERT INTO chat_conversations(id,bot_id,user_id) VALUES('thread','b',${userId})`
  await h.db`INSERT INTO chat_conversation_threads(conversation_id,parent_conversation_id,bot_id,user_id,source_message_id,source,title) VALUES('thread','main-conversation','b',${userId},'m','{}','Thread')`
  const objects = new Map<string, Uint8Array<ArrayBuffer>>()
  const read = async (key: string) => {
    const body = objects.get(key)
    return body
      ? {
          size: body.length,
          checksums: { sha256: await crypto.subtle.digest('SHA-256', body) },
          body: new Response(body).body,
          arrayBuffer: async () => body.slice().buffer,
        }
      : null
  }
  const env: any = {
    ...h.env,
    FILES: {
      get: read,
      head: read,
      put: async (key: string, body: Uint8Array) => {
        objects.set(key, new Uint8Array(body))
        return read(key)
      },
    },
  }
  const open = (conversationId: string) =>
    new SavedFiles(env, {
      workspaceId: 'w',
      userId,
      botId: 'b',
      conversationId,
    })
  const files = open('thread')
  return { h, env, open, files, saved: await files.save(input('a.txt'), bytes) }
}

/** SQL the app sends while `run` executes, excluding the test's own client. */
async function queriesDuring(run: () => Promise<unknown>) {
  const query = vi.spyOn(Client.prototype, 'query')
  await run()
  const sent = query.mock.calls.map(([statement]) => JSON.stringify(statement))
  query.mockRestore()
  return sent
}

it('reads files in an archived thread but refuses to save there', async () => {
  const { h, files, saved } = await savedInThread()
  await h.db`UPDATE chat_conversation_threads SET archived_at=now() WHERE conversation_id='thread'`
  expect(await files.get(saved.id)).toEqual(saved)
  expect(await files.list()).toEqual([saved])
  const content = await files.content(saved.id)
  expect(new Uint8Array(await content.arrayBuffer())).toEqual(bytes)
  expect((await files.readText(saved.id)).text).toBe('Saved text')
  await expect(files.save(input('b.txt'), bytes)).rejects.toMatchObject({
    status: 409,
    message: 'Restore this conversation before saving files.',
  })
})

it('refuses reads once the membership is gone', async () => {
  const { h, files, saved } = await savedInThread()
  await h.db`DELETE FROM chat_memberships WHERE user_id=${userId}`
  await expect(files.get(saved.id)).rejects.toMatchObject({ status: 403 })
})

it('does not query the thread when reading', async () => {
  const { env, files, saved } = await savedInThread()
  const attach = () =>
    prepareAttachmentMessages(
      [
        {
          id: 'm',
          role: 'user',
          parts: [{ type: 'text', content: 'Read this' }],
          metadata: { gumAttachments: [saved] },
        },
      ],
      {
        env,
        connection: {
          provider: 'included',
          model: '',
          accountId: '',
          gatewayId: '',
          baseUrl: '',
        },
        scope: { workspaceId: 'w', userId, botId: 'b' },
      },
    )
  const sent = {
    get: await queriesDuring(() => files.get(saved.id)),
    list: await queriesDuring(() => files.list()),
    content: await queriesDuring(() => files.content(saved.id)),
    readText: await queriesDuring(() => files.readText(saved.id)),
    attachment: await queriesDuring(attach),
  }
  expect(
    Object.fromEntries(
      Object.entries(sent).map(([name, queries]) => [name, queries.length]),
    ),
  ).toEqual({ get: 3, list: 3, content: 4, readText: 8, attachment: 10 })
  expect(Object.values(sent).flat().join()).not.toContain(
    'chat_conversation_threads',
  )
})

it('still locks the source thread while importing from it', async () => {
  const { h, open, saved } = await savedInThread()
  const holder = new Client({ connectionString: process.env.DATABASE_URL })
  await holder.connect()
  try {
    await holder.query('BEGIN')
    await holder.query(
      "SELECT 1 FROM chat_conversation_threads WHERE conversation_id='thread' FOR UPDATE",
    )
    const importing = open('main-conversation').importFrom(
      'thread',
      saved.id,
      crypto.randomUUID(),
      saved.sha256,
    )
    // Wait for Postgres to report the import blocked on that row, not for time.
    await vi.waitFor(
      async () =>
        expect(
          await h.db`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%chat_conversation_threads%for update%'`,
        ).toHaveLength(1),
      { timeout: 4000 },
    )
    await holder.query('COMMIT')
    expect(await importing).toMatchObject({
      conversationId: 'main-conversation',
      sha256: saved.sha256,
    })
  } finally {
    await holder.end()
  }
})
