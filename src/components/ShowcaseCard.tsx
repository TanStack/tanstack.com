import { SHOWCASE_LINK_REL } from '~/utils/showcase.shared'
import { Link } from '@tanstack/react-router'
import { twMerge } from 'tailwind-merge'
import { ArrowSquareOutIcon, CodeIcon } from '@phosphor-icons/react'
import { ShowcaseImage } from '~/components/ShowcaseImage'
import { findLibrary } from '~/libraries'
import type { PublicShowcase } from '~/db/types'

interface ShowcaseCardProps {
  showcase: PublicShowcase
  className?: string
}

export function ShowcaseCard({ showcase, className }: ShowcaseCardProps) {
  return (
    <div
      className={twMerge(
        'group relative rounded-xl corner-squircle overflow-hidden bg-white dark:bg-gray-900 shadow-sm hover:shadow-md transition-shadow border border-gray-200 dark:border-gray-700 flex flex-col h-full',
        className,
      )}
    >
      {/* Main link area - links to detail page */}
      <Link
        to="/showcase/$id"
        params={{ id: showcase.id }}
        className="flex-1 flex flex-col"
      >
        {/* Screenshot */}
        <div className="relative aspect-video overflow-hidden bg-gray-100 dark:bg-gray-900">
          <ShowcaseImage
            src={showcase.screenshotUrl}
            sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw"
            widths={[400, 800, 1200]}
            aspectRatio={16 / 9}
            alt=""
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
          {/* Logo overlay */}
          {showcase.logoUrl && (
            <div className="absolute bottom-3 left-3 w-10 h-10 rounded-lg bg-white dark:bg-gray-800 shadow-md overflow-hidden">
              <ShowcaseImage
                src={showcase.logoUrl}
                sizes="40px"
                widths={[80, 160]}
                aspectRatio={1}
                alt=""
                loading="lazy"
                decoding="async"
                className="w-full h-full object-cover"
              />
            </div>
          )}
        </div>

        {/* Content */}
        <div className="p-4 flex-1">
          <h3 className="font-bold text-lg text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
            {showcase.name}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1 line-clamp-2">
            {showcase.tagline}
          </p>
        </div>
      </Link>

      {/* Action buttons - separate from card link */}
      <div className="absolute top-3 right-3 flex gap-2">
        {showcase.sourceUrl && showcase.sourceUrl !== showcase.url && (
          <a
            href={showcase.sourceUrl}
            target="_blank"
            rel={SHOWCASE_LINK_REL}
            onClick={(e) => e.stopPropagation()}
            className="p-2 rounded-full bg-white/90 dark:bg-gray-800/90 shadow-sm hover:bg-white dark:hover:bg-gray-700 transition-colors"
            aria-label={`View source for ${showcase.name}`}
            title="View source code"
          >
            <CodeIcon className="w-4 h-4 text-gray-600 dark:text-gray-300" />
          </a>
        )}
        <a
          href={showcase.url}
          target="_blank"
          rel={SHOWCASE_LINK_REL}
          onClick={(e) => e.stopPropagation()}
          className="p-2 rounded-full bg-white/90 dark:bg-gray-800/90 shadow-sm hover:bg-white dark:hover:bg-gray-700 transition-colors"
          aria-label={`Visit ${showcase.name}`}
          title="Visit site"
        >
          <ArrowSquareOutIcon className="w-4 h-4 text-gray-600 dark:text-gray-300" />
        </a>
      </div>

      <div className="px-4 pb-4 flex flex-wrap gap-1.5 mt-auto">
        {showcase.libraries.slice(0, 3).map((libId) => {
          const lib = findLibrary(libId)
          return (
            <span
              key={libId}
              className="px-2 py-0.5 text-xs font-medium rounded-full bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300"
            >
              {lib?.name?.replace('TanStack ', '') || libId}
            </span>
          )
        })}
        {showcase.libraries.length > 3 && (
          <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-gray-100 dark:bg-gray-700 text-gray-500">
            +{showcase.libraries.length - 3}
          </span>
        )}
      </div>
    </div>
  )
}

export function ShowcaseCardSkeleton() {
  return (
    <div className="rounded-xl corner-squircle overflow-hidden bg-white dark:bg-gray-800 shadow-sm border border-gray-200 dark:border-gray-700 animate-pulse">
      <div className="aspect-video bg-gray-200 dark:bg-gray-700" />
      <div className="p-4">
        <div className="h-6 bg-gray-200 dark:bg-gray-700 rounded w-3/4" />
        <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-full mt-2" />
        <div className="flex gap-1.5 mt-3">
          <div className="h-5 w-16 bg-gray-200 dark:bg-gray-700 rounded-full" />
          <div className="h-5 w-14 bg-gray-200 dark:bg-gray-700 rounded-full" />
        </div>
      </div>
    </div>
  )
}
