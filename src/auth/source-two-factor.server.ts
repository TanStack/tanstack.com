import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { getHostRuntimeEnv } from '~/server/runtime/host.server'
import { envFunctions } from '~/utils/env.functions'
import { SOURCE_RESOURCE } from './oauth-resources'

// TanStack Source two-factor check (protocol v1). Before tanstack.com grants a
// `source` token, Source can confirm that the person passed its two-factor
// sign-in. Source signs that answer with the secret both sites share.
const ASSERTION_CONTEXT = 'tanstack-source-two-factor-check-v1.'

/** The secret tanstack.com shares with TanStack Source. */
export async function sourceSharedSecret() {
  const host = await getHostRuntimeEnv()
  const runtimeSecret = host?.TANSTACK_SOURCE_INTROSPECTION_SECRET
  return typeof runtimeSecret === 'string'
    ? runtimeSecret
    : envFunctions.TANSTACK_SOURCE_INTROSPECTION_SECRET
}

/** R: binds a check to one authorize request. */
export function sourceCheckRequest(
  clientId: string,
  redirectUri: string,
  codeChallenge: string,
) {
  return createHash('sha256')
    .update(`${clientId}\n${redirectUri}\n${codeChallenge}`)
    .digest('base64url')
}

/** Verifies a `source_check` assertion `<P>.<SIG>` signed by Source. */
export function verifySourceCheck(
  assertion: string,
  secret: string | undefined,
  expected: { sub: string; request: string },
  now = Math.floor(Date.now() / 1000),
): { valid: true; twoFactorAt: number | null } | { valid: false } {
  const [payload, signature, extra] = assertion.split('.')
  if (!secret || !payload || !signature || extra !== undefined)
    return { valid: false }
  const expectedSignature = createHmac('sha256', secret)
    .update(ASSERTION_CONTEXT + payload)
    .digest('base64url')
  if (
    Buffer.byteLength(signature) !== Buffer.byteLength(expectedSignature) ||
    !timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
  )
    return { valid: false }
  let claims: unknown
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return { valid: false }
  }
  if (
    typeof claims !== 'object' ||
    claims === null ||
    !('v' in claims && claims.v === 1) ||
    !('sub' in claims && claims.sub === expected.sub) ||
    !('request' in claims && claims.request === expected.request) ||
    !('exp' in claims && typeof claims.exp === 'number' && claims.exp > now) ||
    !('two_factor_at' in claims)
  )
    return { valid: false }
  const twoFactorAt = claims.two_factor_at
  if (twoFactorAt === null) return { valid: true, twoFactorAt: null }
  if (typeof twoFactorAt === 'number' && Number.isSafeInteger(twoFactorAt))
    return { valid: true, twoFactorAt }
  return { valid: false }
}

/** Asks Source whether this person's account needs the check. Any failure means no. */
export async function sourceTwoFactorRequired(
  sub: string,
  githubId: string | null,
) {
  const secret = await sourceSharedSecret()
  if (!secret) return false
  const body = new URLSearchParams({ sub })
  if (githubId) body.set('github_id', githubId)
  try {
    const response = await fetch(
      new URL('/auth/tanstack/two-factor/required', SOURCE_RESOURCE),
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${secret}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(5000),
      },
    )
    if (!response.ok) return false
    const result: unknown = await response.json()
    return (
      typeof result === 'object' &&
      result !== null &&
      'required' in result &&
      result.required === true
    )
  } catch {
    return false
  }
}

/** The Source page that runs the check and returns to `returnUrl` with `source_check`. */
export function sourceCheckUrl(params: {
  sub: string
  githubId: string | null
  request: string
  returnUrl: string
}) {
  const url = new URL('/auth/tanstack/two-factor', SOURCE_RESOURCE)
  url.searchParams.set('sub', params.sub)
  if (params.githubId) url.searchParams.set('github_id', params.githubId)
  url.searchParams.set('request', params.request)
  url.searchParams.set('return', params.returnUrl)
  return url.toString()
}
