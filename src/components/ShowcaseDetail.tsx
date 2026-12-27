import {
  SHOWCASE_LINK_REL,
  isPublicShowcase,
  USE_CASE_LABELS,
} from '~/utils/showcase.shared'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  CodeIcon,
} from '@phosphor-icons/react'
import { Button } from '~/ui'
import { twMerge } from 'tailwind-merge'
import { findLibrary } from '~/libraries'
import { ShowcaseCard } from './ShowcaseCard'
import { ShowcaseImage } from './ShowcaseImage'
import type { PublicShowcase, ShowcaseUseCase } from '~/db/types'

interface ShowcaseDetailProps {
  showcase: PublicShowcase
  related: Array<{ showcase: PublicShowcase }>
}

export function ShowcaseDetail({ showcase, related }: ShowcaseDetailProps) {
  const isPublished = isPublicShowcase(showcase)
  const showcaseLibraries = showcase.libraries
    .map(findLibrary)
    .filter((lib) => lib !== undefined)

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <div className="max-w-4xl mx-auto px-4 py-8 wrap-anywhere">
        {/* Back link */}
        <Link
          to={isPublished ? '/showcase' : '/account/submissions'}
          className="inline-flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white mb-6"
        >
          <ArrowLeftIcon className="w-4 h-4" />
          {isPublished ? 'Back to Showcase' : 'My applications'}
        </Link>
        {!isPublished && (
          <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
            Private preview. Only you and the TanStack team can see this
            application.
          </p>
        )}

        {/* Hero Screenshot */}
        <div className="relative rounded-xl overflow-hidden bg-white dark:bg-gray-900 shadow-lg mb-8">
          <ShowcaseImage
            src={showcase.screenshotUrl}
            sizes="(min-width: 896px) 864px, 100vw"
            widths={[800, 1200, 1800]}
            aspectRatio={16 / 9}
            alt={`${showcase.name} screenshot`}
            className="w-full aspect-video object-cover"
          />
        </div>

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
          <div className="flex items-start gap-4">
            {showcase.logoUrl && (
              <ShowcaseImage
                src={showcase.logoUrl}
                sizes="56px"
                widths={[80, 160]}
                aspectRatio={1}
                alt=""
                className="w-14 h-14 rounded-xl object-cover shadow-md shrink-0"
              />
            )}
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white">
                {showcase.name}
              </h1>
              <p className="text-gray-600 dark:text-gray-400 mt-1">
                {showcase.tagline}
              </p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            {showcase.sourceUrl && showcase.sourceUrl !== showcase.url && (
              <Button
                as="a"
                href={showcase.sourceUrl}
                target="_blank"
                rel={SHOWCASE_LINK_REL}
                className="px-4 py-2 text-sm"
              >
                View Source
                <CodeIcon className="w-4 h-4" />
              </Button>
            )}
            <Button
              as="a"
              href={showcase.url}
              target="_blank"
              rel={SHOWCASE_LINK_REL}
              className="px-4 py-2 text-sm bg-gray-900 dark:bg-white text-white dark:text-gray-900 border-gray-900 dark:border-white hover:bg-gray-700 dark:hover:bg-gray-200"
            >
              Visit Site
              <ArrowSquareOutIcon className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Description */}
        {showcase.description && (
          <div className="mb-8">
            <p className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
              {showcase.description}
            </p>
          </div>
        )}

        {/* Libraries */}
        <div className="mb-6">
          <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">
            Built with
          </h2>
          <div className="flex flex-wrap gap-2">
            {showcaseLibraries.map((lib) => (
              <Link
                key={lib.id}
                to={lib.to}
                className={twMerge(
                  'inline-flex items-center px-3 py-1.5 rounded-full text-sm font-medium transition-colors',
                  'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700',
                  lib.textStyle,
                )}
              >
                {lib.name}
              </Link>
            ))}
          </div>
        </div>

        {/* Use Cases */}
        {showcase.useCases && showcase.useCases.length > 0 && (
          <div className="mb-8">
            <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">
              Use Cases
            </h2>
            <div className="flex flex-wrap gap-2">
              {showcase.useCases.map((useCase: ShowcaseUseCase) => (
                <span
                  key={useCase}
                  className="inline-flex items-center px-3 py-1.5 rounded-full text-sm font-medium bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300"
                >
                  {USE_CASE_LABELS[useCase] || useCase}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Related Projects */}
        {related.length > 0 && (
          <div className="mt-12 pt-8 border-t border-gray-200 dark:border-gray-800">
            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-6">
              More Projects
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {related.map(({ showcase: relatedShowcase }) => (
                <ShowcaseCard
                  key={relatedShowcase.id}
                  showcase={relatedShowcase}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
