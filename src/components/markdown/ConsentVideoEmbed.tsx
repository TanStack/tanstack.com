import type * as React from 'react'
import { ConsentGate } from '@inth/tanstack-start'
import { ArrowUpRightIcon } from '@phosphor-icons/react/ArrowUpRight'
import { PlayCircleIcon } from '@phosphor-icons/react/PlayCircle'
import { YoutubeLogoIcon } from '@phosphor-icons/react/YoutubeLogo'
import { Button } from '~/components/ds/ui'
import { normalizePublicHttpUrl } from '~/utils/url-boundary'

const videoHosts = [
  {
    name: 'YouTube',
    Icon: YoutubeLogoIcon,
    hosts: ['youtube.com', 'youtube-nocookie.com'],
    watchUrl: (url: URL) => {
      const id = url.pathname.match(/^\/embed\/([\w-]+)/)?.[1]
      const list = url.searchParams.get('list')
      if (id === 'videoseries')
        return list
          ? `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`
          : null
      return id ? `https://www.youtube.com/watch?v=${id}` : null
    },
  },
  {
    name: 'Vimeo',
    Icon: PlayCircleIcon,
    hosts: ['player.vimeo.com'],
    watchUrl: (url: URL) => {
      const id = url.pathname.match(/^\/video\/(\d+)/)?.[1]
      const hash = url.searchParams.get('h')
      return id
        ? `https://vimeo.com/${id}${hash ? `/${encodeURIComponent(hash)}` : ''}`
        : null
    },
  },
]

export function getVideoEmbed(src: string | undefined) {
  if (!src) return null
  if (src.startsWith('//')) src = `https:${src}`
  const normalized = normalizePublicHttpUrl(src)
  if (!normalized) return null
  const url = new URL(normalized)
  const host = videoHosts.find((video) =>
    video.hosts.some(
      (name) => url.hostname === name || url.hostname.endsWith(`.${name}`),
    ),
  )
  return host
    ? { provider: host.name, Icon: host.Icon, watchUrl: host.watchUrl(url) }
    : null
}

/**
 * A YouTube or Vimeo embed from markdown. The players can set advertising
 * identifiers, so the iframe only mounts while marketing is allowed; until
 * then the placeholder links to privacy settings and to the video itself.
 */
export function ConsentVideoEmbed({
  provider,
  Icon,
  watchUrl,
  title,
  iframeProps,
}: NonNullable<ReturnType<typeof getVideoEmbed>> & {
  title: string
  iframeProps: React.IframeHTMLAttributes<HTMLIFrameElement>
}) {
  return (
    <ConsentGate
      category="marketing"
      className="not-prose my-6 aspect-video w-full overflow-hidden rounded-xl"
      placeholder={
        <ConsentGate.Root className="flex h-full w-full flex-col items-center justify-center gap-4 rounded-xl border border-border-subtle bg-background-subtle p-6 text-center shadow-none">
          <Icon
            aria-hidden="true"
            weight="fill"
            className="size-10 text-text-muted"
          />
          <div className="max-w-md space-y-1">
            <p className="font-ds-display text-ds-heading-6 font-semibold text-text-primary">
              {title}
            </p>
            <p className="text-ds-body-sm text-text-secondary">
              {provider} can set marketing cookies, so this video plays here
              once you allow marketing in your privacy settings.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <ConsentGate.Button category="marketing">
              Privacy settings
            </ConsentGate.Button>
            {watchUrl ? (
              <Button
                as="a"
                href={watchUrl}
                target="_blank"
                rel="noreferrer"
                variant="link"
              >
                Watch on {provider}
                <ArrowUpRightIcon aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </div>
        </ConsentGate.Root>
      }
    >
      <iframe
        title={title}
        {...iframeProps}
        className="h-full w-full border-0"
      />
    </ConsentGate>
  )
}
