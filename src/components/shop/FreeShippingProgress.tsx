import { useId } from 'react'
import { freeShippingMessage, freeShippingProgress } from '~/utils/shop-addons'
import type { CartDetail } from '~/utils/shopify-queries'

export function FreeShippingProgress({ cart }: { cart: CartDetail }) {
  const labelId = useId()
  const progress = freeShippingProgress(cart)
  const percent = progress.unlocked
    ? 100
    : Math.min(
        100,
        Math.round((progress.subtotalCents / progress.thresholdCents) * 100),
      )
  const message = freeShippingMessage(progress)

  return (
    <div className="flex flex-col gap-1.5">
      <p id={labelId} className="text-sm text-shop-text">
        {message}
      </p>
      <div
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-shop-line"
      >
        <div
          className="h-full rounded-full bg-shop-accent motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}
