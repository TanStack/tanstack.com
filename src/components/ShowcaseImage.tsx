import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { getOptimizedImageUrl } from '~/utils/optimizedImage'
import { getShowcaseImagePath } from '~/utils/showcase-image'

type ShowcaseImageProps = Omit<
  ComponentProps<'img'>,
  'src' | 'srcSet' | 'ref' | 'onError'
> & {
  src: string
  alt: string
  sizes: string
  /** Pixel widths to offer the browser, smallest first. */
  widths: Array<number>
  aspectRatio: number
}

export function ShowcaseImage({
  src,
  alt,
  sizes,
  widths,
  aspectRatio,
  ...props
}: ShowcaseImageProps) {
  const [failedSrc, setFailedSrc] = useState<string>()
  const ref = useRef<HTMLImageElement>(null)
  // The image can fail before hydration, when onError is not attached yet. Check
  // in an effect: a state change in a ref callback makes hydration start over.
  useEffect(() => {
    if (ref.current?.complete && !ref.current.naturalWidth) setFailedSrc(src)
  }, [src])
  const path = failedSrc === src ? undefined : getShowcaseImagePath(src)

  if (!path)
    return (
      <img {...props} key={src} src={src} alt={alt} suppressHydrationWarning />
    )

  const resize = (width: number) =>
    getOptimizedImageUrl(path, {
      width,
      height: Math.round(width / aspectRatio),
      fit: 'crop',
    })

  return (
    <img
      {...props}
      key={path}
      // Without this, hydration compares the attributes on a detached image, and
      // that image downloads `src` at once, without lazy loading.
      suppressHydrationWarning
      ref={ref}
      onError={() => setFailedSrc(src)}
      sizes={sizes}
      srcSet={widths.map((width) => `${resize(width)} ${width}w`).join(', ')}
      src={resize(widths[0])}
      alt={alt}
    />
  )
}
