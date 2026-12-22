import { isPublicShowcase } from '~/utils/showcase.shared'
import { createFileRoute } from '@tanstack/react-router'
import * as v from 'valibot'
import { seo } from '~/utils/seo'
import { ShowcaseDetail } from '~/components/ShowcaseDetail'
import { getShowcase, getRelatedShowcases } from '~/utils/showcase.functions'

export const Route = createFileRoute('/showcase/$id')({
  params: {
    parse: (params) => ({
      id: v.parse(v.pipe(v.string(), v.uuid()), params.id),
    }),
    stringify: ({ id }) => ({ id }),
  },
  loader: async ({ params }) => {
    const { showcase } = await getShowcase({ data: { showcaseId: params.id } })
    if (!isPublicShowcase(showcase) || !showcase.libraries.length) {
      return { showcase, related: [] }
    }
    const { showcases: related } = await getRelatedShowcases({
      data: { showcaseId: params.id, libraries: showcase.libraries, limit: 4 },
    })
    return { showcase, related }
  },
  headers: () => ({ 'cache-control': 'private, no-store' }),
  component: ShowcaseDetailPage,
  head: ({ loaderData }) => {
    const showcase = loaderData?.showcase
    if (!showcase) {
      return {
        meta: seo({
          title: 'Project Not Found | TanStack',
          noindex: true,
          description: 'The project you are looking for could not be found.',
        }),
      }
    }

    if (!isPublicShowcase(showcase)) {
      return {
        meta: seo({ title: 'Private application | TanStack', noindex: true }),
      }
    }

    return {
      meta: seo({
        title: `${showcase.name} | Showcase | TanStack`,
        description: showcase.tagline,
        image: showcase.screenshotUrl,
      }),
    }
  },
})

function ShowcaseDetailPage() {
  const { showcase, related } = Route.useLoaderData()
  return <ShowcaseDetail showcase={showcase} related={related} />
}
