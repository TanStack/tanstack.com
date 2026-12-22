import { queryOptions } from '@tanstack/react-query'
import {
  getMyShowcases,
  getApprovedShowcases,
  listShowcasesForModeration,
} from '~/utils/showcase.functions'
import type { ShowcaseUseCase } from '~/db/types'
import type { ShowcaseDecision } from '~/utils/showcase.shared'

export interface ShowcasePagination {
  page: number
  pageSize: number
}

export interface ShowcaseFilters {
  decision?: ShowcaseDecision
  q?: string
  libraryId?: string[]
  userId?: string
}

export const getMyShowcasesQueryOptions = (params: {
  pagination: ShowcasePagination
}) =>
  queryOptions({
    queryKey: ['showcases', 'mine', params],
    queryFn: () => getMyShowcases({ data: params }),
    staleTime: 0,
    refetchOnMount: false,
  })

export const getApprovedShowcasesQueryOptions = (params: {
  pagination: ShowcasePagination
  filters?: {
    libraryIds?: string[]
    useCases?: ShowcaseUseCase[]
    hasSourceCode?: boolean
    q?: string
  }
}) =>
  queryOptions({
    queryKey: ['showcases', 'approved', params],
    queryFn: () => getApprovedShowcases({ data: params }),
    staleTime: 0,
    refetchOnMount: false,
  })

export const listShowcasesForModerationQueryOptions = (params: {
  pagination: ShowcasePagination
  filters?: ShowcaseFilters
}) =>
  queryOptions({
    queryKey: ['showcases', 'moderation', params],
    queryFn: () => listShowcasesForModeration({ data: params }),
    staleTime: 0,
    refetchOnMount: false,
  })
