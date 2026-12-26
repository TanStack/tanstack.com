import type { Format } from '@number-flow/react'
import { useHydrated } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useInView } from '~/hooks/useInView'
import { HomeStatNumber } from './HomeStatNumber'

export function LiveDownloadCount({
  value,
  ratePerDay,
  fetchedAt,
  format,
}: {
  value: number
  ratePerDay: number
  fetchedAt: number
  format?: Format
}) {
  // During server render and hydration the sample stays at 0 so the markup
  // matches. A count mounted later on the client starts from the current time,
  // so it does not fall back to the fetched total until the first tick.
  const hydrated = useHydrated()
  const [sampledAt, setSampledAt] = useState(() => (hydrated ? Date.now() : 0))
  // The number swaps elements when it hydrates, so observe a span that stays.
  // The margin updates a returning count just before it can be seen.
  const rootRef = useRef<HTMLSpanElement>(null)
  const inView = useInView(rootRef, { rootMargin: '100px' })
  const isLive = inView && ratePerDay > 0 && fetchedAt > 0

  useEffect(() => {
    if (!isLive) return

    const tick = () => {
      if (!document.hidden) {
        setSampledAt(Date.now())
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [isLive])

  const elapsedSeconds = Math.max(0, Math.floor((sampledAt - fetchedAt) / 1000))

  return (
    <span ref={rootRef}>
      <HomeStatNumber
        value={Math.round(value + (ratePerDay * elapsedSeconds) / 86_400)}
        format={format}
        transformTiming={{ duration: 450, easing: 'ease-out' }}
      />
    </span>
  )
}
