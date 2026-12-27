import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ decide: vi.fn(), rank: vi.fn() }))
vi.mock('@tanstack/ai', async (original) => ({
  ...(await original<object>()),
  decide: mocks.decide,
}))
vi.mock('../../src/chat/server/batched-ranking.ts', () => ({
  rankWithJevBatches: mocks.rank,
}))
import {
  selectTaskStep,
  aggregateTaskUsage,
} from '../../src/chat/server/jev-task-decisions'
import type { CatalogEntry } from '../../src/chat/server/mcp-catalog'
const entries: CatalogEntry[] = Array.from({ length: 40 }, (_, index) => ({
  id: String(index),
  serverId: 'test',
  serverLabel: 'Test',
  name: 'operation_' + index,
  title: 'Operation',
  description: 'Read records',
  kind: 'tool',
  target: { method: 'tools/call', name: 'operation_' + index },
}))
const state = {
  request: 'Read records',
  observations: [
    {
      id: 'one',
      toolId: '0',
      toolName: 'operation_0',
      arguments: {},
      ok: true,
      value: { records: ['A'] },
    },
  ],
  unresolved: [],
}
const env = { TYPESAFE_API_KEY: 'test' }
const signal = new AbortController().signal
beforeEach(() => {
  vi.clearAllMocks()
})
it('can finish from evidence before paying for full catalog ranking', async () => {
  mocks.decide.mockResolvedValue({
    complete: { value: 'done', probability: 0.9, confidence: 0.9 },
    meta: { usage: { totalTokens: 100 }, model: 'test' },
  })
  expect(
    (await selectTaskStep(state, entries, env, signal, true)).decision,
  ).toEqual({ type: 'done' })
  expect(mocks.rank).not.toHaveBeenCalled()
  expect(mocks.decide.mock.calls[0][0].state.observedContracts).toHaveLength(1)
})
it('continues normal selection when completion is not established', async () => {
  mocks.decide
    .mockResolvedValueOnce({
      complete: { value: 'continue' },
      meta: { usage: {} },
    })
    .mockResolvedValueOnce({ next: { value: 'tool_0' }, meta: { usage: {} } })
  mocks.rank.mockResolvedValue({ ranking: [{ id: '1' }], trace: [] })
  expect(
    (await selectTaskStep(state, entries, env, signal, true)).decision,
  ).toEqual({ type: 'tool', id: '1' })
  expect(mocks.rank).toHaveBeenCalledOnce()
})
it('does not use a completion shortcut without successful evidence', async () => {
  mocks.rank.mockResolvedValue({ ranking: [{ id: '1' }], trace: [] })
  mocks.decide.mockResolvedValue({
    next: { value: 'tool_0' },
    meta: { usage: {} },
  })
  await selectTaskStep(
    { ...state, observations: [] },
    entries,
    env,
    signal,
    true,
  )
  expect(mocks.rank).toHaveBeenCalledOnce()
  expect(mocks.decide.mock.calls[0][0].questions).not.toHaveProperty('complete')
})
it('aggregates reported usage while preserving unknown cost and incomplete token counts', () => {
  expect(
    aggregateTaskUsage([
      { promptTokens: 2, completionTokens: 1, totalTokens: 3 },
      [{ promptTokens: 4, completionTokens: 1, totalTokens: 5 }],
    ]),
  ).toEqual({
    promptTokens: 6,
    completionTokens: 2,
    totalTokens: 8,
    cost: undefined,
  })
  expect(
    aggregateTaskUsage([{ totalTokens: 3 }, {}]).totalTokens,
  ).toBeUndefined()
})

it('does not hide missing usage from rejected provider attempts', () => {
  expect(
    aggregateTaskUsage([{ totalTokens: 100 }, undefined]).totalTokens,
  ).toBeUndefined()
})

it('can refine a terminal explanation without selecting or executing another operation', async () => {
  mocks.decide
    .mockResolvedValueOnce({
      next: { value: 'needs_input', probability: 0.7 },
      meta: { usage: { totalTokens: 50 } },
    })
    .mockResolvedValueOnce({
      reason: { value: 'missing_capability', probability: 0.99 },
      meta: { usage: { totalTokens: 30 } },
    })
  const result = await selectTaskStep(
    { request: 'An unavailable action', observations: [], unresolved: [] },
    entries.slice(0, 1),
    env,
    signal,
    false,
    true,
  )
  expect(result.decision).toEqual({ type: 'unsupported' })
  expect(result.terminalClassification?.probability).toBe(0.99)
  expect(result.usage).toHaveLength(2)
  expect(mocks.rank).not.toHaveBeenCalled()
})

it('keeps same-name tools distinguishable by server and returns the selected identity', async () => {
  const twins = ['Personal Vault', 'Team Archive'].map(
    (serverLabel, index) => ({
      ...entries[0],
      id: `server-${index}:read`,
      serverId: `server-${index}`,
      serverLabel,
      name: 'read_record',
      description: 'Read a record by ID.',
    }),
  )
  mocks.decide.mockImplementation(async (input) => {
    const choices = input.questions.next.criteria
    const personal = JSON.parse(choices.tool_0)
    const team = JSON.parse(choices.tool_1)
    expect(personal.name).toBe(team.name)
    expect(personal.serverLabel).toBe('Personal Vault')
    expect(team.serverLabel).toBe('Team Archive')
    expect(personal.id).not.toBe(team.id)
    return { next: { value: 'tool_1' }, meta: { usage: {} } }
  })
  const result = await selectTaskStep(
    { request: 'Read R-7 from Team Archive', observations: [], unresolved: [] },
    twins,
    env,
    signal,
  )
  expect(result.decision).toEqual({ type: 'tool', id: twins[1].id })
})
