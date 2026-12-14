import * as Sentry from '@sentry/tanstackstart-react'
import { getLiveRuntimeConfig } from '~/utils/analytics/live.functions'
import {
  resumeVisitorChat,
  startLivePresence,
} from '~/utils/analytics/live-browser'
import * as React from 'react'
import {
  createRootRouteWithContext,
  RouterContextProvider,
  useMatches,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  defaultStringifySearch,
} from '@tanstack/react-router'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import {
  ConsentBanner,
  ConsentBannerTrigger,
  InthProvider,
  type InthProviderProps,
  useConsent,
  useExplicitChoice,
} from '@inth/tanstack-start'
import { consentLoaderOptions } from '@inth/tanstack-start/server'
import { createThemeCss, type HighlightTheme } from '@tanstack/highlight/theme'
import { auroraXTheme } from '@tanstack/highlight/themes/aurora-x'
import { githubLightTheme } from '@tanstack/highlight/themes/github-light'
import '~/styles/site.css'
import {
  canonicalUrl,
  getCanonicalPath,
  seo,
  shouldIndexPath,
} from '~/utils/seo'
import ogImage from '~/images/og.png'
const LazyAppDevtools = import.meta.env.DEV
  ? React.lazy(() =>
      import('~/components/AppDevtools').then((m) => ({
        default: m.AppDevtools,
      })),
    )
  : null
import { NotFound } from '~/components/NotFound'
import { DefaultCatchBoundary } from '~/components/DefaultCatchBoundary'
import { SearchProvider } from '~/contexts/SearchContext'
import { ToastProvider } from '~/components/ToastProvider'
import { LoginModalProvider } from '~/contexts/LoginModalContext'
import { LibrariesOverlayProvider } from '~/contexts/LibrariesOverlayContext'

import { Spinner } from '~/components/Spinner'
import { ThemeProvider, useHtmlClass } from '~/components/ThemeProvider'
import { Navbar } from '~/components/Navbar'
import { Footer } from '~/components/Footer'
import { ProductScarf } from '~/components/ProductScarf'
const BuilderRouteContent = React.lazy(() =>
  import('~/chat/components/projects/Loading').then((module) => ({
    default: module.BuilderRouteContent,
  })),
)
import { THEME_COLORS } from '~/utils/utils'
import { trackPageView } from '~/utils/analytics'
import { setGoogleAnalyticsConsent } from '~/utils/analytics/providers/google'
import {
  setScarfAllowed,
  trackScarfClipboardEvent,
  trackScarfDownloadClick,
  trackScarfExternalLinkClick,
  trackScarfExternalLinkHoverIntent,
  trackScarfPageView,
} from '~/utils/analytics/scarf'
import { createPartnerPlacementSessionSeed } from '~/utils/partner-placement'
import { consentCategories, consentScripts } from '~/utils/consent'
import { getConsentState } from '~/utils/consent.functions'
import { twMerge } from 'tailwind-merge'
import { DOCS_WIDTH_BOOTSTRAP } from '~/utils/docs-width'

const THEME_BOOTSTRAP = `(function(){try{var t=localStorage.getItem('theme')||'auto';var v=['light','dark','auto'].includes(t)?t:'auto';var r=v==='auto'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):v;if(document.documentElement){document.documentElement.classList.add(r);if(v==='auto')document.documentElement.classList.add('auto');document.documentElement.style.colorScheme=r}}catch(e){if(document.documentElement){var r=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.classList.add(r,'auto');document.documentElement.style.colorScheme=r}}})()`

// The policy in Inth sets the banner's shape: a bottom bar on every page, laid
// out by Inth. On large windows the homepage bar replaces the stats strip under
// the hero and sticks below the navbar once scrolled there (see the consent
// block in app.css). These options only bring the banner onto the site's
// type and buttons.
const CONSENT_UI_OPTIONS: InthProviderProps['options'] = {
  consentCategories,
  components: {
    banner: {
      title: { className: 'font-ds-display font-semibold' },
    },
    description: {
      dialog: { className: 'text-ds-body-sm' },
    },
    dialog: {
      title: { className: 'font-ds-display font-semibold text-ds-heading-4' },
    },
    // Drop the margin Inth adds on top of the footer's own padding, which
    // left a gap under the categories that looked like a missing row.
    manager: {
      actions: { className: 'mt-0' },
    },
    // The site's Button (src/components/ds/ui): primary is the inverse pill,
    // secondary the ghost one. Inth decides which action gets which: in the
    // banner, Customize is primary and Reject/Accept are secondary.
    // Narrower padding on phones: the bottom bar puts all three actions in one
    // row at 390px, and "Customize" wrapped with the full padding.
    button: {
      primary: {
        className:
          'rounded-full corner-squircle border border-background-inverse bg-background-inverse px-3 py-2 text-sm sm:px-4 font-medium text-text-inverse shadow-[0_1px_2px_0_rgba(0,0,0,0.12),inset_0_1px_0_0_rgba(255,255,255,0.18)] transition-[transform,box-shadow,background-color] duration-150 ease-out hover:-translate-y-px hover:bg-background-inverse/90 hover:shadow-[0_6px_16px_-4px_rgba(0,0,0,0.28),inset_0_1px_0_0_rgba(255,255,255,0.25)] active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-1 focus-visible:ring-offset-background-default',
      },
      secondary: {
        className:
          'rounded-full corner-squircle border border-border-default bg-transparent px-3 py-2 text-sm sm:px-4 font-medium text-text-primary shadow-none transition-[box-shadow,background-color,border-color] duration-150 ease-out hover:border-border-strong hover:bg-background-subtle hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-offset-1 focus-visible:ring-offset-background-default',
      },
    },
  },
}

const DOCUMENT_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=0, must-revalidate',
  'Cloudflare-CDN-Cache-Control': 'no-store',
}
const tanstackNeutralDarkTheme = {
  ...auroraXTheme,
  background: '#111111',
  foreground: '#d4d4d4',
  name: 'tanstack-neutral-dark',
  tokens: {
    ...auroraXTheme.tokens,
    comment: '#a3a3a3',
    meta: '#737373',
    token: '#d4d4d4',
  },
} satisfies HighlightTheme
const HIGHLIGHT_THEME_CSS = createThemeCss({
  light: githubLightTheme,
  dark: tanstackNeutralDarkTheme,
  darkSelector: '.dark',
})

type CanonicalHeadMatch = {
  pathname: string
  search: Record<string, unknown>
  staticData?: {
    includeSearchInCanonical?: boolean
    ownsCanonicalLink?: boolean
  }
}

function getCanonicalHeadTags(matches: ReadonlyArray<CanonicalHeadMatch>): {
  links: Array<React.JSX.IntrinsicElements['link']>
  meta: Array<React.JSX.IntrinsicElements['meta']>
} {
  const lastMatch = matches[matches.length - 1]
  const canonicalPath = lastMatch?.pathname ?? '/'
  const includeSearchInCanonical = matches.some(
    (match) => match.staticData?.includeSearchInCanonical === true,
  )
  // Routes whose canonical depends on loader data (e.g. old-version docs
  // canonicalizing to /latest) emit their own URL tags from their head().
  // The root must not also emit them — the router does not dedupe links, and
  // this head only sees pre-loader match snapshots, so it can't compute the
  // override itself.
  const ownsCanonicalLink = matches.some(
    (match) => match.staticData?.ownsCanonicalLink === true,
  )
  const canonicalSearch =
    includeSearchInCanonical && lastMatch
      ? defaultStringifySearch(lastMatch.search)
      : ''
  const preferredCanonicalPath = getCanonicalPath(canonicalPath)
  const pageUrl = canonicalUrl(
    preferredCanonicalPath ?? canonicalPath,
    canonicalSearch,
  )

  return {
    links:
      preferredCanonicalPath && !ownsCanonicalLink
        ? [
            {
              rel: 'canonical',
              href: canonicalUrl(preferredCanonicalPath, canonicalSearch),
            },
          ]
        : [],
    meta: [
      ...(!ownsCanonicalLink
        ? [
            { property: 'og:url', content: pageUrl },
            { name: 'twitter:url', content: pageUrl },
          ]
        : []),
      ...(!shouldIndexPath(canonicalPath)
        ? [{ name: 'robots', content: 'noindex, nofollow' }]
        : []),
    ],
  }
}

class OptionalDevtoolsBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: Error) {
    if (import.meta.env.DEV) {
      console.warn('TanStack Devtools failed to load', error)
    }
  }

  render() {
    if (this.state.hasError) {
      return null
    }

    return this.props.children
  }
}

const LIVE_RUNTIME_CONFIG_DISABLED = {
  presenceEnabled: false,
  chatEnabled: false,
}

// Live presence/chat is optional. A failure here must not put the root route
// (and therefore the whole site) into its error state, but it is still
// reported so the underlying problem stays visible.
async function loadLiveRuntimeConfig() {
  try {
    return await getLiveRuntimeConfig()
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: 'live-config' } })
    return LIVE_RUNTIME_CONFIG_DISABLED
  }
}

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  ...consentLoaderOptions,
  loader: async () => {
    return {
      live: await loadLiveRuntimeConfig(),
      partnerPlacementSessionSeed: createPartnerPlacementSessionSeed(),
      consent: await getConsentState(),
    }
  },
  head: ({ matches }) => {
    const canonicalHeadTags = getCanonicalHeadTags(matches)

    return {
      meta: [
        {
          charSet: 'utf-8',
        },
        {
          name: 'viewport',
          content: 'width=device-width, initial-scale=1',
        },
        {
          name: 'theme-color',
          content: THEME_COLORS.light,
          media: '(prefers-color-scheme: light)',
        },
        {
          name: 'theme-color',
          content: THEME_COLORS.dark,
          media: '(prefers-color-scheme: dark)',
        },
        ...seo({
          title:
            'TanStack | High Quality Open-Source Software for Web Developers',
          description: `Headless, type-safe, powerful utilities for complex workflows like Data Management, Data Visualization, Charts, Tables, and UI Components.`,
          image: `https://tanstack.com${ogImage}`,
          keywords:
            'tanstack,react,reactjs,react query,react table,open source,open source software,oss,software',
        }),
        ...canonicalHeadTags.meta,
      ],
      links: [
        ...canonicalHeadTags.links,
        {
          rel: 'preload',
          href: '/fonts/Inter-latin.woff2',
          as: 'font',
          type: 'font/woff2',
          crossOrigin: 'anonymous',
        },
        // Bricolage Grotesque (display) and IBM Plex Mono (code) are
        // self-hosted in src/styles/app.css without a preload. Measured on
        // throttled mobile, preloading Bricolage delayed first paint by about
        // 250 ms and still arrived after it.
        {
          rel: 'apple-touch-icon',
          sizes: '180x180',
          href: '/apple-touch-icon.png',
        },
        {
          rel: 'icon',
          type: 'image/svg+xml',
          href: '/favicon-light.svg',
          media: '(prefers-color-scheme: light)',
        },
        {
          rel: 'icon',
          type: 'image/svg+xml',
          href: '/favicon-dark.svg',
          media: '(prefers-color-scheme: dark)',
        },
        {
          rel: 'icon',
          type: 'image/png',
          sizes: '32x32',
          href: '/favicon-32x32.png',
        },
        {
          rel: 'icon',
          type: 'image/png',
          sizes: '16x16',
          href: '/favicon-16x16.png',
        },
        {
          rel: 'manifest',
          href: matches.some(
            (match) =>
              match.pathname === '/chat' || match.pathname.startsWith('/chat/'),
          )
            ? '/chat/manifest.webmanifest'
            : '/site.webmanifest',
        },
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
      ],
    }
  },
  headers: () => DOCUMENT_CACHE_HEADERS,
  staleTime: Infinity,
  shellComponent: ShellComponent,
  errorComponent: DefaultCatchBoundary,
  notFoundComponent: () => <NotFound />,
})

function ShellComponent({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const { queryClient } = Route.useRouteContext()
  const consent = Route.useLoaderData()?.consent
  const hasBaseParent = useMatches({
    select: (matches) => matches.find((d) => d.staticData?.baseParent),
  })

  const isNavigating = useRouterState({
    select: (s) => s.status === 'pending',
  })
  const pathname = useRouterState({
    select: (s) => s.location.pathname,
  })

  const [canShowDevtools, setCanShowDevtools] = React.useState(false)
  const [showNavigationSpinner, setShowNavigationSpinner] =
    React.useState(false)

  React.useEffect(() => {
    const timeout = setTimeout(() => {
      setCanShowDevtools(true)
    }, 2000)

    return () => {
      clearTimeout(timeout)
    }
  }, [])

  React.useEffect(() => {
    if (!isNavigating) {
      setShowNavigationSpinner(false)
      return
    }

    const timeout = window.setTimeout(() => {
      setShowNavigationSpinner(true)
    }, 1000)

    return () => {
      window.clearTimeout(timeout)
    }
  }, [isNavigating])

  const showDevtools = import.meta.env.DEV && canShowDevtools

  const hideNavbar = useMatches({
    select: (s) => s.some((d) => d.staticData?.showNavbar === false),
  })
  const hideFooter =
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/builder' ||
    pathname.startsWith('/builder/') ||
    pathname === '/chat' ||
    pathname.startsWith('/chat/')

  const htmlClass = useHtmlClass()
  // A failed root loader still needs a document for the error boundary.
  // Without a policy, leave out the provider and all tracking scripts.
  if (!consent) {
    return (
      <html lang="en" className={htmlClass} suppressHydrationWarning>
        <head>
          <HeadContent />
        </head>
        <body>
          <RouterContextProvider router={router}>
            {children}
          </RouterContextProvider>
          <Scripts />
        </body>
      </html>
    )
  }

  const routeContent = (
    <React.Suspense fallback={null}>
      {pathname === '/builder' || pathname.startsWith('/builder/') ? (
        <BuilderRouteContent pathname={pathname}>
          {children}
        </BuilderRouteContent>
      ) : (
        children
      )}
    </React.Suspense>
  )

  return (
    <html lang="en" className={htmlClass} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }}
          suppressHydrationWarning
        />
        <script dangerouslySetInnerHTML={{ __html: DOCS_WIDTH_BOOTSTRAP }} />
        <HeadContent />
        <style
          id="tanstack-highlight-theme"
          dangerouslySetInnerHTML={{ __html: HIGHLIGHT_THEME_CSS }}
        />
        {hasBaseParent ? <base target="_parent" /> : null}
      </head>
      <body className="overflow-x-hidden">
        <RouterContextProvider router={router}>
          <InthProvider
            state={consent}
            scripts={consentScripts}
            options={CONSENT_UI_OPTIONS}
          >
            <QueryClientProvider client={queryClient}>
              <ThemeProvider>
                <SearchProvider
                  enabled={
                    pathname !== '/chat' && !pathname.startsWith('/chat/')
                  }
                >
                  <LoginModalProvider>
                    <ToastProvider>
                      <PageViewTracker />
                      <ProductScarf />
                      <LibrariesOverlayProvider>
                        {hideNavbar ? (
                          routeContent
                        ) : (
                          <Navbar>
                            {routeContent}
                            {hideFooter ? null : <Footer />}
                          </Navbar>
                        )}
                      </LibrariesOverlayProvider>
                      {showDevtools && LazyAppDevtools ? (
                        <OptionalDevtoolsBoundary>
                          <React.Suspense fallback={null}>
                            <LazyAppDevtools />
                          </React.Suspense>
                        </OptionalDevtoolsBoundary>
                      ) : null}
                      <div
                        aria-hidden="true"
                        className={twMerge(
                          'pointer-events-none fixed top-0 left-0 z-99999999 h-[320px] w-full select-none',
                        )}
                      >
                        <div
                          className={twMerge(
                            'absolute top-0 w-full h-80 rounded-[100%] bg-amber-500/30 blur-3xl transition-all duration-500 dark:bg-sky-400/25',
                            showNavigationSpinner
                              ? '-translate-y-1/2 opacity-100'
                              : '-translate-y-full opacity-0',
                          )}
                        />
                        <div
                          className={twMerge(
                            'absolute top-6 left-1/2 -translate-x-1/2 rounded-full bg-white/75 p-2 shadow-lg backdrop-blur-lg transition-all duration-300 dark:bg-slate-900/40',
                            showNavigationSpinner
                              ? 'translate-y-0 opacity-100'
                              : '-translate-y-6 opacity-0',
                          )}
                        >
                          {isNavigating && showNavigationSpinner ? (
                            <Spinner className="text-4xl" />
                          ) : null}
                        </div>
                      </div>
                    </ToastProvider>
                  </LoginModalProvider>
                </SearchProvider>
              </ThemeProvider>
            </QueryClientProvider>
            {/* Embeds render inside other sites' iframes; keep them clear. */}
            {hasBaseParent ? null : (
              <>
                <ConsentBanner />
                {hideFooter ? (
                  <ConsentBannerTrigger
                    showWhen="after-consent"
                    size="sm"
                    icon="settings"
                  />
                ) : null}
              </>
            )}
          </InthProvider>
          <Scripts />
        </RouterContextProvider>
      </body>
    </html>
  )
}

/**
 * The single source of `page_view` events: one on initial load and one per
 * SPA navigation. gtag config runs with `send_page_view: false`, and GA4's
 * enhanced-measurement "page changes based on browser history events" must
 * stay disabled on the web stream, or navigations are counted twice.
 */
function PageViewTracker() {
  // The shell renders even when the root loader failed or hasn't resolved,
  // so loader data may be missing here. Live features default to off.
  const live = Route.useLoaderData()?.live
  const presenceEnabled = live?.presenceEnabled === true
  const chatEnabled = live?.chatEnabled === true
  const analyticsAllowed = useConsent('analytics')
  const hasChoice = useExplicitChoice() !== null
  const analyticsDenied = hasChoice && !analyticsAllowed
  const pagePath = useRouterState({
    select: (s) => {
      if (!s.resolvedLocation) {
        return null
      }

      const pathname = s.resolvedLocation.pathname || '/'
      const search = s.resolvedLocation.searchStr || ''

      return `${pathname}${search}`
    },
  })
  // Apply the decision before page views and impression effects run.
  React.useLayoutEffect(() => {
    setGoogleAnalyticsConsent(
      analyticsAllowed ? true : analyticsDenied ? false : undefined,
    )
    setScarfAllowed(analyticsAllowed)
  }, [analyticsAllowed, analyticsDenied])

  React.useEffect(() => {
    if (import.meta.env.MODE === 'staging') return
    if (chatEnabled) void resumeVisitorChat().catch(() => {})
    const stopTrackingHoverIntent = trackScarfExternalLinkHoverIntent()
    document.addEventListener('click', trackScarfExternalLinkClick, true)
    document.addEventListener('click', trackScarfDownloadClick, true)
    document.addEventListener('copy', trackScarfClipboardEvent, true)
    document.addEventListener('paste', trackScarfClipboardEvent, true)
    return () => {
      stopTrackingHoverIntent()
      document.removeEventListener('click', trackScarfExternalLinkClick, true)
      document.removeEventListener('click', trackScarfDownloadClick, true)
      document.removeEventListener('copy', trackScarfClipboardEvent, true)
      document.removeEventListener('paste', trackScarfClipboardEvent, true)
    }
  }, [chatEnabled])

  // Presence sets the tanstack_live cookie, so it waits for Analytics consent
  // and stops (sending a leave) if the visitor withdraws it.
  React.useEffect(() => {
    if (!presenceEnabled || !analyticsAllowed) return
    return startLivePresence()
  }, [presenceEnabled, analyticsAllowed])

  React.useEffect(() => {
    // Keep pre-choice page views for Google, but discard them on rejection.
    if (pagePath !== null && !analyticsDenied) trackPageView(pagePath)
  }, [pagePath, analyticsDenied])

  React.useEffect(() => {
    // Scarf counts only the current page when Analytics becomes allowed.
    if (
      pagePath !== null &&
      analyticsAllowed &&
      import.meta.env.MODE !== 'staging'
    )
      trackScarfPageView(window.location.pathname)
  }, [pagePath, analyticsAllowed])

  return null
}
