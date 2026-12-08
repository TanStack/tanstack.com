import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Hydrate } from '@tanstack/react-start'
import { visible } from '@tanstack/react-start/hydration'
import { ArrowRightIcon } from '@phosphor-icons/react/ArrowRight'
import { Button } from '~/components/ds/ui'
import OssSponsors from '~/components/OssSponsors'
import { getOssSponsors } from '~/utils/sponsors.functions'
import {
  PartnerRuleHeading,
  PartnersPyramid,
  logoScaleClassName,
  ossTileSizeRange,
} from '~/components/PartnersPyramid'
import type { PartnerPlacement } from '~/utils/analytics'

type PartnersSponsorsContentProps = {
  analyticsPlacement: PartnerPlacement
  previousLinkAlign?: 'center' | 'end'
}

type PartnersSponsorsSectionProps = {
  analyticsPlacement?: PartnerPlacement
  className?: string
}

// Height the OSS grid settles at with the current sponsor list (~155 tiles),
// measured per breakpoint, so the page doesn't jump when the list loads.
const ossGridReservedHeight = 'h-[364px] sm:h-60 xl:h-64'

function OssSponsorsBand() {
  const { data: sponsors } = useQuery({
    queryKey: ['sponsors'],
    queryFn: () => getOssSponsors(),
    staleTime: 5 * 60 * 1000,
  })

  return (
    <div id="sponsors" className="scroll-mt-24">
      <PartnerRuleHeading>OSS Sponsors</PartnerRuleHeading>
      <div className="px-4 py-10">
        {sponsors?.length !== 0 ? (
          <div className="mx-auto mb-8 max-w-[calc(768px*var(--logo-scale))]">
            {sponsors ? (
              <OssSponsors
                sponsors={sponsors}
                tileSizeRange={ossTileSizeRange}
              />
            ) : (
              <div
                aria-hidden="true"
                className={`animate-pulse rounded-2xl bg-gray-200/70 dark:bg-gray-800/70 ${ossGridReservedHeight}`}
              />
            )}
          </div>
        ) : null}
        <p className="mx-auto max-w-(--breakpoint-sm) text-center text-ds-body-md text-text-secondary">
          <Link
            to="/partners"
            className="cursor-pointer rounded-sm underline decoration-border-strong underline-offset-4 transition-colors duration-150 ease-out hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            Learn more about partnerships.
          </Link>
        </p>
        <div className="mt-6 flex justify-center">
          <Button as="a" href="https://github.com/sponsors/tannerlinsley">
            Become a Sponsor
            <ArrowRightIcon className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}

export function PartnersSponsorsContent({
  analyticsPlacement,
  previousLinkAlign = 'center',
}: PartnersSponsorsContentProps) {
  return (
    <div
      id="partners"
      className={`scroll-mt-24 px-4 md:mx-auto lg:max-w-(--breakpoint-lg) xl:max-w-(--breakpoint-xl) ${logoScaleClassName}`}
    >
      <PartnersPyramid analyticsPlacement={analyticsPlacement} />
      <div className="mt-12">
        <OssSponsorsBand />
      </div>
      <div
        className={`mt-6 flex ${previousLinkAlign === 'end' ? 'justify-end' : 'justify-center'}`}
      >
        <Link to="/partners" search={{ status: 'inactive' }}>
          <Button as="span" variant="subtle-link" color="gray">
            View Previous Partners
            <ArrowRightIcon />
          </Button>
        </Link>
      </div>
    </div>
  )
}

function PartnersSponsorsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="px-4 lg:max-w-(--breakpoint-lg) md:mx-auto"
    >
      <div className="overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-800">
        {[2, 3].map((columns, band) => (
          <div key={`partner-band-${band}`}>
            <div className="h-10 animate-pulse bg-gray-200/70 dark:bg-gray-800/70" />
            <div
              className="grid gap-px bg-gray-200/70 dark:bg-gray-800/70"
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: columns * 2 }).map((_, index) => (
                <div
                  key={`partner-skeleton-${band}-${index}`}
                  className="min-h-[104px] animate-pulse bg-white/70 dark:bg-gray-950/60"
                />
              ))}
            </div>
          </div>
        ))}
        <div className="h-10 animate-pulse bg-gray-200/70 dark:bg-gray-800/70" />
        <div
          className={`animate-pulse bg-white/70 dark:bg-gray-950/60 ${ossGridReservedHeight}`}
        />
      </div>
    </div>
  )
}

export function PartnersSponsorsSection({
  analyticsPlacement = 'library_grid',
  className = '',
}: PartnersSponsorsSectionProps) {
  return (
    <section className={className}>
      <Hydrate
        when={visible({ rootMargin: '25%' })}
        fallback={<PartnersSponsorsSkeleton />}
      >
        <PartnersSponsorsContent analyticsPlacement={analyticsPlacement} />
      </Hydrate>
    </section>
  )
}
