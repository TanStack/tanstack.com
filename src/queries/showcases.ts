import { mutationOptions, queryOptions } from '@tanstack/react-query'
import {
  adminDeleteShowcase,
  deleteShowcase,
  getApprovedShowcases,
  getFeaturedShowcases,
  getMyShowcases,
  getMyShowcaseVotes,
  getRelatedShowcases,
  getShowcase,
  getShowcasesByLibrary,
  listShowcasesForModeration,
  setShowcaseFeatured,
  voteShowcase,
} from '~/utils/showcase.functions'
import type { ShowcaseStatus, ShowcaseUseCase } from '~/db/types'

export interface ShowcasePagination {
  page: number
  pageSize: number
}

export interface ShowcaseFilters {
  placement?: import('~/db/types').ShowcasePlacement
  status?: ShowcaseStatus[]
  libraryId?: string[]
  useCases?: ShowcaseUseCase[]
  userId?: string
  isFeatured?: boolean
  featured?: boolean
}

export const showcasesQueries = {
  all: () => ['showcases'],
  mine: () => [...showcasesQueries.all(), 'mine'],
  mineList: (params: { pagination: ShowcasePagination }) =>
    queryOptions({
      queryKey: [...showcasesQueries.mine(), params],
      queryFn: () => getMyShowcases({ data: params }),
    }),
  approved: (params: {
    pagination: ShowcasePagination
    filters?: {
      placement?: 'showcase' | 'community'
      libraryIds?: string[]
      useCases?: ShowcaseUseCase[]
      featured?: boolean
      hasSourceCode?: boolean
      q?: string
    }
  }) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'approved', params],
      queryFn: () => getApprovedShowcases({ data: params }),
    }),
  byLibrary: (params: { libraryId: string; limit?: number }) =>
    queryOptions({
      queryKey: [
        ...showcasesQueries.all(),
        'library',
        params.libraryId,
        params.limit,
      ],
      queryFn: () =>
        getShowcasesByLibrary({
          data: { libraryId: params.libraryId, limit: params.limit ?? 6 },
        }),
    }),
  featured: (params: { limit?: number }) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'featured', params.limit],
      queryFn: () =>
        getFeaturedShowcases({ data: { limit: params.limit ?? 6 } }),
    }),
  moderation: (params: {
    pagination: ShowcasePagination
    filters?: ShowcaseFilters
  }) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'moderation', params],
      queryFn: () => listShowcasesForModeration({ data: params }),
      staleTime: 0,
    }),
  detail: (showcaseId: string) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'detail', showcaseId],
      queryFn: () => getShowcase({ data: { showcaseId } }),
    }),
  myVotes: (showcaseIds: string[]) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'votes', 'mine', showcaseIds],
      queryFn: () => getMyShowcaseVotes({ data: { showcaseIds } }),
      enabled: showcaseIds.length > 0,
    }),
  related: (params: {
    showcaseId: string
    libraries: string[]
    limit?: number
  }) =>
    queryOptions({
      queryKey: [...showcasesQueries.all(), 'related', params.showcaseId],
      queryFn: () =>
        getRelatedShowcases({
          data: {
            showcaseId: params.showcaseId,
            libraries: params.libraries,
            limit: params.limit ?? 4,
          },
        }),
      enabled: params.libraries.length > 0,
    }),
}

export const showcasesMutations = {
  vote: () =>
    mutationOptions({
      mutationFn: (params: { showcaseId: string; value: 1 | -1 }) =>
        voteShowcase({ data: params }),
    }),
  galleryVote: ({
    approvedQuery,
    showcaseIds,
    votesMap,
  }: {
    approvedQuery: ReturnType<typeof showcasesQueries.approved>
    showcaseIds: string[]
    votesMap: Map<string, 1 | -1>
  }) =>
    mutationOptions({
      mutationFn: (params: { showcaseId: string; value: 1 | -1 }) =>
        voteShowcase({ data: params }),
      onMutate: async ({ showcaseId, value }, { client }) => {
        // Cancel outgoing refetches
        await client.cancelQueries({ queryKey: showcasesQueries.all() })

        // Snapshot previous values
        const previousShowcases = client.getQueryData(approvedQuery.queryKey)
        const previousVotes = client.getQueryData(
          showcasesQueries.myVotes(showcaseIds).queryKey,
        )

        // Optimistically update votes
        client.setQueryData(
          showcasesQueries.myVotes(showcaseIds).queryKey,
          (old) => {
            if (!old) return { votes: [{ showcaseId, value }] }
            const existingVote = old.votes.find(
              (v) => v.showcaseId === showcaseId,
            )
            if (existingVote) {
              if (existingVote.value === value) {
                // Toggle off
                return {
                  votes: old.votes.filter((v) => v.showcaseId !== showcaseId),
                }
              } else {
                // Change vote
                return {
                  votes: old.votes.map((v) =>
                    v.showcaseId === showcaseId ? { ...v, value } : v,
                  ),
                }
              }
            } else {
              // New vote
              return { votes: [...old.votes, { showcaseId, value }] }
            }
          },
        )

        // Optimistically update showcase score
        client.setQueryData(approvedQuery.queryKey, (old) => {
          if (!old) return old
          const currentVote = votesMap.get(showcaseId)
          return {
            ...old,
            showcases: old.showcases.map((s) => {
              if (s.showcase.id !== showcaseId) return s
              let scoreDelta: number = value
              if (currentVote === value) {
                // Toggling off
                scoreDelta = -value
              } else if (currentVote) {
                // Changing vote
                scoreDelta = value * 2
              }
              return {
                ...s,
                showcase: {
                  ...s.showcase,
                  voteScore: s.showcase.voteScore + scoreDelta,
                },
              }
            }),
          }
        })

        return { previousShowcases, previousVotes }
      },
      onError: (_err, _vars, context, { client }) => {
        // Rollback on error
        if (context?.previousShowcases) {
          client.setQueryData(approvedQuery.queryKey, context.previousShowcases)
        }
        if (context?.previousVotes) {
          client.setQueryData(
            showcasesQueries.myVotes(showcaseIds).queryKey,
            context.previousVotes,
          )
        }
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        // Refetch to sync with server
        client.invalidateQueries({ queryKey: showcasesQueries.all() })
      },
    }),
  sectionVote: ({
    queryOptions,
    showcaseIds,
    votesMap,
  }: {
    queryOptions:
      | ReturnType<typeof showcasesQueries.byLibrary>
      | ReturnType<typeof showcasesQueries.featured>
    showcaseIds: string[]
    votesMap: Map<string, 1 | -1>
  }) =>
    mutationOptions({
      mutationFn: (params: { showcaseId: string; value: 1 | -1 }) =>
        voteShowcase({ data: params }),
      onMutate: async ({ showcaseId, value }, { client }) => {
        await client.cancelQueries({ queryKey: showcasesQueries.all() })

        const previousShowcases = client.getQueryData(queryOptions.queryKey)
        const previousVotes = client.getQueryData(
          showcasesQueries.myVotes(showcaseIds).queryKey,
        )

        // Optimistically update votes
        client.setQueryData(
          showcasesQueries.myVotes(showcaseIds).queryKey,
          (old) => {
            if (!old) return { votes: [{ showcaseId, value }] }
            const existingVote = old.votes.find(
              (v) => v.showcaseId === showcaseId,
            )
            if (existingVote) {
              if (existingVote.value === value) {
                return {
                  votes: old.votes.filter((v) => v.showcaseId !== showcaseId),
                }
              } else {
                return {
                  votes: old.votes.map((v) =>
                    v.showcaseId === showcaseId ? { ...v, value } : v,
                  ),
                }
              }
            } else {
              return { votes: [...old.votes, { showcaseId, value }] }
            }
          },
        )

        // Optimistically update showcase score
        client.setQueryData(queryOptions.queryKey, (old) => {
          if (!old) return old
          const currentVote = votesMap.get(showcaseId)
          return {
            ...old,
            showcases: old.showcases.map((s) => {
              if (s.showcase.id !== showcaseId) return s
              let scoreDelta: number = value
              if (currentVote === value) {
                scoreDelta = -value
              } else if (currentVote) {
                scoreDelta = value * 2
              }
              return {
                ...s,
                showcase: {
                  ...s.showcase,
                  voteScore: s.showcase.voteScore + scoreDelta,
                },
              }
            }),
          }
        })

        return { previousShowcases, previousVotes }
      },
      onError: (_err, _vars, context, { client }) => {
        if (context?.previousShowcases) {
          client.setQueryData(queryOptions.queryKey, context.previousShowcases)
        }
        if (context?.previousVotes) {
          client.setQueryData(
            showcasesQueries.myVotes(showcaseIds).queryKey,
            context.previousVotes,
          )
        }
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: showcasesQueries.all() })
      },
    }),
  detailVote: ({
    showcaseId,
    currentUserVote,
  }: {
    showcaseId: string
    currentUserVote: 1 | -1 | null
  }) =>
    mutationOptions({
      mutationFn: (params: { showcaseId: string; value: 1 | -1 }) =>
        voteShowcase({ data: params }),
      onMutate: async ({ showcaseId: voteShowcaseId, value }, { client }) => {
        await client.cancelQueries({ queryKey: showcasesQueries.all() })

        const previousShowcase = client.getQueryData(
          showcasesQueries.detail(showcaseId).queryKey,
        )
        const previousVotes = client.getQueryData(
          showcasesQueries.myVotes([showcaseId]).queryKey,
        )

        // Optimistically update the vote
        client.setQueryData(
          showcasesQueries.myVotes([showcaseId]).queryKey,
          (old) => {
            if (!old) return { votes: [{ showcaseId: voteShowcaseId, value }] }
            const existingVote = old.votes.find(
              (v) => v.showcaseId === voteShowcaseId,
            )
            if (existingVote) {
              if (existingVote.value === value) {
                return {
                  votes: old.votes.filter(
                    (v) => v.showcaseId !== voteShowcaseId,
                  ),
                }
              }
              return {
                votes: old.votes.map((v) =>
                  v.showcaseId === voteShowcaseId ? { ...v, value } : v,
                ),
              }
            }
            return {
              votes: [...old.votes, { showcaseId: voteShowcaseId, value }],
            }
          },
        )

        // Optimistically update the showcase score
        if (voteShowcaseId === showcaseId) {
          client.setQueryData(
            showcasesQueries.detail(showcaseId).queryKey,
            (old) => {
              if (!old) return old
              let scoreDelta: number = value
              if (currentUserVote === value) {
                scoreDelta = -value
              } else if (currentUserVote) {
                scoreDelta = value * 2
              }
              return {
                ...old,
                showcase: {
                  ...old.showcase,
                  voteScore: old.showcase.voteScore + scoreDelta,
                },
              }
            },
          )
        }

        return { previousShowcase, previousVotes }
      },
      onError: (_err, _vars, context, { client }) => {
        if (context?.previousShowcase) {
          client.setQueryData(
            showcasesQueries.detail(showcaseId).queryKey,
            context.previousShowcase,
          )
        }
        if (context?.previousVotes) {
          client.setQueryData(
            showcasesQueries.myVotes([showcaseId]).queryKey,
            context.previousVotes,
          )
        }
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: showcasesQueries.all() })
      },
    }),
  setFeatured: () => mutationOptions({ mutationFn: setShowcaseFeatured }),
  delete: ({
    onSuccess,
    onError,
  }: {
    onSuccess: () => void
    onError: (error: Error) => void
  }) =>
    mutationOptions({
      mutationFn: deleteShowcase,
      onSuccess: (_data, _variables, _context, { client }) => {
        onSuccess()
        client.invalidateQueries({ queryKey: showcasesQueries.mine() })
      },
      onError,
    }),
  adminDelete: () => mutationOptions({ mutationFn: adminDeleteShowcase }),
}
