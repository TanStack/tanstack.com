// How long a written row takes to sweep back up to its freshness value.
export const queryHeroRefillMs = 500

/**
 * Percent of the bar filled `elapsed` ms after a cache write. A write sweeps the
 * bar from wherever it stood (`from`) up to the freshness the entry actually
 * has, so a mid-drain write does not collapse the bar before it climbs again.
 */
export function queryHeroFreshness(
  from: number,
  staleTime: number,
  elapsed: number,
) {
  const drained = Math.max(0, Math.min(100, (1 - elapsed / staleTime) * 100))
  const sweep = Math.min(1, elapsed / queryHeroRefillMs)
  return from + (drained - from) * sweep
}

/**
 * The same curve as keyframes over `staleTime`. The sweep is a parabola, so ten
 * linear segments track it to within 0.1%; the drain after it is a straight line.
 */
export function queryHeroGaugeKeyframes(from: number, staleTime: number) {
  const times = Array.from(
    { length: 11 },
    (_, step) => (step / 10) * queryHeroRefillMs,
  )
  return [...times, staleTime].map((time) => ({
    offset: time / staleTime,
    // Slides a full-width bar out of the clipped track instead of scaling it,
    // which would squash its rounded end.
    transform: `translateX(${queryHeroFreshness(from, staleTime, time) - 100}%)`,
  }))
}
