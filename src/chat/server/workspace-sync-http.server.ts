import { hasChatAccess } from '../access.server'
import { z } from 'zod'
import { getAuthService } from '~/auth/index.server'
import { getHostRuntimeEnv } from '~/server/runtime/host.server'
import { jsonError, jsonResponse } from '~/utils/api-boundary.server'
import {
  readWorkspacePolicy,
  WorkspacePolicyError,
} from '../workspace-policy.server'
import { workspaceStreamRequest } from './workspace-sync'
import { syncMembership } from './workspace-sync-projection'
import type { DefaultAuthEnv } from '@durable-streams/server-cloudflare'
import type { WorkspaceSync } from './workspace-sync-object'

type SyncEnvironment = DefaultAuthEnv & {
  WORKSPACE_SYNC: {
    getByName(
      id: string,
    ): Pick<WorkspaceSync, 'snapshot' | 'canRead' | 'publish'>
  }
}
function isSyncEnvironment(env: unknown): env is SyncEnvironment {
  return (
    typeof env === 'object' &&
    env !== null &&
    'WORKSPACE_SYNC' in env &&
    'STREAMS' in env
  )
}
// Only SSE control events: an offset and a cursor, never workspace data.
const keepAlive = /^(?:event: control\ndata:[^\n]*\n\n)+$/
function withoutCache(response: Response, body = response.body) {
  const result = new Response(body, response)
  result.headers.set('Cache-Control', 'no-store')
  return result
}
export async function handleWorkspaceSync(
  request: Request,
  operation: string,
): Promise<Response> {
  if (request.method !== 'GET') return jsonError('Method not allowed.', 405)
  if (!['snapshot', 'stream'].includes(operation))
    return jsonError('Not found.', 404)
  const auth = getAuthService()
  const user = await auth.getCurrentUser(request)
  if (!user) return jsonError('Sign in to continue.', 401)
  if (!(await hasChatAccess(user)))
    return jsonError('Chat access is unavailable.', 403)
  const url = new URL(request.url)
  const workspace = z
    .string()
    .min(1)
    .max(1000)
    .safeParse(url.searchParams.get('workspaceId'))
  if (!workspace.success || url.searchParams.getAll('workspaceId').length !== 1)
    return jsonError('Choose a workspace.', 400)
  try {
    await readWorkspacePolicy(workspace.data, user.userId)
    const env = await getHostRuntimeEnv()
    if (!isSyncEnvironment(env))
      return jsonError('Workspace sync is unavailable.', 503)
    const stub = env.WORKSPACE_SYNC.getByName(workspace.data)
    if (operation === 'snapshot') {
      const before = await syncMembership(workspace.data, user.userId)
      const snapshot = await stub.snapshot(workspace.data, user.userId)
      const after = await syncMembership(workspace.data, user.userId)
      return snapshot && before?.generation === after?.generation && after
        ? jsonResponse(snapshot)
        : jsonError('Workspace not found.', 403)
    }
    const generation = z
      .string()
      .uuid()
      .parse(url.searchParams.get('generation'))
    const offset = z
      .string()
      .min(1)
      .max(200)
      .parse(url.searchParams.get('offset'))
    const params = new URLSearchParams({ offset })
    const live = url.searchParams.get('live')
    if (live !== null)
      params.set('live', z.enum(['long-poll', 'sse']).parse(live))
    const cursor = url.searchParams.get('cursor')
    if (cursor) params.set('cursor', z.string().max(500).parse(cursor))
    const before = await syncMembership(workspace.data, user.userId)
    // Read the stream here and not through the sync object, or each open
    // stream would also keep that object awake.
    const read = () => workspaceStreamRequest(env, generation, {}, `?${params}`)
    let response = (await stub.canRead(workspace.data, user.userId, generation))
      ? await read()
      : new Response(null, { status: 409 })
    // The stream server ends an empty long poll after 2 seconds. Wait up to 8,
    // so that a quiet client repeats the access checks less often.
    for (
      let waits = 1;
      waits < 4 &&
      live === 'long-poll' &&
      response.status === 204 &&
      !response.headers.has('Stream-Closed');
      waits++
    )
      response = await read()
    // No data to protect. The next request checks access before it waits.
    if (response.status === 204) return withoutCache(response)
    const hasAccess = async () => {
      const fresh = await auth.getCurrentUser(request)
      const membership = await syncMembership(workspace.data, user.userId)
      return (
        fresh?.userId === user.userId &&
        membership &&
        before?.generation === membership.generation &&
        (await hasChatAccess(fresh))
      )
    }
    if (!(await hasAccess())) {
      await response.body?.cancel()
      return jsonError('Workspace access changed.', 403)
    }
    if (live !== 'sse' || !response.ok || !response.body)
      return withoutCache(response)
    // An SSE response outlives the check above, so check again before each
    // change. The client reconnects after a close and gets the access error.
    const decoder = new TextDecoder()
    return withoutCache(
      response,
      response.body.pipeThrough(
        new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
          async transform(chunk, controller) {
            if (keepAlive.test(decoder.decode(chunk)) || (await hasAccess()))
              controller.enqueue(chunk)
            else controller.terminate()
          },
        }),
      ),
    )
  } catch (error) {
    if (error instanceof WorkspacePolicyError)
      return jsonError(error.message, error.status)
    if (error instanceof z.ZodError)
      return jsonError('Choose a valid stream cursor.', 400)
    throw error
  }
}
