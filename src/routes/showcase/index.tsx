import {
  createFileRoute,
  redirect,
  stripSearchParams,
} from '@tanstack/react-router'
import * as v from 'valibot'
import { seo } from '~/utils/seo'
import { ShowcaseGallery } from '~/components/ShowcaseGallery'
import { getApprovedShowcasesQueryOptions } from '~/queries/showcases'
import {
  showcaseSearchSchema,
  defaultShowcaseSearch,
} from '~/utils/showcase-search'

export const PAGE_SIZE_OPTIONS = [24, 48, 96] as const

function hasNonCanonicalSearch(
  search: v.InferOutput<typeof showcaseSearchSchema>,
) {
  return Boolean(
    search.page > 1 ||
    search.pageSize !== PAGE_SIZE_OPTIONS[0] ||
    search.libraryIds?.length ||
    search.useCases?.length ||
    search.hasSourceCode ||
    search.q,
  )
}

export const Route = createFileRoute('/showcase/')({
  validateSearch: showcaseSearchSchema,
  search: { middlewares: [stripSearchParams(defaultShowcaseSearch)] },
  loaderDeps: ({ search }) => ({
    page: search.page,
    pageSize: search.pageSize,
    libraryIds: search.libraryIds,
    useCases: search.useCases,
    hasSourceCode: search.hasSourceCode,
    q: search.q,
  }),
  loader: async ({ deps, context: { queryClient } }) => {
    const { pagination } = await queryClient.fetchQuery(
      getApprovedShowcasesQueryOptions({
        pagination: {
          page: deps.page,
          pageSize: deps.pageSize,
        },
        filters: {
          libraryIds: deps.libraryIds,
          useCases: deps.useCases,
          hasSourceCode: deps.hasSourceCode,
          q: deps.q,
        },
      }),
    )

    if (deps.page > 1 && deps.page > pagination.totalPages) {
      throw redirect({
        to: '/showcase',
        search: { ...deps, page: 1 },
        replace: true,
      })
    }

    return {
      hasNonCanonicalSearch: hasNonCanonicalSearch(deps),
    }
  },
  component: ShowcaseGallery,
  head: ({ loaderData }) => ({
    meta: seo({
      title: 'Showcase | TanStack',
      description:
        'See how companies use TanStack in production. Each project is selected by the TanStack team.',
      noindex: loaderData?.hasNonCanonicalSearch,
    }),
  }),
})
