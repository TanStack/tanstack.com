/**
 * Asks GitHub for an avatar close to the size it is drawn at, sharp on 2x
 * screens. Other image URLs are returned unchanged.
 *
 * Sizes go up in 72px steps so resizing the window rarely loads a new file.
 */
export function getGitHubAvatarUrl(src: string, displaySize: number) {
  const sizeParam = src.startsWith('https://avatars.githubusercontent.com/')
    ? 's'
    : /^https:\/\/github\.com\/[^/?#]+\.png$/.test(src)
      ? 'size'
      : undefined
  if (!sizeParam) return src

  const url = new URL(src)
  url.searchParams.set(sizeParam, String(Math.ceil(displaySize / 36) * 72))
  return url.href
}
