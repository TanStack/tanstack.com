// Our UploadThing app. Its id is public: it is in every uploaded image URL.
export const SHOWCASE_UPLOAD_BASE_URL = 'https://9hzqfznh4u.ufs.sh/f/'

export function isShowcaseImageKey(key: string) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(key)
}

/** Same-origin path for one of our uploads, because Cloudflare refuses to transform images from ufs.sh. */
export function getShowcaseImagePath(url: string) {
  if (!url.startsWith(SHOWCASE_UPLOAD_BASE_URL)) return undefined
  const key = url.slice(SHOWCASE_UPLOAD_BASE_URL.length)
  return isShowcaseImageKey(key) ? `/api/showcase-image/${key}` : undefined
}
