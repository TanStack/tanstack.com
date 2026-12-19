import { PLACEMENT_LABELS } from '~/utils/showcase.shared'
import * as React from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { getMyShowcasesQueryOptions } from '~/queries/showcases'
import { deleteShowcase } from '~/utils/showcase.functions'
import { libraries } from '~/libraries'
import { useToast } from '~/components/ToastProvider'
import { seo } from '~/utils/seo'
import {
  PlusIcon,
  TrashIcon,
  ArrowSquareOutIcon,
  ClockIcon,
  CheckIcon,
  XIcon,
  PencilIcon,
} from '@phosphor-icons/react'
import type { Showcase } from '~/db/types'
import { Badge, Button } from '~/ui'

export const Route = createFileRoute('/account/submissions')({
  loader: async ({ context: { queryClient } }) => {
    await queryClient.ensureQueryData(
      getMyShowcasesQueryOptions({
        pagination: { page: 1, pageSize: 20 },
      }),
    )
  },
  component: AccountSubmissionsPage,
  head: () => ({
    meta: seo({
      title: 'My Submissions | Account | TanStack',
      description: 'View and manage your showcase submissions.',
    }),
  }),
})

const libraryMap = new Map(libraries.map((lib) => [lib.id as string, lib]))

function AccountSubmissionsPage() {
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const { data, isLoading } = useQuery(
    getMyShowcasesQueryOptions({
      pagination: { page: 1, pageSize: 20 },
    }),
  )

  const deleteMutation = useMutation({
    mutationFn: deleteShowcase,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['showcases', 'mine'] })
    },
  })

  const handleDelete = (showcaseId: string) => {
    if (confirm('Are you sure you want to delete this showcase?')) {
      deleteMutation.mutate(
        { data: { showcaseId } },
        {
          onSuccess: () => {
            notify(
              <div>
                <div className="font-medium">Showcase deleted</div>
              </div>,
            )
          },
          onError: (error: Error) => {
            notify(
              <div>
                <div className="font-medium">Delete failed</div>
                <div className="text-gray-500 dark:text-gray-400 text-xs">
                  {error.message}
                </div>
              </div>,
            )
          },
        },
      )
    }
  }

  const getStatusBadge = (status: Showcase['status']) => {
    switch (status) {
      case 'pending':
        return (
          <Badge variant="warning" className="gap-1">
            <ClockIcon className="w-3 h-3" />
            Pending Review
          </Badge>
        )
      case 'approved':
        return (
          <Badge variant="success" className="gap-1">
            <CheckIcon className="w-3 h-3" />
            Approved
          </Badge>
        )
      case 'denied':
        return (
          <Badge variant="error" className="gap-1">
            <XIcon className="w-3 h-3" />
            Denied
          </Badge>
        )
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <p className="text-gray-600 dark:text-gray-400">
          View and manage your showcase submissions
        </p>
        <Button
          size="xs"
          as={Link}
          to="/showcase/submit"
          className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg border-none"
        >
          <PlusIcon className="w-4 h-4" />
          New Submission
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-800 rounded-lg p-4 animate-pulse"
            >
              <div className="h-6 bg-gray-200 dark:bg-gray-700 rounded w-1/3" />
              <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-2/3 mt-2" />
            </div>
          ))}
        </div>
      ) : data?.showcases && data.showcases.length > 0 ? (
        <div className="space-y-4">
          {data.showcases.map((showcase) => (
            <div
              key={showcase.id}
              className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row">
                {/* Screenshot */}
                <div className="relative w-full h-48 sm:w-48 sm:h-32 shrink-0 bg-gray-100 dark:bg-gray-900">
                  <img
                    src={showcase.screenshotUrl}
                    alt={showcase.name}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-2 right-2 sm:hidden">
                    {getStatusBadge(showcase.status)}
                    <span className="text-sm text-gray-500">
                      {PLACEMENT_LABELS[showcase.placement]}
                    </span>
                  </div>
                </div>

                {/* Content */}
                <div className="flex-1 p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-bold text-lg text-gray-900 dark:text-white">
                        {showcase.name}
                      </h3>
                      <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                        {showcase.tagline}
                      </p>
                    </div>
                    <div className="hidden sm:block">
                      {getStatusBadge(showcase.status)}
                      <span className="text-sm text-gray-500">
                        {PLACEMENT_LABELS[showcase.placement]}
                      </span>
                    </div>
                  </div>

                  {/* Libraries */}
                  <div className="flex flex-wrap gap-1 mt-3">
                    {showcase.libraries.map((libId) => {
                      const lib = libraryMap.get(libId)
                      return (
                        <span
                          key={libId}
                          className="px-2 py-0.5 text-xs rounded bg-gray-100 dark:bg-gray-700"
                        >
                          {lib?.name?.replace('TanStack ', '') || libId}
                        </span>
                      )
                    })}
                  </div>

                  {/* Moderation note */}

                  {/* Actions */}
                  <div className="flex items-center gap-2 mt-4">
                    <Button
                      as="a"
                      href={showcase.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ArrowSquareOutIcon className="w-3 h-3" />
                      Visit
                    </Button>
                    <Link to="/showcase/edit/$id" params={{ id: showcase.id }}>
                      <Button variant="ghost" size="xs">
                        <PencilIcon className="w-3 h-3" />
                        Edit
                      </Button>
                    </Link>
                    <Button onClick={() => handleDelete(showcase.id)}>
                      <TrashIcon className="w-3 h-3" />
                      Delete
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-center py-16 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
          <p className="text-gray-600 dark:text-gray-400 text-lg">
            You haven't submitted any showcases yet.
          </p>
          <Button
            as={Link}
            to="/showcase/submit"
            className="mt-4 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg border-none"
          >
            <PlusIcon className="w-5 h-5" />
            Submit Your First Project
          </Button>
        </div>
      )}
    </div>
  )
}
