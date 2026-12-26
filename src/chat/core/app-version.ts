export function availableAppBuild(
  current: string,
  value: unknown,
): string | undefined {
  if (current === 'development' || !value || typeof value !== 'object') return
  const build = (value as { build?: unknown }).build
  if (
    typeof build === 'string' &&
    /^[a-f0-9]{64}$/.test(build) &&
    build !== current
  )
    return build
}
