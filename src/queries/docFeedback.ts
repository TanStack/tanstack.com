import { mutationOptions, queryOptions } from '@tanstack/react-query'
import {
  createDocFeedback,
  deleteDocFeedback,
  getDocFeedbackForPage,
  getDocFeedbackLeaderboard,
  getUserDocFeedback,
  listDocFeedbackForModeration,
  moderateDocFeedback,
  updateDocFeedback,
  updateDocFeedbackCollapsed,
} from '~/utils/docFeedback.functions'
import type {
  DocFeedback,
  DocFeedbackStatus,
  DocFeedbackType,
} from '~/db/types'

export interface DocFeedbackFilters {
  status?: DocFeedbackStatus[]
  type?: DocFeedbackType[]
  libraryId?: string
  isDetached?: boolean
  userId?: string
  dateFrom?: string
  dateTo?: string
}

export interface DocFeedbackPagination {
  page: number
  pageSize: number
}

export const docFeedbackQueries = {
  all: () => ['docFeedback'],
  user: (params: {
    pagination: DocFeedbackPagination
    filters?: {
      status?: DocFeedbackStatus[]
      libraryId?: string
      type?: DocFeedbackType[]
    }
  }) =>
    queryOptions({
      queryKey: [...docFeedbackQueries.all(), 'user', params],
      queryFn: () => getUserDocFeedback({ data: params }),
    }),
  moderations: () => [...docFeedbackQueries.all(), 'moderation'],
  moderation: (params: {
    pagination: DocFeedbackPagination
    filters?: DocFeedbackFilters
  }) =>
    queryOptions({
      queryKey: [...docFeedbackQueries.moderations(), params],
      queryFn: () => listDocFeedbackForModeration({ data: params }),
      staleTime: 0,
    }),
  leaderboard: (params: { pagination: DocFeedbackPagination }) =>
    queryOptions({
      queryKey: [...docFeedbackQueries.all(), 'leaderboard', params],
      queryFn: () => getDocFeedbackLeaderboard({ data: params }),
    }),
  page: (params: { pagePath: string; libraryVersion: string }) =>
    queryOptions({
      queryKey: [...docFeedbackQueries.all(), 'page', params],
      queryFn: () => getDocFeedbackForPage({ data: params }),
    }),
}

// Types for the query cache data structures
interface DocPageCacheData {
  userFeedback: DocFeedback[]
}

interface AccountPageCacheData {
  feedback: DocFeedback[]
}

type DocFeedbackCacheData = DocPageCacheData | AccountPageCacheData | unknown

export const docFeedbackMutations = {
  create: ({
    onSuccess,
    onError,
  }: {
    onSuccess: () => void
    onError: (error: Error) => void
  }) =>
    mutationOptions({
      mutationFn: createDocFeedback,

      onMutate: async (variables, { client }) => {
        // Cancel any outgoing refetches
        await client.cancelQueries({ queryKey: docFeedbackQueries.all() })

        // Snapshot the previous value
        const previousData = client.getQueriesData({
          queryKey: docFeedbackQueries.all(),
        })

        // Create a temporary optimistic note
        const tempNote: DocFeedback = {
          id: `temp-${Date.now()}`,
          userId: '', // Will be filled by server
          type: variables.data.type,
          content: variables.data.content,
          characterCount: variables.data.content.length,
          pagePath: variables.data.pagePath,
          libraryId: variables.data.libraryId,
          libraryVersion: variables.data.libraryVersion,
          blockSelector: variables.data.blockSelector,
          blockContentHash: variables.data.blockContentHash || null,
          blockMarkdown: variables.data.blockMarkdown || null,
          status: 'pending',
          isDetached: false,
          isCollapsed: false,
          moderatedBy: null,
          moderatedAt: null,
          moderationNote: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }

        // Optimistically add the note to all matching queries
        client.setQueriesData<{
          userFeedback: DocFeedback[]
          detachedFeedback: any[]
          isModerator: boolean
        }>({ queryKey: docFeedbackQueries.all() }, (old) => {
          if (!old) return old
          return {
            ...old,
            userFeedback: [tempNote, ...old.userFeedback],
          }
        })

        return { previousData }
      },
      onSuccess,
      onError: (error: Error, variables, context, { client }) => {
        // Rollback on error
        if (context?.previousData) {
          context.previousData.forEach(([queryKey, data]) => {
            client.setQueryData(queryKey, data)
          })
        }
        onError(error)
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: docFeedbackQueries.all() })
      },
    }),
  update: ({
    noteId,
    onSuccess,
    onError,
  }: {
    noteId: string
    onSuccess: () => void
    onError: (error: Error) => void
  }) =>
    mutationOptions({
      mutationFn: updateDocFeedback,

      onMutate: async (variables, { client }) => {
        // Cancel any outgoing refetches
        await client.cancelQueries({ queryKey: docFeedbackQueries.all() })

        // Snapshot the previous value
        const previousData = client.getQueriesData({
          queryKey: docFeedbackQueries.all(),
        })

        // Optimistically update the note content
        client.setQueriesData(
          { queryKey: docFeedbackQueries.all() },
          (old: DocFeedbackCacheData) => {
            if (!old || typeof old !== 'object') return old

            // Handle doc page structure (userFeedback)
            if ('userFeedback' in old && Array.isArray(old.userFeedback)) {
              return {
                ...old,
                userFeedback: old.userFeedback.map((f: DocFeedback) =>
                  f.id === noteId
                    ? {
                        ...f,
                        content: variables.data.content,
                        updatedAt: new Date(),
                      }
                    : f,
                ),
              }
            }

            // Handle account/notes page structure (feedback)
            if ('feedback' in old && Array.isArray(old.feedback)) {
              return {
                ...old,
                feedback: old.feedback.map((f: DocFeedback) =>
                  f.id === noteId
                    ? {
                        ...f,
                        content: variables.data.content,
                        updatedAt: new Date(),
                      }
                    : f,
                ),
              }
            }

            return old
          },
        )

        return { previousData }
      },
      onSuccess,
      onError: (error: Error, variables, context, { client }) => {
        // Rollback on error
        if (context?.previousData) {
          context.previousData.forEach(([queryKey, data]) => {
            client.setQueryData(queryKey, data)
          })
        }
        onError(error)
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: docFeedbackQueries.all() })
      },
    }),
  delete: ({
    noteId,
    onError,
  }: {
    noteId: string
    onError: (error: Error) => void
  }) =>
    mutationOptions({
      mutationFn: deleteDocFeedback,

      onMutate: async (_variables, { client }) => {
        // Cancel any outgoing refetches
        await client.cancelQueries({ queryKey: docFeedbackQueries.all() })

        // Snapshot the previous value
        const previousData = client.getQueriesData({
          queryKey: docFeedbackQueries.all(),
        })

        // Optimistically remove the note from all matching queries
        client.setQueriesData(
          { queryKey: docFeedbackQueries.all() },
          (old: DocFeedbackCacheData) => {
            if (!old || typeof old !== 'object') return old

            // Handle doc page structure (userFeedback)
            if ('userFeedback' in old && Array.isArray(old.userFeedback)) {
              return {
                ...old,
                userFeedback: old.userFeedback.filter(
                  (f: DocFeedback) => f.id !== noteId,
                ),
              }
            }

            // Handle account/notes page structure (feedback)
            if ('feedback' in old && Array.isArray(old.feedback)) {
              return {
                ...old,
                feedback: old.feedback.filter(
                  (f: DocFeedback) => f.id !== noteId,
                ),
              }
            }

            return old
          },
        )

        return { previousData }
      },
      onError: (error: Error, variables, context, { client }) => {
        // Rollback on error
        if (context?.previousData) {
          context.previousData.forEach(([queryKey, data]) => {
            client.setQueryData(queryKey, data)
          })
        }
        onError(error)
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: docFeedbackQueries.all() })
      },
    }),
  updateCollapsed: ({ noteId }: { noteId: string }) =>
    mutationOptions({
      mutationFn: updateDocFeedbackCollapsed,

      onMutate: async (variables, { client }) => {
        // Cancel any outgoing refetches
        await client.cancelQueries({ queryKey: docFeedbackQueries.all() })

        // Snapshot the previous value
        const previousData = client.getQueriesData({
          queryKey: docFeedbackQueries.all(),
        })

        // Optimistically toggle collapsed state
        client.setQueriesData(
          { queryKey: docFeedbackQueries.all() },
          (old: DocFeedbackCacheData) => {
            if (!old || typeof old !== 'object') return old

            // Handle doc page structure (userFeedback)
            if ('userFeedback' in old && Array.isArray(old.userFeedback)) {
              return {
                ...old,
                userFeedback: old.userFeedback.map((f: DocFeedback) =>
                  f.id === noteId
                    ? { ...f, isCollapsed: variables.data.isCollapsed }
                    : f,
                ),
              }
            }

            // Handle account/notes page structure (feedback)
            if ('feedback' in old && Array.isArray(old.feedback)) {
              return {
                ...old,
                feedback: old.feedback.map((f: DocFeedback) =>
                  f.id === noteId
                    ? { ...f, isCollapsed: variables.data.isCollapsed }
                    : f,
                ),
              }
            }

            return old
          },
        )

        return { previousData }
      },
      onError: (error, variables, context, { client }) => {
        // Rollback on error
        if (context?.previousData) {
          context.previousData.forEach(([queryKey, data]) => {
            client.setQueryData(queryKey, data)
          })
        }
      },
      onSettled: (_data, _error, _variables, _context, { client }) => {
        client.invalidateQueries({ queryKey: docFeedbackQueries.all() })
      },
    }),
  moderate: () => mutationOptions({ mutationFn: moderateDocFeedback }),
}
