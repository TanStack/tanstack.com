import { isShowcaseImageKey, SHOWCASE_UPLOAD_BASE_URL } from './showcase-image'

// Uploads are limited to 4 MB.
const MAX_BYTES = 8 * 1024 * 1024
const TIMEOUT_MS = 15_000
// No SVG: it can run scripts when it is opened from our origin.
const RASTER_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
])

function refuse(status: number) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export async function readShowcaseImage(key: string, fetchImage = fetch) {
  if (!isShowcaseImageKey(key)) return refuse(404)

  let upstream: Response
  try {
    upstream = await fetchImage(`${SHOWCASE_UPLOAD_BASE_URL}${key}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    return refuse(502)
  }

  const type = upstream.headers.get('content-type')?.split(';')[0].trim() ?? ''
  const length = Number(upstream.headers.get('content-length'))
  const status =
    upstream.status === 404
      ? 404
      : upstream.status !== 200 || !length
        ? 502
        : !RASTER_TYPES.has(type)
          ? 415
          : length > MAX_BYTES
            ? 413
            : 200

  if (status !== 200) {
    await upstream.body?.cancel()
    return refuse(status)
  }

  return new Response(upstream.body, {
    headers: {
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Length': String(length),
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
