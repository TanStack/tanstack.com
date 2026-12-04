import assert from 'node:assert/strict'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'

// Opt in with a disposable local database that has the site baseline
// (harness-tests/postgres/site-baseline.sql) and every migration applied.
const databaseUrl = process.env.SOURCE_OAUTH_TEST_DATABASE_URL
const secret = 'source-oauth-test-secret'

test(
  'a source grant keeps its Source two-factor check through exchange, refresh and introspection',
  {
    skip: databaseUrl
      ? false
      : 'Set SOURCE_OAUTH_TEST_DATABASE_URL to a disposable local database',
  },
  async (t) => {
    assert.ok(databaseUrl)
    const url = new URL(databaseUrl)
    assert.ok(['postgres:', 'postgresql:'].includes(url.protocol))
    assert.ok(['localhost', '127.0.0.1'].includes(url.hostname))
    assert.equal(url.search, '')

    process.env.DATABASE_URL = databaseUrl
    process.env.TANSTACK_SOURCE_INTROSPECTION_SECRET = secret
    const { db, schema } = await import('../src/db/client')
    const { eq, sql } = await import('drizzle-orm')
    const oauth = await import('../src/auth/oauthClient.server')
    const { SOURCE_CALLBACK, SOURCE_CLIENT, SOURCE_RESOURCE } =
      await import('../src/auth/oauth-resources')
    const { sourceCheckRequest } =
      await import('../src/auth/source-two-factor.server')

    const userId = randomUUID()
    try {
      await db.execute(sql`INSERT INTO users (id) VALUES (${userId})`)

      const verifier = randomUUID() + randomUUID()
      const challenge = createHash('sha256')
        .update(verifier)
        .digest('base64url')
      const request = sourceCheckRequest(
        SOURCE_CLIENT,
        SOURCE_CALLBACK,
        challenge,
      )
      const binding = { clientId: SOURCE_CLIENT, resource: SOURCE_RESOURCE }

      const sourceCheck = (
        claims: Record<string, unknown> = {},
        key = secret,
      ) => {
        const payload = Buffer.from(
          JSON.stringify({
            v: 1,
            sub: userId,
            request,
            two_factor_at: 1_700_000_000,
            exp: Math.floor(Date.now() / 1000) + 600,
            ...claims,
          }),
        ).toString('base64url')
        const signature = createHmac('sha256', key)
          .update('tanstack-source-two-factor-check-v1.' + payload)
          .digest('base64url')
        return `${payload}.${signature}`
      }

      const issueCode = (check?: string) =>
        oauth.createAuthorizationCode({
          userId,
          clientId: SOURCE_CLIENT,
          redirectUri: SOURCE_CALLBACK,
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          scope: 'source',
          resource: SOURCE_RESOURCE,
          sourceCheck: check,
        })

      const storedCodeCheck = async () => {
        const rows = await db
          .select({ at: schema.oauthAuthorizationCodes.sourceTwoFactorAt })
          .from(schema.oauthAuthorizationCodes)
          .where(eq(schema.oauthAuthorizationCodes.userId, userId))
        assert.equal(rows.length, 1)
        return rows[0].at
      }

      const exchange = async (code: string) => {
        const result = await oauth.exchangeAuthorizationCode({
          code,
          codeVerifier: verifier,
          redirectUri: SOURCE_CALLBACK,
          clientId: SOURCE_CLIENT,
          resource: SOURCE_RESOURCE,
        })
        if (!result.success) throw new Error(result.error)
        return result
      }

      const rotate = async (refreshToken: string) => {
        const result = await oauth.refreshAccessToken(refreshToken, binding)
        if (!result.success || !result.refreshToken)
          throw new Error('refresh failed')
        return { accessToken: result.accessToken, refresh: result.refreshToken }
      }

      // The claim Source reads, or undefined when introspection leaves it out.
      const introspectedCheck = async (accessToken: string) => {
        const claims = await oauth.introspectSourceToken(accessToken)
        assert.equal(claims.active, true)
        return 'source_two_factor_at' in claims
          ? claims.source_two_factor_at
          : undefined
      }

      await t.test(
        'a verified check reaches the code, both tokens, every rotation and introspection',
        async () => {
          const code = await issueCode(sourceCheck())
          assert.equal(await storedCodeCheck(), 1_700_000_000)
          const tokens = await exchange(code)
          assert.equal(
            await introspectedCheck(tokens.accessToken),
            1_700_000_000,
          )

          const first = await rotate(tokens.refreshToken)
          assert.equal(
            await introspectedCheck(first.accessToken),
            1_700_000_000,
          )
          const second = await rotate(first.refresh)
          assert.equal(
            await introspectedCheck(second.accessToken),
            1_700_000_000,
          )
          const [refreshRow] = await db
            .select({ at: schema.oauthRefreshTokens.sourceTwoFactorAt })
            .from(schema.oauthRefreshTokens)
            .where(
              eq(
                schema.oauthRefreshTokens.tokenHash,
                createHash('sha256').update(second.refresh).digest('hex'),
              ),
            )
          assert.equal(refreshRow?.at, 1_700_000_000)
        },
      )

      await t.test(
        'a check for an account with two-factor off carries no claim',
        async () => {
          const code = await issueCode(sourceCheck({ two_factor_at: null }))
          assert.equal(await storedCodeCheck(), null)
          const tokens = await exchange(code)
          assert.equal(await introspectedCheck(tokens.accessToken), undefined)
        },
      )

      await t.test(
        'a grant without a check carries no claim after exchange and rotation',
        async () => {
          const code = await issueCode()
          assert.equal(await storedCodeCheck(), null)
          const tokens = await exchange(code)
          assert.equal(await introspectedCheck(tokens.accessToken), undefined)
          const rotated = await rotate(tokens.refreshToken)
          assert.equal(await introspectedCheck(rotated.accessToken), undefined)
        },
      )

      await t.test('a rejected check creates no code', async () => {
        const otherRequest = sourceCheckRequest(
          SOURCE_CLIENT,
          SOURCE_CALLBACK,
          createHash('sha256').update('other').digest('base64url'),
        )
        for (const rejected of [
          sourceCheck({}, 'wrong-secret'),
          sourceCheck({ sub: randomUUID() }),
          sourceCheck({ request: otherRequest }),
          sourceCheck({ exp: Math.floor(Date.now() / 1000) - 1 }),
          sourceCheck({ v: 2 }),
          'not-an-assertion',
        ])
          await assert.rejects(issueCode(rejected), /invalid_source_check/)
        const codes = await db
          .select()
          .from(schema.oauthAuthorizationCodes)
          .where(eq(schema.oauthAuthorizationCodes.userId, userId))
        assert.equal(codes.length, 0)
      })
    } finally {
      for (const table of [
        schema.oauthRefreshTokens,
        schema.oauthAccessTokens,
        schema.oauthAuthorizationCodes,
      ])
        await db.delete(table).where(eq(table.userId, userId))
      await db.execute(sql`DELETE FROM users WHERE id = ${userId}`)
      await db.$client.end()
    }
  },
)
