import assert from 'node:assert/strict'
import test from 'node:test'

import {
  queryHeroFreshness,
  queryHeroGaugeKeyframes,
} from '../src/components/landing/queryHeroGauge'

function shownAt(
  keyframes: ReturnType<typeof queryHeroGaugeKeyframes>,
  progress: number,
) {
  const end = Math.max(
    1,
    keyframes.findIndex((frame) => frame.offset >= progress),
  )
  const [a, b] = keyframes.slice(end - 1, end + 1).map((frame) => ({
    offset: frame.offset,
    value: 100 + Number(/translateX\((.*)%\)/.exec(frame.transform)?.[1]),
  }))
  assert.ok(a && b)
  return (
    a.value +
    ((b.value - a.value) * (progress - a.offset)) / (b.offset - a.offset)
  )
}

test('Query hero gauge keyframes follow the freshness curve at every moment', () => {
  for (const staleTime of [4000, 8000, 12000]) {
    for (const from of [0, 37.5, 95.8, 100]) {
      const keyframes = queryHeroGaugeKeyframes(from, staleTime)
      for (let elapsed = 0; elapsed <= staleTime; elapsed += 5) {
        const expected = queryHeroFreshness(from, staleTime, elapsed)
        const shown = shownAt(keyframes, elapsed / staleTime)
        assert.ok(
          Math.abs(shown - expected) < 0.1,
          `${staleTime}ms from ${from} at ${elapsed}ms: ${shown} vs ${expected}`,
        )
      }
    }
  }
})

test('Query hero gauge starts a refill where the bar stood and ends empty', () => {
  assert.equal(queryHeroFreshness(37.5, 4000, 0), 37.5)
  assert.equal(queryHeroFreshness(37.5, 4000, 500), 87.5)
  assert.equal(queryHeroFreshness(37.5, 4000, 4000), 0)
  assert.equal(queryHeroFreshness(37.5, 4000, 60_000), 0)
})
