import { parseShowcaseUrl, SHOWCASE_LINK_REL } from '~/utils/showcase.shared'
import { ShowcaseStatusBadge } from './ShowcaseStatusBadge'
import { Link } from '@tanstack/react-router'
import {
  Table,
  TableHeader,
  TableHeaderRow,
  TableHeaderCell,
  TableBody,
  TableRow,
  TableCell,
} from './TableComponents'
import { PaginationControls } from './PaginationControls'
import { Spinner } from './Spinner'
import type { Showcase } from '~/db/types'
import { ArrowSquareOutIcon, TrashIcon } from '@phosphor-icons/react'
import { findLibrary } from '~/libraries'
import { Button } from '~/ui'
import { Fragment, useState } from 'react'

interface ShowcaseModerationListProps {
  data:
    | {
        showcases: Array<{
          showcase: Showcase
          user: {
            id: string
            name: string | null
            email: string
            image: string | null
          } | null
        }>
        pagination: {
          page: number
          pageSize: number
          total: number
          totalPages: number
        }
      }
    | undefined
  isLoading: boolean
  error: Error | null
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  onDelete: (showcaseId: string) => void
  isModeratingId?: string
}

export function ShowcaseModerationList({
  data,
  isLoading,
  error,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  onDelete,
  isModeratingId,
}: ShowcaseModerationListProps) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  if (error)
    return (
      <p className="p-8 text-red-600">
        Failed to load projects: {error.message}
      </p>
    )
  const showcaseList = data?.showcases || []
  const pagination = data?.pagination || {
    page: 1,
    pageSize: 50,
    total: 0,
    totalPages: 0,
  }

  if (isLoading) {
    return (
      <div className="text-center py-12">
        <Spinner className="text-3xl" />
        <p className="mt-4 text-gray-600 dark:text-gray-400">
          Loading applications...
        </p>
      </div>
    )
  }

  if (showcaseList.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-600 dark:text-gray-400">
          No applications found.
        </p>
      </div>
    )
  }

  return (
    <>
      <Table>
        <TableHeader>
          <TableHeaderRow>
            <TableHeaderCell>Project</TableHeaderCell>
            <TableHeaderCell className="w-24">Status</TableHeaderCell>
            <TableHeaderCell className="hidden md:table-cell">
              Applicant
            </TableHeaderCell>
            <TableHeaderCell className="hidden lg:table-cell">
              Libraries
            </TableHeaderCell>
            <TableHeaderCell className="hidden lg:table-cell w-28">
              Updated
            </TableHeaderCell>
            <TableHeaderCell className="w-28">Actions</TableHeaderCell>
          </TableHeaderRow>
        </TableHeader>
        <TableBody>
          {showcaseList.map((entry) => {
            const { showcase, user } = entry
            const website = parseShowcaseUrl(showcase.url)
            const isExpanded = expandedIds.has(showcase.id)
            const isModeratingThis = isModeratingId === showcase.id

            return (
              <Fragment key={showcase.id}>
                <TableRow
                  className="max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700"
                  onClick={() => toggleExpanded(showcase.id)}
                >
                  <TableCell className="min-w-0 max-md:pb-0">
                    <div className="max-w-xs wrap-anywhere">
                      <Link
                        to="/admin/showcases/$id"
                        params={{ id: showcase.id }}
                        className="font-medium text-sm hover:text-blue-600 dark:hover:text-blue-400"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {showcase.name}
                      </Link>
                      <div
                        className="text-xs text-gray-500 truncate"
                        title={showcase.url}
                      >
                        {website?.host ?? showcase.url}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="max-md:pt-1">
                    <ShowcaseStatusBadge showcase={showcase} />
                  </TableCell>
                  <TableCell className="hidden md:table-cell wrap-anywhere">
                    <div>
                      <div className="font-medium text-sm">
                        {user?.name || 'Unknown'}
                      </div>
                      <div className="text-xs text-gray-500">{user?.email}</div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {showcase.libraries.slice(0, 3).map((libId) => {
                        const lib = findLibrary(libId)
                        return (
                          <span
                            key={libId}
                            className="px-1.5 py-0.5 text-xs rounded bg-gray-100 dark:bg-gray-700"
                          >
                            {lib?.name || libId}
                          </span>
                        )
                      })}
                      {showcase.libraries.length > 3 && (
                        <span className="px-1.5 py-0.5 text-xs rounded bg-gray-100 dark:bg-gray-700">
                          +{showcase.libraries.length - 3}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell text-xs text-gray-600 dark:text-gray-400">
                    {new Date(showcase.updatedAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell
                    className="max-md:row-start-1 max-md:row-span-2 max-md:col-start-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isModeratingThis ? (
                      <div className="text-xs text-gray-500">Processing...</div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <Link
                          to="/admin/showcases/$id"
                          params={{ id: showcase.id }}
                          className="px-2 py-1 text-sm text-blue-600 hover:underline max-md:py-3"
                        >
                          Review
                        </Link>
                        <Button
                          variant="icon"
                          color="red"
                          size="icon-sm"
                          onClick={() => {
                            if (
                              confirm('Permanently delete this application?')
                            ) {
                              onDelete(showcase.id)
                            }
                          }}
                          title="Delete application"
                        >
                          <TrashIcon className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
                {isExpanded && (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="bg-gray-50 dark:bg-gray-900"
                    >
                      <div className="p-4 space-y-4 wrap-anywhere">
                        {/* Screenshot */}
                        <div>
                          <h4 className="text-sm font-semibold mb-2">
                            Screenshot
                          </h4>
                          <img
                            src={showcase.screenshotUrl}
                            alt={showcase.name}
                            referrerPolicy="no-referrer"
                            className="w-full max-w-md rounded-lg border border-gray-200 dark:border-gray-700"
                          />
                        </div>

                        {/* Project Details */}
                        <div className="grid sm:grid-cols-2 gap-4 wrap-anywhere">
                          <div>
                            <h4 className="text-sm font-semibold mb-2">
                              Project URL
                            </h4>
                            <a
                              href={website?.href}
                              target="_blank"
                              rel={SHOWCASE_LINK_REL}
                              className="text-sm text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1"
                            >
                              {showcase.url}
                              <ArrowSquareOutIcon className="w-3 h-3" />
                            </a>
                          </div>
                          <div>
                            <h4 className="text-sm font-semibold mb-2">
                              All Libraries
                            </h4>
                            <div className="flex flex-wrap gap-1">
                              {showcase.libraries.map((libId) => {
                                const lib = findLibrary(libId)
                                return (
                                  <span
                                    key={libId}
                                    className="px-2 py-1 text-xs rounded bg-gray-200 dark:bg-gray-700"
                                  >
                                    {lib?.name || libId}
                                  </span>
                                )
                              })}
                            </div>
                          </div>
                        </div>

                        {/* Description */}
                        {showcase.description && (
                          <div>
                            <h4 className="text-sm font-semibold mb-2">
                              Description
                            </h4>
                            <div className="text-sm text-gray-600 dark:text-gray-400 whitespace-pre-wrap bg-white dark:bg-gray-800 p-3 rounded border border-gray-200 dark:border-gray-700">
                              {showcase.description}
                            </div>
                          </div>
                        )}

                        {/* Use Cases */}
                        {showcase.useCases && showcase.useCases.length > 0 && (
                          <div>
                            <h4 className="text-sm font-semibold mb-2">
                              Use Cases
                            </h4>
                            <div className="flex flex-wrap gap-1">
                              {showcase.useCases.map((useCase) => (
                                <span
                                  key={useCase}
                                  className="px-2 py-1 text-xs rounded bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300"
                                >
                                  {useCase}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {showcase.reviewReason && (
                          <div>
                            <h4 className="text-sm font-semibold mb-2">
                              Last review
                            </h4>
                            <p className="text-sm whitespace-pre-wrap">
                              {showcase.reviewReason}
                            </p>
                          </div>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            )
          })}
        </TableBody>
      </Table>

      {pagination.totalPages > 1 && (
        <PaginationControls
          currentPage={page - 1}
          totalPages={pagination.totalPages}
          totalItems={pagination.total}
          filteredItems={showcaseList.length}
          pageSize={pageSize}
          pageSizeOptions={[25, 50, 100]}
          onPageChange={(newPage) => onPageChange(newPage + 1)}
          onPageSizeChange={onPageSizeChange}
          canGoPrevious={page > 1}
          canGoNext={page < pagination.totalPages}
          showPageSizeSelector={true}
          itemLabel="applications"
          sticky
        />
      )}
    </>
  )
}
