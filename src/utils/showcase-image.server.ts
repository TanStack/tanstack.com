import { scheduleHostRuntimeTask } from '~/server/runtime/host.server'
import { isShowcaseImageKey, SHOWCASE_UPLOAD_BASE_URL } from './showcase-image'

// The upload limit.
const MAX_BYTES = 4 * 1024 * 1024
// A Worker has 128 MB. Above this, cards show the original image instead.
const MAX_DOWNLOADING_BYTES = 48 * 1024 * 1024
let downloadingBytes = 0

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
            : downloadingBytes + length > MAX_DOWNLOADING_BYTES
              ? 503
              : 200

  if (status !== 200) {
    await upstream.body?.cancel()
    return refuse(status)
  }

  // Read the whole image first. The Worker runtime ends a wrapped stream normally
  // when its source is cut, so half an image would look complete and be cached.
  downloadingBytes += length
  const download = upstream
    .arrayBuffer()
    .catch(() => undefined)
    .finally(() => {
      downloadingBytes -= length
    })
  // When the visitor leaves, the runtime drops the request. Without this, the
  // bytes above would then count as downloading for as long as the isolate lives.
  scheduleHostRuntimeTask(() => download)
  const image = await download
  if (!image) return refuse(502)

  return new Response(image, {
    headers: {
      // The same lifetime as ufs.sh, so that a deleted upload disappears.
      'Cache-Control': 'public, max-age=86400',
      'Content-Length': String(length),
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
