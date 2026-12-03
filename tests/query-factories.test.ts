import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Mutation call sites cancel, roll back, and invalidate by key prefix
// (e.g. `showcasesQueries.all()`), so every query they touch must stay under
// the prefix they pass. Server functions are stubbed so only the factories run.
test('query factories keep keys under the prefixes mutation call sites invalidate', async () => {
  const root = resolve(import.meta.dirname, '..')
  const directory = await mkdtemp(join(tmpdir(), 'query-factories-'))
  try {
    const result = await build({
      stdin: {
        resolveDir: root,
        contents: `
          import assert from 'node:assert/strict'
          import { QueryClient } from '@tanstack/react-query'
          import { showcasesQueries } from './src/queries/showcases'
          import { docFeedbackQueries } from './src/queries/docFeedback'
          import { statsQueries } from './src/queries/stats'

          const pagination = { page: 1, pageSize: 20 }
          const library = { id: 'query', npmPackageNames: ['@tanstack/query-core'], repo: 'tanstack/query', frameworks: ['react'] }

          function invalidated(prefix, keys) {
            const client = new QueryClient()
            for (const key of keys) client.setQueryData(key, {})
            client.invalidateQueries({ queryKey: prefix, refetchType: 'none' })
            const states = keys.map((key) => client.getQueryState(key).isInvalidated)
            client.clear()
            return states
          }

          export async function verify() {
            const showcaseKeys = {
              mineList: showcasesQueries.mineList({ pagination }).queryKey,
              approved: showcasesQueries.approved({ pagination }).queryKey,
              byLibrary: showcasesQueries.byLibrary({ libraryId: 'query' }).queryKey,
              featured: showcasesQueries.featured({}).queryKey,
              moderation: showcasesQueries.moderation({ pagination }).queryKey,
              detail: showcasesQueries.detail('showcase-1').queryKey,
              myVotes: showcasesQueries.myVotes(['showcase-1']).queryKey,
              related: showcasesQueries.related({ showcaseId: 'showcase-1', libraries: ['query'] }).queryKey,
            }
            assert.deepEqual(
              invalidated(showcasesQueries.all(), Object.values(showcaseKeys)),
              Object.values(showcaseKeys).map(() => true),
              'showcasesQueries.all() must cover every showcase query',
            )
            assert.deepEqual(
              invalidated(showcasesQueries.mine(), [showcaseKeys.mineList, showcaseKeys.approved]),
              [true, false],
              'showcasesQueries.mine() must cover only the signed-in user submissions',
            )

            const feedbackKeys = {
              user: docFeedbackQueries.user({ pagination }).queryKey,
              moderation: docFeedbackQueries.moderation({ pagination }).queryKey,
              leaderboard: docFeedbackQueries.leaderboard({ pagination }).queryKey,
              page: docFeedbackQueries.page({ pagePath: 'framework/react/overview', libraryVersion: 'latest' }).queryKey,
            }
            assert.deepEqual(
              invalidated(docFeedbackQueries.all(), Object.values(feedbackKeys)),
              Object.values(feedbackKeys).map(() => true),
              'docFeedbackQueries.all() must cover every feedback query',
            )
            assert.deepEqual(
              invalidated(docFeedbackQueries.moderations(), [feedbackKeys.moderation, feedbackKeys.page]),
              [true, false],
              'docFeedbackQueries.moderations() must cover only moderation lists',
            )

            const homepage = statsQueries.homepageNpmSummary().queryKey
            assert.deepEqual(
              invalidated(statsQueries.oss(), [
                statsQueries.ossSummary().queryKey,
                statsQueries.ossSummary({ library }).queryKey,
                homepage,
              ]),
              [true, true, false],
              'statsQueries.oss() must cover every OSS summary',
            )
            assert.deepEqual(invalidated(homepage, [homepage]), [true])
          }
        `,
      },
      bundle: true,
      platform: 'node',
      format: 'esm',
      banner: {
        js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
      },
      write: false,
      alias: { '~': join(root, 'src') },
      plugins: [
        {
          name: 'server-function-boundary',
          setup(builder) {
            builder.onResolve(
              {
                filter: /(showcase|docFeedback|stats-queries)\.functions$/,
              },
              () => ({ path: 'server-functions', namespace: 'fixture' }),
            )
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
              contents: `
                const unused = async () => { throw new Error('not called in this test') }
                export const voteShowcase = unused
                export const adminDeleteShowcase = unused
                export const deleteShowcase = unused
                export const getApprovedShowcases = unused
                export const getFeaturedShowcases = unused
                export const getMyShowcases = unused
                export const getMyShowcaseVotes = unused
                export const getRelatedShowcases = unused
                export const getShowcase = unused
                export const getShowcasesByLibrary = unused
                export const listShowcasesForModeration = unused
                export const setShowcaseFeatured = unused
                export const createDocFeedback = unused
                export const deleteDocFeedback = unused
                export const getDocFeedbackForPage = unused
                export const getDocFeedbackLeaderboard = unused
                export const getUserDocFeedback = unused
                export const listDocFeedbackForModeration = unused
                export const moderateDocFeedback = unused
                export const updateDocFeedback = unused
                export const updateDocFeedbackCollapsed = unused
                export const fetchRecentDownloadStats = unused
                export const getHomepageNpmStatsSummary = unused
                export const getOSSStats = unused
              `,
            }))
          },
        },
      ],
    })
    const file = join(directory, 'fixture.mjs')
    await writeFile(file, result.outputFiles[0].text)
    const fixture = await import(pathToFileURL(file).href)
    await fixture.verify()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
