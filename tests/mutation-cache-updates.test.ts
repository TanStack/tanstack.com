import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// Each factory holds the mutation of one call site. Server functions are stubbed so a
// test can hold a call open (to read the optimistic cache), then resolve or
// reject it (to read the settled or rolled-back cache).
test('mutation options update, roll back, and invalidate the query cache', async () => {
  const root = resolve(import.meta.dirname, '..')
  const directory = await mkdtemp(join(tmpdir(), 'mutation-cache-'))
  try {
    const result = await build({
      stdin: {
        resolveDir: root,
        contents: `
          import assert from 'node:assert/strict'
          import { MutationObserver, QueryClient } from '@tanstack/react-query'
          import { showcasesMutations, showcasesQueries } from './src/queries/showcases'
          import { docFeedbackMutations, docFeedbackQueries } from './src/queries/docFeedback'
          import { server } from 'server-functions'

          function setup() {
            return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
          }

          // Runs mutation options the way useMutation does, without rendering.
          function observe(client, options) {
            const observer = new MutationObserver(client, options)
            return { mutateAsync: (variables) => observer.mutate(variables) }
          }

          function isInvalidated(client, queryKey) {
            return client.getQueryState(queryKey).isInvalidated
          }

          // A query outside every prefix used below, to prove invalidation stays scoped.
          const outsideKey = docFeedbackQueries.page({ pagePath: 'overview', libraryVersion: 'latest' }).queryKey

          // new vote adds the value, voting the same value again removes it,
          // and switching sides moves the score by twice the value.
          const voteCases = [
            { name: 'new vote', current: undefined, value: 1, delta: 1, votes: [{ showcaseId: 'a', value: 1 }] },
            { name: 'toggle off', current: 1, value: 1, delta: -1, votes: [] },
            { name: 'switch', current: -1, value: 1, delta: 2, votes: [{ showcaseId: 'a', value: 1 }] },
          ]

          // listQuery holds showcase 'a' with score 10; votesKey holds my votes.
          async function checkVote({ label, listQuery, listData, scoreOf, votesKey, mutationOptionsFor }) {
            for (const c of voteCases) {
              for (const outcome of ['resolve', 'reject']) {
                const name = label + ' ' + c.name + ' (' + outcome + ')'
                const client = setup()
                const previousVotes = { votes: c.current ? [{ showcaseId: 'a', value: c.current }] : [] }
                client.setQueryData(listQuery.queryKey, listData)
                client.setQueryData(votesKey, previousVotes)
                client.setQueryData(outsideKey, { userFeedback: [] })
                const vote = observe(client, mutationOptionsFor(c.current))

                const call = server.hold('voteShowcase')
                const pending = vote.mutateAsync({ showcaseId: 'a', value: c.value })
                assert.deepEqual(await call.input, { data: { showcaseId: 'a', value: c.value } })
                assert.equal(scoreOf(client.getQueryData(listQuery.queryKey)), 10 + c.delta, name + ': optimistic score')
                assert.deepEqual(client.getQueryData(votesKey).votes, c.votes, name + ': optimistic votes')

                if (outcome === 'resolve') {
                  call.resolve({ success: true })
                  await pending
                } else {
                  call.reject(new Error('vote failed'))
                  await assert.rejects(pending, /vote failed/)
                  assert.equal(scoreOf(client.getQueryData(listQuery.queryKey)), 10, name + ': score rolled back')
                  assert.deepEqual(client.getQueryData(votesKey), previousVotes, name + ': votes rolled back')
                }
                assert.equal(isInvalidated(client, listQuery.queryKey), true, name + ': showcase query invalidated')
                assert.equal(isInvalidated(client, votesKey), true, name + ': votes invalidated')
                assert.equal(isInvalidated(client, outsideKey), false, name + ': other queries untouched')
                client.clear()
              }
            }
          }

          const showcaseIds = ['a', 'b']
          const list = { showcases: [{ showcase: { id: 'a', voteScore: 10 } }, { showcase: { id: 'b', voteScore: 3 } }] }
          const listScore = (data) => data.showcases[0].showcase.voteScore
          const toVotesMap = (current) => new Map(current ? [['a', current]] : [])

          async function galleryVote() {
            const approvedQuery = showcasesQueries.approved({ pagination: { page: 1, pageSize: 24 }, filters: { placement: 'showcase' } })
            await checkVote({
              label: 'ShowcaseGallery',
              listQuery: approvedQuery,
              listData: list,
              scoreOf: listScore,
              votesKey: showcasesQueries.myVotes(showcaseIds).queryKey,
              mutationOptionsFor: (current) => showcasesMutations.galleryVote({ approvedQuery, showcaseIds, votesMap: toVotesMap(current) }),
            })
          }

          async function sectionVote() {
            for (const queryOptions of [showcasesQueries.featured({ limit: 6 }), showcasesQueries.byLibrary({ libraryId: 'query', limit: 6 })]) {
              await checkVote({
                label: 'ShowcaseSection ' + queryOptions.queryKey[1],
                listQuery: queryOptions,
                listData: list,
                scoreOf: listScore,
                votesKey: showcasesQueries.myVotes(showcaseIds).queryKey,
                mutationOptionsFor: (current) => showcasesMutations.sectionVote({ queryOptions, showcaseIds, votesMap: toVotesMap(current) }),
              })
            }
          }

          async function detailVote() {
            await checkVote({
              label: 'ShowcaseDetail',
              listQuery: showcasesQueries.detail('a'),
              listData: { showcase: { id: 'a', voteScore: 10 } },
              scoreOf: (data) => data.showcase.voteScore,
              votesKey: showcasesQueries.myVotes(['a']).queryKey,
              mutationOptionsFor: (current) => showcasesMutations.detailVote({ showcaseId: 'a', currentUserVote: current ?? null }),
            })
          }


          // Notes are cached by the docs page (userFeedback) and by /account/notes (feedback).
          const pageKey = docFeedbackQueries.page({ pagePath: 'overview', libraryVersion: 'latest' }).queryKey
          const userKey = docFeedbackQueries.user({ pagination: { page: 1, pageSize: 20 } }).queryKey
          const showcaseKey = showcasesQueries.featured({ limit: 6 }).queryKey
          const note = { id: 'n1', type: 'note', content: 'before', isCollapsed: false }
          const other = { id: 'n2', type: 'note', content: 'other', isCollapsed: false }

          // update stamps updatedAt with the current time, so it is left out of comparisons.
          const withoutUpdatedAt = (notes) => notes.map(({ updatedAt, ...rest }) => rest)

          // Runs one note mutation against both caches and checks every outcome.
          async function checkNoteMutation({ label, serverFunction, input, mutationOptionsFor, expectNotes, onSuccessCalls, onErrorCalls }) {
            for (const outcome of ['resolve', 'reject']) {
              const name = label + ' (' + outcome + ')'
              const client = setup()
              const page = { userFeedback: [note, other], detachedFeedback: [], isModerator: false }
              const user = { feedback: [note, other] }
              client.setQueryData(pageKey, page)
              client.setQueryData(userKey, user)
              client.setQueryData(showcaseKey, { showcases: [] })
              const events = []
              const mutation = observe(client, mutationOptionsFor(events))

              const call = server.hold(serverFunction)
              const pending = mutation.mutateAsync(input)
              assert.deepEqual(await call.input, input, name + ': server input')
              assert.deepEqual(withoutUpdatedAt(client.getQueryData(pageKey).userFeedback), expectNotes, name + ': optimistic docs page')
              assert.deepEqual(withoutUpdatedAt(client.getQueryData(userKey).feedback), expectNotes, name + ': optimistic account notes')

              if (outcome === 'resolve') {
                call.resolve({ success: true })
                await pending
                assert.deepEqual(events, onSuccessCalls, name + ': success callback')
              } else {
                call.reject(new Error('save failed'))
                await assert.rejects(pending, /save failed/)
                assert.deepEqual(client.getQueryData(pageKey), page, name + ': docs page rolled back')
                assert.deepEqual(client.getQueryData(userKey), user, name + ': account notes rolled back')
                assert.deepEqual(events, onErrorCalls, name + ': error callback')
              }
              assert.equal(isInvalidated(client, pageKey), true, name + ': docs page invalidated')
              assert.equal(isInvalidated(client, userKey), true, name + ': account notes invalidated')
              assert.equal(isInvalidated(client, showcaseKey), false, name + ': other queries untouched')
              client.clear()
            }
          }

          async function docFeedbackNote() {
            const onError = (events) => (error) => events.push('error: ' + error.message)
            await checkNoteMutation({
              label: 'DocFeedbackNote delete',
              serverFunction: 'deleteDocFeedback',
              input: { data: { feedbackId: 'n1' } },
              mutationOptionsFor: (events) => docFeedbackMutations.delete({ noteId: 'n1', onError: onError(events) }),
              expectNotes: [other],
              onSuccessCalls: [],
              onErrorCalls: ['error: save failed'],
            })
            await checkNoteMutation({
              label: 'DocFeedbackNote update',
              serverFunction: 'updateDocFeedback',
              input: { data: { feedbackId: 'n1', content: 'after' } },
              mutationOptionsFor: (events) => docFeedbackMutations.update({ noteId: 'n1', onSuccess: () => events.push('success'), onError: onError(events) }),
              expectNotes: [{ ...note, content: 'after' }, other],
              onSuccessCalls: ['success'],
              onErrorCalls: ['error: save failed'],
            })
            await checkNoteMutation({
              label: 'DocFeedbackNote collapse',
              serverFunction: 'updateDocFeedbackCollapsed',
              input: { data: { feedbackId: 'n1', isCollapsed: true } },
              mutationOptionsFor: () => docFeedbackMutations.updateCollapsed({ noteId: 'n1' }),
              expectNotes: [{ ...note, isCollapsed: true }, other],
              onSuccessCalls: [],
              onErrorCalls: [],
            })
          }

          async function docFeedbackCreate() {
            const input = { data: { type: 'note', content: 'new note', pagePath: 'overview', libraryId: 'query', libraryVersion: 'latest', blockSelector: 'p:nth-of-type(1)' } }
            for (const outcome of ['resolve', 'reject']) {
              const name = 'DocFeedbackProvider create (' + outcome + ')'
              const client = setup()
              const page = { userFeedback: [other], detachedFeedback: [], isModerator: false }
              client.setQueryData(pageKey, page)
              client.setQueryData(showcaseKey, { showcases: [] })
              const events = []
              const create = observe(client, docFeedbackMutations.create({
                onSuccess: () => events.push('success'),
                onError: (error) => events.push('error: ' + error.message),
              }))

              const call = server.hold('createDocFeedback')
              const pending = create.mutateAsync(input)
              assert.deepEqual(await call.input, input, name + ': server input')
              const [optimistic, ...rest] = client.getQueryData(pageKey).userFeedback
              assert.match(optimistic.id, /^temp-/, name + ': optimistic note id')
              assert.equal(optimistic.content, 'new note', name + ': optimistic note content')
              assert.deepEqual(rest, [other], name + ': existing notes kept')

              if (outcome === 'resolve') {
                call.resolve({ id: 'n3' })
                await pending
                assert.deepEqual(events, ['success'], name + ': success callback')
              } else {
                call.reject(new Error('save failed'))
                await assert.rejects(pending, /save failed/)
                assert.deepEqual(client.getQueryData(pageKey), page, name + ': docs page rolled back')
                assert.deepEqual(events, ['error: save failed'], name + ': error callback')
              }
              assert.equal(isInvalidated(client, pageKey), true, name + ': docs page invalidated')
              assert.equal(isInvalidated(client, showcaseKey), false, name + ': other queries untouched')
              client.clear()
            }
          }

          async function deleteMyShowcase() {
            const mineKey = showcasesQueries.mineList({ pagination: { page: 1, pageSize: 20 } }).queryKey
            const approvedKey = showcasesQueries.approved({ pagination: { page: 1, pageSize: 24 } }).queryKey
            for (const outcome of ['resolve', 'reject']) {
              const name = 'account/submissions delete (' + outcome + ')'
              const client = setup()
              client.setQueryData(mineKey, { showcases: [] })
              client.setQueryData(approvedKey, { showcases: [] })
              const events = []
              const remove = observe(client, showcasesMutations.delete({
                onSuccess: () => events.push('success'),
                onError: (error) => events.push('error: ' + error.message),
              }))

              const call = server.hold('deleteShowcase')
              const pending = remove.mutateAsync({ data: { showcaseId: 'a' } })
              assert.deepEqual(await call.input, { data: { showcaseId: 'a' } }, name + ': server input')
              if (outcome === 'resolve') {
                call.resolve({ success: true })
                await pending
                assert.deepEqual(events, ['success'], name + ': success callback')
                assert.equal(isInvalidated(client, mineKey), true, name + ': my submissions invalidated')
              } else {
                call.reject(new Error('delete failed'))
                await assert.rejects(pending, /delete failed/)
                assert.deepEqual(events, ['error: delete failed'], name + ': error callback')
                assert.equal(isInvalidated(client, mineKey), false, name + ': nothing invalidated on failure')
              }
              assert.equal(isInvalidated(client, approvedKey), false, name + ': public showcases untouched')
              client.clear()
            }
          }

          export async function verify() {
            await galleryVote()
            await sectionVote()
            await detailVote()
            await docFeedbackNote()
            await docFeedbackCreate()
            await deleteMyShowcase()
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
                filter: /(showcase|docFeedback)\.functions$|^server-functions$/,
              },
              () => ({ path: 'server-functions', namespace: 'fixture' }),
            )
            builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
              contents: `
                const held = new Map()
                export const server = {
                  // Holds the next call of a server function until the test settles it.
                  hold(name) {
                    const input = Promise.withResolvers()
                    const output = Promise.withResolvers()
                    held.set(name, { input, output })
                    return { input: input.promise, resolve: output.resolve, reject: output.reject }
                  },
                }
                function stub(name) {
                  return (input) => {
                    const call = held.get(name)
                    if (!call) throw new Error(name + ' was called without server.hold')
                    held.delete(name)
                    call.input.resolve(input)
                    return call.output.promise
                  }
                }
                export const voteShowcase = stub('voteShowcase')
                export const adminDeleteShowcase = stub('adminDeleteShowcase')
                export const deleteShowcase = stub('deleteShowcase')
                export const setShowcaseFeatured = stub('setShowcaseFeatured')
                export const getApprovedShowcases = stub('getApprovedShowcases')
                export const getFeaturedShowcases = stub('getFeaturedShowcases')
                export const getMyShowcases = stub('getMyShowcases')
                export const getMyShowcaseVotes = stub('getMyShowcaseVotes')
                export const getRelatedShowcases = stub('getRelatedShowcases')
                export const getShowcase = stub('getShowcase')
                export const getShowcasesByLibrary = stub('getShowcasesByLibrary')
                export const listShowcasesForModeration = stub('listShowcasesForModeration')
                export const createDocFeedback = stub('createDocFeedback')
                export const deleteDocFeedback = stub('deleteDocFeedback')
                export const updateDocFeedback = stub('updateDocFeedback')
                export const updateDocFeedbackCollapsed = stub('updateDocFeedbackCollapsed')
                export const moderateDocFeedback = stub('moderateDocFeedback')
                export const getDocFeedbackForPage = stub('getDocFeedbackForPage')
                export const getDocFeedbackLeaderboard = stub('getDocFeedbackLeaderboard')
                export const getUserDocFeedback = stub('getUserDocFeedback')
                export const listDocFeedbackForModeration = stub('listDocFeedbackForModeration')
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
