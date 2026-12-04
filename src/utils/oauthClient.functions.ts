import { authorizationGrant } from '~/auth/oauth-resources'
import { createServerFn } from '@tanstack/react-start'
import * as v from 'valibot'
import { requireAuth, getCurrentUser } from './auth.functions'
import {
  listConnectedApps as listConnectedAppsService,
  revokeTokensForClient,
  createAuthorizationCode as createAuthorizationCodeService,
  validateRedirectUri as validateRedirectUriService,
  authorizationClientName,
  verifiedGitHubIdentity,
} from '~/auth/oauthClient.server'
import {
  sourceCheckRequest,
  sourceCheckUrl,
  sourceSharedSecret,
  sourceTwoFactorRequired,
  verifySourceCheck,
} from '~/auth/source-two-factor.server'

/**
 * List the current user's connected OAuth apps
 */
export const listConnectedApps = createServerFn({ method: 'POST' }).handler(
  async () => {
    const user = await requireAuth()

    const apps = await listConnectedAppsService(user.userId)

    return apps.map((app) => ({
      clientId: app.clientId,
      clientName: app.clientName,
      createdAt: app.createdAt,
      lastUsedAt: app.lastUsedAt,
    }))
  },
)

/**
 * Revoke access for a connected OAuth app
 */
export const revokeConnectedApp = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      clientId: v.string(),
    }),
  )
  .handler(async ({ data }) => {
    const user = await requireAuth()

    await revokeTokensForClient(user.userId, data.clientId)

    return { success: true }
  })

/**
 * Create an OAuth authorization code
 */
export const createAuthorizationCode = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      clientId: v.string(),
      redirectUri: v.string(),
      codeChallenge: v.string(),
      codeChallengeMethod: v.optional(v.string()),
      scope: v.optional(v.string()),
      resource: v.optional(v.string()),
      sourceCheck: v.optional(v.pipe(v.string(), v.maxLength(4096))),
    }),
  )
  .handler(async ({ data }) => {
    const user = await getCurrentUser()

    if (!user) {
      throw new Error('Not authenticated')
    }

    // Validate redirect URI
    if (!validateRedirectUriService(data.redirectUri)) {
      throw new Error('Invalid redirect URI')
    }

    const code = await createAuthorizationCodeService({
      userId: user.userId,
      clientId: data.clientId,
      redirectUri: data.redirectUri,
      codeChallenge: data.codeChallenge,
      codeChallengeMethod: data.codeChallengeMethod || 'S256',
      scope: data.scope,
      resource: data.resource,
      sourceCheck: data.sourceCheck,
    })

    return { code }
  })

/**
 * Null when TanStack Source does not ask for its two-factor check before a
 * `source` grant; otherwise whether `sourceCheck` is a valid answer for this
 * request, and the Source URL that runs the check
 */
export const checkSourceTwoFactor = createServerFn({ method: 'POST' })
  .validator(
    v.object({
      clientId: v.string(),
      redirectUri: v.string(),
      codeChallenge: v.string(),
      returnUrl: v.string(),
      sourceCheck: v.optional(v.pipe(v.string(), v.maxLength(4096))),
    }),
  )
  .handler(async ({ data }) => {
    const user = await requireAuth()
    const githubId = await verifiedGitHubIdentity(user.userId)
    if (!(await sourceTwoFactorRequired(user.userId, githubId))) return null

    const request = sourceCheckRequest(
      data.clientId,
      data.redirectUri,
      data.codeChallenge,
    )
    const confirmed =
      !!data.sourceCheck &&
      verifySourceCheck(data.sourceCheck, await sourceSharedSecret(), {
        sub: user.userId,
        request,
      }).valid
    return {
      confirmed,
      checkUrl: sourceCheckUrl({
        sub: user.userId,
        githubId,
        request,
        returnUrl: data.returnUrl,
      }),
    }
  })

export const validateAuthorizationRequest = createServerFn({ method: 'GET' })
  .validator(
    v.object({
      clientId: v.string(),
      redirectUri: v.string(),
      resource: v.optional(v.string()),
      scope: v.optional(v.string()),
    }),
  )
  .handler(async ({ data }) => {
    try {
      const grant = authorizationGrant(data.resource, data.scope)
      const clientName = await authorizationClientName(
        data.clientId,
        data.redirectUri,
      )
      return { valid: true, clientName, scope: grant.scope }
    } catch {
      return { valid: false, clientName: '', scope: '' }
    }
  })
