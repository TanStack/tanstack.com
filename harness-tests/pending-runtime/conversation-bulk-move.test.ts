import { Client } from 'pg'
import postgres from 'postgres'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { applyConversationBulkAction } from '../../src/chat/server/conversation-bulk-actions'
import { BotWorkspace } from '../../src/chat/server/bot-workspace'
import { readSyncProjection } from '../../src/chat/server/workspace-sync-projection'
import { defaultPolicy } from '../../src/chat/core/types'
import type { WorkspaceProjection } from '../../src/chat/core/workspace-sync'

const url = new URL(process.env.DATABASE_URL ?? '')
if (
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  !url.pathname.startsWith('/tanchat_test')
)
  throw new Error(
    'Bulk move tests require a migrated local tanchat_test database.',
  )
const sql = postgres(url.href, { max: 1, onnotice: () => {} })
const userId = '00000000-0000-4000-8000-000000000001'
const otherUserId = '00000000-0000-4000-8000-000000000002'
afterAll(() => sql.end())
beforeEach(async () => {
  await sql`TRUNCATE users, chat_daily_usage CASCADE`
  await sql`INSERT INTO users(id) VALUES(${userId}),(${otherUserId})`
})

type Bot = {
  id: string
  parent: string | null
  archived: boolean
  deleted: boolean
  createdAt: number
  viewer: { section: string | null; pinned: boolean; position: number } | null
}
const topLevel = (id: string, position: number): Bot => ({
  id,
  parent: null,
  archived: false,
  deleted: false,
  createdAt: position,
  viewer: { section: null, pinned: false, position },
})

/** Every id starts with the workspace id, so that two workspaces can hold equal rows. */
async function seed(workspaceId: string, bots: Bot[], sections: string[]) {
  const id = (name: string) => `${workspaceId}:${name}`
  await sql`INSERT INTO chat_workspaces(id,owner_id,name,policy) VALUES(${workspaceId},${userId},'Workspace',${sql.json(defaultPolicy)})`
  await sql`INSERT INTO chat_memberships(workspace_id,user_id,role) VALUES(${workspaceId},${userId},'owner'),(${workspaceId},${otherUserId},'member')`
  for (const [position, name] of sections.entries())
    await sql`INSERT INTO chat_bot_sections(id,workspace_id,user_id,name,position) VALUES(${id(name)},${workspaceId},${userId},${name},${position})`
  await sql`INSERT INTO chat_bot_sections(id,workspace_id,user_id,name) VALUES(${id('other-user')},${workspaceId},${otherUserId},'Other')`
  for (const bot of bots) {
    const at = new Date(1_700_000_000_000 + bot.createdAt * 1000)
    await sql`INSERT INTO chat_bots(id,workspace_id,parent_id,name,purpose,created_at,updated_at) VALUES(${id(bot.id)},${workspaceId},${bot.parent && id(bot.parent)},${bot.id},'',${at},${at})`
    if (bot.viewer)
      await sql`INSERT INTO chat_bot_viewer_state(bot_id,user_id,section_id,pinned,position,tags) VALUES(${id(bot.id)},${userId},${bot.viewer.section && id(bot.viewer.section)},${bot.viewer.pinned},${bot.viewer.position},'["kept"]')`
    await sql`INSERT INTO chat_bot_viewer_state(bot_id,user_id,section_id,position) VALUES(${id(bot.id)},${otherUserId},${id('other-user')},7)`
  }
  // Children need an active parent when they are created.
  for (const bot of bots)
    if (bot.archived || bot.deleted)
      await sql`UPDATE chat_bots SET archived_at=${bot.archived ? '2025-01-01' : null},deleted_at=${bot.deleted ? '2025-01-02' : null} WHERE id=${id(bot.id)}`
}

function open(workspaceId: string) {
  const published: WorkspaceProjection[] = []
  const conversation = async () => {
    throw new Error('A move must not reserve a conversation.')
  }
  const workspace = new BotWorkspace(
    {
      WORKSPACE_SYNC: {
        getByName: () => ({
          publish: async () => {
            const projection = await readSyncProjection(workspaceId, userId)
            if (projection) published.push(projection.state)
          },
        }),
      },
      CONVERSATIONS: {
        getByName: () => ({
          bindIdentity: conversation,
          reserveDeletion: conversation,
          releaseDeletion: conversation,
        }),
      },
    },
    workspaceId,
    userId,
  )
  const move = (
    ids: string[],
    sectionId: string | null,
    using: Parameters<typeof applyConversationBulkAction>[0] = workspace,
  ) =>
    applyConversationBulkAction(using, {
      bots: ids.map((id) => ({ id, version: 0 })),
      action: { type: 'section', sectionId },
    })
  return {
    workspace,
    published,
    move,
    /** The behaviour to match: one `organize` call for each conversation. */
    moveOneByOne: (ids: string[], sectionId: string | null) =>
      move(ids, sectionId, {
        patch: workspace.patch.bind(workspace),
        organize: workspace.organize.bind(workspace),
        moveToSection: async () => [],
      }),
  }
}

async function rows(workspaceId: string) {
  return {
    bots: await sql`SELECT * FROM chat_bots WHERE workspace_id=${workspaceId} ORDER BY id`,
    viewers:
      await sql`SELECT v.* FROM chat_bot_viewer_state v JOIN chat_bots b ON b.id=v.bot_id WHERE b.workspace_id=${workspaceId} ORDER BY v.bot_id,v.user_id`,
    sections:
      await sql`SELECT * FROM chat_bot_sections WHERE workspace_id=${workspaceId} ORDER BY id`,
  }
}

/** Repeatable numbers (mulberry32). */
function random(seedNumber: number) {
  let state = seedNumber
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), 1 | state)
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
  const below = (limit: number) => Math.floor(next() * limit)
  return {
    below,
    chance: (probability: number) => next() < probability,
    shuffle: <T>(values: T[]) =>
      values
        .map((value) => ({ value, at: next() }))
        .sort((a, b) => a.at - b.at)
        .map(({ value }) => value),
  }
}

it('moves many conversations in one transaction with one sync message', async () => {
  const names = Array.from({ length: 30 }, (_, index) => `b${100 + index}`)
  await seed('w', names.map(topLevel), ['target'])
  const { move, published } = open('w')
  const selection = names.filter((_, index) => index < 20).map((n) => `w:${n}`)
  const queries = vi.spyOn(Client.prototype, 'query')
  let count = 0
  try {
    expect(await move(selection, 'w:target')).toEqual({
      succeeded: selection,
      failed: [],
    })
    count = queries.mock.calls.length
  } finally {
    queries.mockRestore()
  }
  // The number of conversations must not change this. The message reads too.
  expect(count).toBeLessThan(25)
  expect(published).toHaveLength(1)
  expect(
    published[0].bots.filter((bot) => bot.section_id === 'w:target'),
  ).toHaveLength(20)
})

it('gives the same rows and results as one move for each conversation', async () => {
  const cases = 40
  for (let number = 0; number < cases; number++) {
    const { below, chance, shuffle } = random(number)
    const sections = ['s0', 's1', 's2', 's3'].slice(0, below(5))
    const bots: Bot[] = []
    const size = 1 + below(18)
    for (let index = 0; index < size; index++)
      bots.push({
        id: `b${100 + index}`,
        parent: index && chance(0.35) ? `b${100 + below(index)}` : null,
        archived: chance(0.2),
        deleted: chance(0.12),
        createdAt: below(4),
        viewer: chance(0.25)
          ? null
          : {
              section:
                sections.length && chance(0.6)
                  ? sections[below(sections.length)]
                  : null,
              pinned: chance(0.25),
              position: chance(0.5) ? below(6) : below(4000) / 100 - 20,
            },
      })
    const steps = Array.from({ length: 3 }, () => {
      const names = shuffle([...bots.map((bot) => bot.id), 'missing', 'x:b'])
      const targets = [null, ...sections, ...sections, 'none', 'other-user']
      return {
        ids: names.slice(0, 1 + below(names.length)),
        section: targets[below(targets.length)],
      }
    })
    // A retry after a lost response sends the same move again.
    steps.push(steps[2])
    const run = async (workspaceId: string, oneByOne: boolean) => {
      await seed(workspaceId, bots, sections)
      const { move, moveOneByOne, published } = open(workspaceId)
      const seen: unknown[] = []
      for (const { ids, section } of steps) {
        const before = published.length
        seen.push(
          await (oneByOne ? moveOneByOne : move)(
            ids.map((id) => `${workspaceId}:${id}`),
            section && `${workspaceId}:${section}`,
          ),
        )
        const last = published.length > before ? published.at(-1) : undefined
        seen.push(await rows(workspaceId), last)
      }
      const text = JSON.stringify(seen).replaceAll(`${workspaceId}:`, '')
      return JSON.parse(text.replaceAll(`"${workspaceId}"`, '"w"'))
    }
    expect(await run(`n${number}`, false), `case ${number}`).toEqual(
      await run(`o${number}`, true),
    )
  }
}, 60_000)

it('moves conversations one at a time when the shared transaction fails', async () => {
  await seed(
    'w',
    [topLevel('b1', 0), topLevel('b2', 1), topLevel('b3', 2)],
    ['target'],
  )
  // One conversation that Postgres refuses must not undo the others.
  await sql`CREATE FUNCTION refuse_bulk_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.bot_id='w:b2' AND NEW.section_id IS NOT NULL THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$`
  await sql`CREATE TRIGGER refuse_bulk_move BEFORE INSERT OR UPDATE ON chat_bot_viewer_state FOR EACH ROW EXECUTE FUNCTION refuse_bulk_move()`
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const result = await open('w').move(['w:b1', 'w:b2', 'w:b3'], 'w:target')
    expect(result.succeeded).toEqual(['w:b1', 'w:b3'])
    expect(result.failed.map((item) => item.id)).toEqual(['w:b2'])
    expect(log).toHaveBeenCalledTimes(1)
  } finally {
    log.mockRestore()
    await sql`DROP FUNCTION refuse_bulk_move() CASCADE`
  }
  expect(
    await sql`SELECT bot_id FROM chat_bot_viewer_state WHERE section_id='w:target' ORDER BY position`,
  ).toEqual([{ bot_id: 'w:b1' }, { bot_id: 'w:b3' }])
})

it('keeps every position in order when bulk moves and a single move overlap', async () => {
  const names = Array.from({ length: 30 }, (_, index) => `b${100 + index}`)
  await seed('w', names.map(topLevel), ['s1', 's2'])
  const ids = names.map((name) => `w:${name}`)
  const { workspace, move } = open('w')
  const [first, second] = await Promise.all([
    move(ids.slice(0, 16), 'w:s1'),
    move(ids.slice(8, 24).reverse(), 'w:s2'),
    workspace.organize(ids[27], { sectionId: null, position: 0 }),
  ])
  expect([...first.failed, ...second.failed]).toEqual([])
  const groups =
    await sql`SELECT array_agg(position ORDER BY position) AS positions FROM chat_bot_viewer_state WHERE user_id=${userId} GROUP BY section_id`
  for (const { positions } of groups)
    expect(positions).toEqual(Object.keys(positions).map(Number))
})

it('does not deadlock with a rename of a conversation that gets its first position', async () => {
  const other = { ...topLevel('b2', 1), viewer: null }
  await seed('w', [topLevel('b1', 0), other, topLevel('b3', 2)], ['target'])
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const rename = new Client({ connectionString: process.env.DATABASE_URL })
  await rename.connect()
  try {
    await rename.query('BEGIN')
    await rename.query("SELECT 1 FROM chat_bots WHERE id='w:b2' FOR UPDATE")
    const moving = open('w').move(['w:b1'], 'w:target')
    await vi.waitFor(
      async () =>
        expect(
          await sql`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`,
        ).toHaveLength(1),
      { timeout: 4000 },
    )
    // The sync trigger of this write needs the workspace clock.
    await rename.query("UPDATE chat_bots SET name='New' WHERE id='w:b2'")
    await rename.query('COMMIT')
    expect(await moving).toEqual({ succeeded: ['w:b1'], failed: [] })
    expect(log).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
    await rename.end()
  }
})
