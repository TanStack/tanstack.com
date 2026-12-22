import * as v from 'valibot'
import { ShowcaseStatusBadge } from '~/components/ShowcaseStatusBadge'
import { requireCapability } from '~/utils/auth.functions'
import { seo } from '~/utils/seo'
import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import {
  adminGetShowcase,
  adminUpdateShowcase,
  adminDeleteShowcase,
} from '~/utils/showcase.functions'
import { libraries, findLibrary } from '~/libraries'
import {
  USE_CASE_LABELS,
  SHOWCASE_LINK_REL,
  getShowcaseDecision,
  isQueryOnly,
  parseShowcaseUrl,
  showcaseDecisionSchema,
  type ShowcaseDecision,
} from '~/utils/showcase.shared'
import {
  ArrowLeftIcon,
  SparkleIcon,
  UserIcon,
  CalendarIcon,
  ArrowSquareOutIcon,
  PencilIcon,
  TrashIcon,
  FloppyDiskIcon,
  ArrowCounterClockwiseIcon,
} from '@phosphor-icons/react'
import { Card } from '~/components/Card'
import { Button, FormInput } from '~/ui'
import { ImageUpload } from '~/components/ImageUpload'
import { SHOWCASE_USE_CASES_UI, type ShowcaseUseCase } from '~/db/types'

export const Route = createFileRoute('/admin/showcases_/$id')({
  beforeLoad: async () => {
    try {
      await requireCapability({ data: { capability: 'moderate-showcases' } })
    } catch {
      throw redirect({ to: '/login' })
    }
  },
  headers: () => ({ 'cache-control': 'private, no-store' }),
  head: () => ({
    meta: seo({
      title: 'Review showcase application | TanStack',
      noindex: true,
    }),
  }),
  component: ShowcaseDetailPage,
})

function ShowcaseDetailPage() {
  const { id } = Route.useParams()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const [formData, setFormData] = useState<{
    name: string
    tagline: string
    description: string
    url: string
    logoUrl: string
    screenshotUrl: string
    sourceUrl: string | null
    libraries: string[]
    useCases: ShowcaseUseCase[]
    expectedUpdatedAt: Date
    decision: ShowcaseDecision
    isMajorBrand: boolean
    reviewReason: string
    moderationNote: string
  } | null>(null)

  const isEditing = !!formData
  const showcaseQuery = useQuery({
    queryKey: ['showcases', 'moderation', id],
    staleTime: 0,
    queryFn: () => adminGetShowcase({ data: { showcaseId: id } }),
  })

  const updateMutation = useMutation({
    mutationFn: (data: Parameters<typeof adminUpdateShowcase>[0]['data']) =>
      adminUpdateShowcase({ data }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['showcases'] })
      setFormData(null)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => adminDeleteShowcase({ data: { showcaseId: id } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['showcases'] })
      navigate({ to: '/admin/showcases' })
    },
  })

  const startEditing = () => {
    if (!showcaseQuery.data) return
    const { showcase } = showcaseQuery.data
    setFormData({
      name: showcase.name,
      tagline: showcase.tagline,
      description: showcase.description || '',
      url: showcase.url,
      logoUrl: showcase.logoUrl || '',
      screenshotUrl: showcase.screenshotUrl,
      sourceUrl: showcase.sourceUrl,
      libraries: showcase.libraries,
      useCases: showcase.useCases,
      expectedUpdatedAt: showcase.updatedAt,
      decision: getShowcaseDecision(showcase),
      isMajorBrand: showcase.isMajorBrand,
      reviewReason: showcase.reviewReason || '',
      moderationNote: showcase.moderationNote || '',
    })
  }

  const cancelEditing = () => {
    updateMutation.reset()
    setFormData(null)
  }

  const handleSave = () => {
    if (!formData) return
    updateMutation.mutate({
      showcaseId: id,
      ...formData,
      description: formData.description || null,
      logoUrl: formData.logoUrl || null,
      moderationNote: formData.moderationNote || null,
    })
  }

  const handleDelete = () => {
    if (confirm('Permanently delete this application?')) {
      deleteMutation.mutate()
    }
  }

  if (showcaseQuery.isLoading) {
    return (
      <div className="w-full p-4">
        <div className="max-w-4xl mx-auto">
          <div className="text-center py-12">Loading...</div>
        </div>
      </div>
    )
  }

  const data = showcaseQuery.data

  if (!data) {
    return (
      <div className="w-full p-4">
        <div className="max-w-4xl mx-auto">
          <div className="text-center py-12">
            <SparkleIcon className="mx-auto h-12 w-12 text-gray-400" />
            <h3 className="mt-2 text-sm font-medium text-gray-900 dark:text-white">
              Application not found
            </h3>
            <Link
              to="/admin/showcases"
              className="mt-4 inline-flex items-center gap-2 text-blue-600 hover:text-blue-700"
            >
              <ArrowLeftIcon className="w-4 h-4" />
              All applications
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const { showcase, user } = data
  const showcaseLibraries = showcase.libraries
    .map(findLibrary)
    .filter((lib) => lib !== undefined)
  const website = parseShowcaseUrl(formData?.url ?? showcase.url)
  const sourceUrl = formData ? formData.sourceUrl : showcase.sourceUrl
  const source = sourceUrl && parseShowcaseUrl(sourceUrl)
  const decision = getShowcaseDecision(showcase)
  const saveLabel =
    formData?.decision === decision
      ? 'Save changes'
      : formData?.decision === 'published'
        ? 'Publish to showcase'
        : formData?.decision === 'declined'
          ? 'Decline application'
          : decision === 'published'
            ? 'Unpublish'
            : 'Return to review'

  const labelClass =
    'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1'

  return (
    <div className="w-full p-4">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-6">
          <div className="flex flex-wrap gap-3 items-center justify-between mb-4">
            <Link
              to="/admin/showcases"
              className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            >
              <ArrowLeftIcon className="w-4 h-4" />
              All applications
            </Link>
            <div className="flex items-center gap-2">
              {isEditing ? (
                <>
                  <Button
                    variant="ghost"
                    onClick={cancelEditing}
                    disabled={updateMutation.isPending}
                  >
                    <ArrowCounterClockwiseIcon className="w-4 h-4" />
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSave}
                    color={formData.decision === 'published' ? 'green' : 'blue'}
                    disabled={
                      updateMutation.isPending || !formData.reviewReason.trim()
                    }
                  >
                    <FloppyDiskIcon className="w-4 h-4" />
                    {updateMutation.isPending ? 'Saving...' : saveLabel}
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={startEditing}>
                    <PencilIcon className="w-4 h-4" />
                    Review application
                  </Button>
                  <Button
                    onClick={handleDelete}
                    variant="icon"
                    color="red"
                    disabled={deleteMutation.isPending}
                  >
                    <TrashIcon className="w-4 h-4" />
                    Delete
                  </Button>
                </>
              )}
            </div>
          </div>

          {updateMutation.isError && (
            <div className="mb-4 p-3 bg-red-100 dark:bg-red-900/30 border border-red-300 dark:border-red-700 rounded-lg text-red-700 dark:text-red-300 text-sm">
              {updateMutation.error.message}
            </div>
          )}

          <div className="flex items-start gap-4">
            {isEditing ? (
              <div className="w-16 h-16 rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center overflow-hidden">
                {formData?.logoUrl ? (
                  <img
                    src={formData.logoUrl}
                    referrerPolicy="no-referrer"
                    alt="Logo preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <SparkleIcon className="w-8 h-8 text-gray-400" />
                )}
              </div>
            ) : showcase.logoUrl ? (
              <img
                src={showcase.logoUrl}
                referrerPolicy="no-referrer"
                alt={showcase.name}
                className="w-16 h-16 rounded-lg object-cover"
              />
            ) : (
              <div className="w-16 h-16 rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
                <SparkleIcon className="w-8 h-8 text-gray-400" />
              </div>
            )}
            <div className="flex-1 min-w-0 wrap-anywhere">
              {isEditing ? (
                <div className="space-y-3">
                  <FormInput
                    type="text"
                    value={formData?.name || ''}
                    onChange={(e) =>
                      setFormData((prev) =>
                        prev ? { ...prev, name: e.target.value } : null,
                      )
                    }
                    className="text-xl font-bold"
                    aria-label="Company or product name"
                    placeholder="Company or product name"
                  />
                  <FormInput
                    type="text"
                    value={formData?.tagline || ''}
                    onChange={(e) =>
                      setFormData((prev) =>
                        prev ? { ...prev, tagline: e.target.value } : null,
                      )
                    }
                    aria-label="Tagline"
                    placeholder="Tagline"
                  />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
                      {showcase.name}
                    </h1>
                    <ShowcaseStatusBadge showcase={showcase} />
                  </div>
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {showcase.tagline}
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="mt-4 space-y-1 text-sm wrap-anywhere">
            {website && (
              <a
                href={website.href}
                target="_blank"
                rel={SHOWCASE_LINK_REL}
                className="block w-fit text-blue-600 dark:text-blue-400 hover:underline"
              >
                {website.href}
                <ArrowSquareOutIcon className="inline size-3 ml-1" />
              </a>
            )}
            {source && (
              <a
                href={source.href}
                target="_blank"
                rel={SHOWCASE_LINK_REL}
                className="block w-fit text-blue-600 dark:text-blue-400 hover:underline"
              >
                <span className="sr-only">Source code at </span>
                {source.href}
                <ArrowSquareOutIcon className="inline size-3 ml-1" />
              </a>
            )}
          </div>
        </div>

        {!isEditing && (showcase.reviewReason || showcase.moderationNote) && (
          <Card className="p-6 mb-6 wrap-anywhere">
            <h2 className="text-lg font-semibold mb-3">Last review</h2>
            {showcase.reviewReason && (
              <p className="whitespace-pre-wrap">{showcase.reviewReason}</p>
            )}
            {showcase.moderatedAt && (
              <p className="mt-2 text-sm text-gray-500">
                Reviewed {new Date(showcase.moderatedAt).toLocaleString()}
              </p>
            )}
            {showcase.moderationNote && (
              <p className="mt-3 whitespace-pre-wrap">
                {showcase.moderationNote}
              </p>
            )}
          </Card>
        )}
        {isEditing && (
          <Card className="p-6 mb-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor="decision" className={labelClass}>
                  Decision
                </label>
                <select
                  id="decision"
                  value={formData.decision}
                  onChange={(event) => {
                    const next = v.parse(
                      showcaseDecisionSchema,
                      event.target.value,
                    )
                    setFormData({
                      ...formData,
                      decision: next,
                      reviewReason:
                        next === decision ? (showcase.reviewReason ?? '') : '',
                    })
                  }}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800"
                >
                  <option value="private">
                    {decision === 'published'
                      ? 'Remove from showcase'
                      : 'Keep private'}
                  </option>
                  <option value="published">
                    {decision === 'published'
                      ? 'Keep published'
                      : 'Publish to showcase'}
                  </option>
                  <option value="declined">Decline application</option>
                </select>
                <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                  {formData.decision === 'published'
                    ? 'Check the company, its links and its use of TanStack before publishing.'
                    : 'Only the applicant and the TanStack team can see this project.'}
                </p>
                {formData.decision !== 'declined' &&
                  isQueryOnly(formData.libraries) && (
                    <div className="mt-4 flex items-start gap-2 text-sm">
                      <input
                        id="major-brand"
                        aria-describedby="major-brand-help"
                        type="checkbox"
                        className="mt-1"
                        checked={formData.isMajorBrand}
                        onChange={(event) =>
                          setFormData({
                            ...formData,
                            isMajorBrand: event.target.checked,
                          })
                        }
                      />
                      <div>
                        <label htmlFor="major-brand" className="font-medium">
                          Major brand exception
                        </label>
                        <p
                          id="major-brand-help"
                          className="text-xs text-gray-500 dark:text-gray-400"
                        >
                          Keep this project in the main group. Projects using
                          only Query normally appear last.
                        </p>
                      </div>
                    </div>
                  )}
              </div>
              <div>
                <label htmlFor="review-reason" className={labelClass}>
                  {formData.decision === 'published'
                    ? 'How did you verify this project?'
                    : 'Reason for this decision'}
                </label>
                <textarea
                  id="review-reason"
                  required
                  maxLength={4000}
                  value={formData?.reviewReason || ''}
                  onChange={(e) =>
                    setFormData((prev) =>
                      prev ? { ...prev, reviewReason: e.target.value } : null,
                    )
                  }
                  rows={3}
                  className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-gray-800"
                />
                <p className="mt-2 text-sm text-gray-500">
                  Only moderators can see this. Saving won’t notify the
                  applicant.
                </p>
              </div>
              <div className="md:col-span-2">
                <label htmlFor="note" className={labelClass}>
                  Internal notes (optional)
                </label>
                <textarea
                  id="note"
                  value={formData?.moderationNote || ''}
                  onChange={(e) =>
                    setFormData((prev) =>
                      prev ? { ...prev, moderationNote: e.target.value } : null,
                    )
                  }
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent min-h-[80px]"
                  maxLength={20000}
                />
              </div>
            </div>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 items-start gap-6">
          {/* Basic Info */}
          <Card className="p-6 min-w-0 wrap-anywhere">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              Project details
            </h2>
            {isEditing ? (
              <div className="space-y-4">
                <div>
                  <label htmlFor="url" className={labelClass}>
                    Website
                  </label>
                  <FormInput
                    id="url"
                    type="url"
                    value={formData?.url || ''}
                    onChange={(e) =>
                      setFormData((prev) =>
                        prev ? { ...prev, url: e.target.value } : null,
                      )
                    }
                    placeholder="https://..."
                  />
                </div>
                <ImageUpload
                  value={formData?.logoUrl || undefined}
                  onChange={(url) =>
                    setFormData((prev) =>
                      prev ? { ...prev, logoUrl: url || '' } : null,
                    )
                  }
                  label="Logo"
                  hint="Square logo (optional)"
                  aspectRatio="square"
                  size="small"
                />
                <div>
                  <label htmlFor="src" className={labelClass}>
                    Source Code URL (optional)
                  </label>
                  <FormInput
                    id="src"
                    type="url"
                    value={formData?.sourceUrl || ''}
                    onChange={(e) =>
                      setFormData((prev) =>
                        prev
                          ? { ...prev, sourceUrl: e.target.value || null }
                          : null,
                      )
                    }
                    placeholder="https://github.com/..."
                  />
                </div>
                <div>
                  <label htmlFor="description" className={labelClass}>
                    Description (optional)
                  </label>
                  <textarea
                    id="description"
                    value={formData?.description || ''}
                    onChange={(e) =>
                      setFormData((prev) =>
                        prev ? { ...prev, description: e.target.value } : null,
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent min-h-[100px]"
                    placeholder="How does this company use TanStack?"
                  />
                </div>
              </div>
            ) : (
              <dl className="space-y-4">
                {showcase.description && (
                  <div>
                    <dt className="text-sm font-medium text-gray-500 dark:text-gray-400">
                      Description
                    </dt>
                    <dd className="mt-1 text-sm text-gray-900 dark:text-white whitespace-pre-wrap">
                      {showcase.description}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-sm font-medium text-gray-500 dark:text-gray-400 flex items-center gap-2">
                    <CalendarIcon className="w-4 h-4" />
                    Submitted
                  </dt>
                  <dd className="mt-1 text-sm text-gray-900 dark:text-white">
                    {new Date(showcase.createdAt).toLocaleString()}
                  </dd>
                </div>
              </dl>
            )}
          </Card>

          {/* Submitter */}
          <Card className="p-6 min-w-0 wrap-anywhere">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              Applicant
            </h2>
            {user ? (
              <Link
                to="/admin/users/$userId"
                params={{ userId: user.id }}
                className="flex items-center gap-3 hover:bg-gray-50 dark:hover:bg-gray-800 p-2 rounded-lg -m-2"
              >
                {user.image ? (
                  <img
                    src={user.image}
                    alt=""
                    className="w-10 h-10 rounded-full"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center">
                    <UserIcon className="w-5 h-5 text-gray-400" />
                  </div>
                )}
                <div>
                  <div className="text-sm font-medium text-gray-900 dark:text-white">
                    {user.name || 'Unknown'}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    {user.email}
                  </div>
                </div>
              </Link>
            ) : (
              <p className="text-sm text-gray-500">User not found</p>
            )}
          </Card>

          {/* Libraries */}
          <Card className="p-6 min-w-0 wrap-anywhere">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              Libraries Used
            </h2>
            {isEditing ? (
              <div className="flex flex-wrap gap-2">
                {libraries.map((lib) => {
                  const isSelected = formData?.libraries.includes(lib.id)
                  return (
                    <button
                      key={lib.id}
                      type="button"
                      onClick={() =>
                        setFormData((prev) => {
                          if (!prev) return null
                          const newLibs = isSelected
                            ? prev.libraries.filter((l) => l !== lib.id)
                            : [...prev.libraries, lib.id]
                          return { ...prev, libraries: newLibs }
                        })
                      }
                      className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white'
                          : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                      }`}
                    >
                      {lib.name}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {showcaseLibraries.map((lib) => (
                  <span
                    key={lib.id}
                    className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300"
                  >
                    {lib.name}
                  </span>
                ))}
              </div>
            )}
          </Card>

          {/* Use Cases */}
          <Card className="p-6 min-w-0 wrap-anywhere">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-4">
              Use Cases
            </h2>
            {isEditing ? (
              <div className="flex flex-wrap gap-2">
                {SHOWCASE_USE_CASES_UI.map((useCase) => {
                  const isSelected = formData?.useCases.includes(useCase)
                  return (
                    <button
                      key={useCase}
                      type="button"
                      onClick={() =>
                        setFormData((prev) => {
                          if (!prev) return null
                          const newUseCases = isSelected
                            ? prev.useCases.filter((uc) => uc !== useCase)
                            : [...prev.useCases, useCase]
                          return { ...prev, useCases: newUseCases }
                        })
                      }
                      className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium transition-colors ${
                        isSelected
                          ? 'bg-purple-600 text-white'
                          : 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                      }`}
                    >
                      {USE_CASE_LABELS[useCase] || useCase}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {showcase.useCases && showcase.useCases.length > 0 ? (
                  showcase.useCases.map((useCase: ShowcaseUseCase) => (
                    <span
                      key={useCase}
                      className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300"
                    >
                      {USE_CASE_LABELS[useCase] || useCase}
                    </span>
                  ))
                ) : (
                  <span className="text-sm text-gray-500 dark:text-gray-400">
                    None specified
                  </span>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* Screenshot */}
        <Card className="p-4 mt-6">
          {isEditing ? (
            <ImageUpload
              value={formData?.screenshotUrl || undefined}
              onChange={(url) =>
                setFormData((prev) =>
                  prev ? { ...prev, screenshotUrl: url || '' } : null,
                )
              }
              label="Screenshot"
              hint="16:9 aspect ratio recommended"
              required
              aspectRatio="video"
            />
          ) : showcase.screenshotUrl ? (
            <img
              src={showcase.screenshotUrl}
              referrerPolicy="no-referrer"
              alt={`${showcase.name} screenshot`}
              className="w-full rounded-lg"
            />
          ) : (
            <div className="text-center py-8 text-gray-500">No screenshot</div>
          )}
        </Card>

        {/* Related */}
        <Card className="p-6 mt-6">
          <div className="flex flex-wrap gap-4">
            <Link
              to="/admin/audit"
              search={{ targetType: 'showcase' }}
              className="text-sm text-blue-600 hover:text-blue-700 dark:text-blue-400"
            >
              View showcase audit logs
            </Link>
          </div>
        </Card>
      </div>
    </div>
  )
}
