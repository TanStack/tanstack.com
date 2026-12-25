import { useState, type ComponentProps } from 'react'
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
  const path = failedSrc === src ? undefined : getShowcaseImagePath(src)

  // Keep `props` (with `loading`) before `src`: hydration copies the attributes
  // to a detached image in this order, and an image without `loading="lazy"`
  // starts its download as soon as it has a `src`.
  if (!path) return <img {...props} key={src} src={src} alt={alt} />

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
      // The image can fail before hydration, when onError is not attached yet.
      ref={(image) => {
        if (image?.complete && !image.naturalWidth) setFailedSrc(src)
      }}
      onError={() => setFailedSrc(src)}
      sizes={sizes}
      srcSet={widths.map((width) => `${resize(width)} ${width}w`).join(', ')}
      src={resize(widths[0])}
      alt={alt}
    />
  )
}
