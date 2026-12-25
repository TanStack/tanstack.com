import type { SqlStorage } from '@cloudflare/workers-types'
import { expect, it, vi } from 'vitest'
import { conversationHarness } from './fixtures/conversation-runtime'
import { WorkflowRuns } from '../../src/chat/server/workflow-runs'

async function createRun() {
  const owner = {
    workspaceId: 'w',
    userId: '00000000-0000-4000-8000-000000000001',
    botId: 'b',
    conversationId: 'main-conversation',
  }
  const h = await conversationHarness({ identity: owner })
  const store = new WorkflowRuns(h.ctx.storage.sql as unknown as SqlStorage)
  const now = Date.now(),
    id = crypto.randomUUID()
  store.create({
    id,
    workflowId: crypto.randomUUID(),
    definitionRevision: 1,
    definition: {
      version: 1,
      name: 'Runtime test',
      steps: [
        {
          id: 'read',
          name: 'Read',
          objective: 'Read a synthetic note',
          dependsOn: [],
          inputs: [],
          failure: 'stop',
        },
      ],
    },
    scope: owner,
    model: { provider: 'included', model: h.env.INCLUDED_MODEL },
    sources: [],
    operationLimits: { model: 1, tool: 1, repair: 0 },
    triggerId: 'manual',
    createdAt: now,
    deadline: now + 60000,
    concurrency: 1,
  })
  return { ...h, owner, store, id, now }
}
async function setup() {
  const h = await createRun()
  const { id, now, owner, store } = h
  const execution = crypto.randomUUID()
  const admission = store.claim(id, 'read', execution, now).steps[0].admission!
  await h.db`INSERT INTO chat_conversations(id,bot_id,user_id,created_at) VALUES(${execution},'b',${owner.userId},${now})`
  return {
    ...h,
    admission,
    child: { ...owner, conversationId: execution },
    operation: {
      id: 'attempt',
      executionId: execution,
      kind: 'model' as const,
    },
  }
}
/** Leaves dispatch to the owner. The stubbed child never reports a result. */
async function setupDispatch() {
  const h = await createRun()
  const child = {
    bindIdentity: vi.fn(async () => {}),
    admitWorkflowRun: vi.fn(async () => {}),
    workflowRunResult: vi.fn(async () => undefined),
    revokeWorkflowRun: vi.fn(async () => ({ quiescent: true })),
  }
  Object.assign(h.env.CONVERSATIONS, { getByName: () => child })
  const childRows = async () =>
    (
      await h.db`SELECT conversation_id FROM chat_workflow_children WHERE workflow_run_id=${h.id}`
    ).map((row) => row.conversation_id)
  return {
    ...h,
    child,
    childRows,
    advance: (host = h.c) => host.advanceWorkflowRun(h.owner, h.id),
  }
}
it('checks and reserves workflow authority through an idle Conversation host and reconstruction', async () => {
  const h = await setup()
  expect((await h.c.snapshot()).assistantTask).toBeUndefined()
  expect(await h.c.workflowGrant(h.child, h.admission)).toEqual(h.admission)
  const receipt = await h.c.reserveWorkflowOperation(
    h.child,
    h.admission,
    h.operation,
  )
  const restored = await h.reconstruct()
  expect(
    await restored.reserveWorkflowOperation(h.child, h.admission, h.operation),
  ).toEqual(receipt)
  expect(h.store.get(h.id)!.operations).toHaveLength(1)
  await expect(
    restored.reserveWorkflowOperation(h.child, h.admission, {
      ...h.operation,
      id: 'second',
    }),
  ).rejects.toThrow('shared model limit')
  expect((await restored.snapshot()).messages).toEqual([])
})
it('rejects cancelled authority after reconstruction without clearing its receipt', async () => {
  const h = await setup()
  h.store.cancel(h.id, 'user', Date.now())
  const restored = await h.reconstruct()
  await expect(restored.workflowGrant(h.child, h.admission)).rejects.toThrow(
    'no longer active',
  )
  await expect(
    restored.reserveWorkflowOperation(h.child, h.admission, h.operation),
  ).rejects.toThrow('no longer active')
  expect(h.store.get(h.id)!.operations).toEqual([])
  expect(h.store.get(h.id)!.steps[0].admission).toEqual(h.admission)
})
it('rechecks membership and exact child identity through the host RPC', async () => {
  const h = await setup()
  await expect(
    h.c.workflowGrant({ ...h.child, userId: 'other' }, h.admission),
  ).rejects.toThrow('Conversation not found')
  await h.db`DELETE FROM chat_memberships WHERE user_id=${h.child.userId}`
  const restored = await h.reconstruct()
  await expect(
    restored.reserveWorkflowOperation(h.child, h.admission, h.operation),
  ).rejects.toThrow('Conversation not found')
  expect(h.store.get(h.id)!.operations).toEqual([])
})
it('admits a running step once while later passes still check its result', async () => {
  const h = await setupDispatch()
  const run = await h.advance()
  await h.advance()
  await h.advance()
  expect(h.child.bindIdentity).toHaveBeenCalledTimes(1)
  expect(h.child.admitWorkflowRun).toHaveBeenCalledTimes(1)
  expect(h.child.admitWorkflowRun).toHaveBeenCalledWith(run.steps[0].admission)
  expect(h.child.workflowRunResult).toHaveBeenCalledTimes(2)
})
it('retries a rejected admission on the next pass', async () => {
  const h = await setupDispatch()
  h.child.admitWorkflowRun.mockRejectedValueOnce(new Error('child unavailable'))
  await expect(h.advance()).rejects.toThrow('child unavailable')
  await h.advance()
  await h.advance()
  expect(h.child.admitWorkflowRun).toHaveBeenCalledTimes(2)
})
it('readmits a running step once after the owner is rebuilt', async () => {
  const h = await setupDispatch()
  await h.advance()
  const restored = await h.reconstruct()
  await h.advance(restored)
  await h.advance(restored)
  expect(h.child.admitWorkflowRun).toHaveBeenCalledTimes(2)
})
it('republishes and readmits a step whose child row was deleted', async () => {
  const h = await setupDispatch()
  await h.advance()
  const [childId] = await h.childRows()
  await h.db`DELETE FROM chat_conversations WHERE id=${childId}`
  expect(await h.childRows()).toEqual([])
  await h.advance()
  expect(await h.childRows()).toEqual([childId])
  expect(h.child.admitWorkflowRun).toHaveBeenCalledTimes(2)
})
it('rejects a pass after membership is removed from an admitted run', async () => {
  const h = await setupDispatch()
  await h.advance()
  await h.db`DELETE FROM chat_memberships WHERE user_id=${h.owner.userId}`
  await expect(h.advance()).rejects.toThrow('Conversation not found')
  expect(h.child.admitWorkflowRun).toHaveBeenCalledTimes(1)
})
it('never admits a dispatched step of a cancelled run', async () => {
  const h = await setupDispatch()
  h.store.claim(h.id, 'read', crypto.randomUUID(), Date.now())
  h.store.cancel(h.id, 'user', Date.now())
  const run = await h.advance()
  expect(run.steps[0].status).toBe('cancelled')
  expect(h.child.revokeWorkflowRun).toHaveBeenCalledTimes(1)
  expect(h.child.admitWorkflowRun).not.toHaveBeenCalled()
})
