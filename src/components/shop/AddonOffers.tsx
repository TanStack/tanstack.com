import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { twMerge } from 'tailwind-merge'
import { useAddToCart, useCart } from '~/hooks/useCart'
import {
  addonVariantLabel,
  purchasableVariant,
  selectAddonRecommendations,
} from '~/utils/shop-addons'
import { formatMoney, shopifyImageUrl } from '~/utils/shopify-format'
import type { AddonRecommendation } from '~/utils/shopify-queries'
import { getProductRecommendations } from '~/utils/shop.functions'
import { ShopLabel, ShopMono } from './ui'

type AddonOffersProps = {
  productId: string
  layout: 'row' | 'grid'
  excludeHandle?: string
}

export function AddonOffers({
  productId,
  layout,
  excludeHandle,
}: AddonOffersProps) {
  const headingId = useId()
  const { cart } = useCart()
  const enabled = productId.startsWith('gid://shopify/Product/')
  const recommendations = useQuery({
    queryKey: ['shopify', 'recommendations', productId],
    queryFn: () => getProductRecommendations({ data: { productId } }),
    enabled,
    staleTime: 60_000,
  })

  if (!recommendations.data) return null

  const products = selectAddonRecommendations({
    complementary: recommendations.data.complementary,
    related: recommendations.data.related,
    cart,
    excludeHandles: excludeHandle ? [excludeHandle] : [],
  })
  if (products.length === 0) return null

  return (
    <section
      aria-labelledby={headingId}
      className={twMerge('flex flex-col gap-2.5', layout === 'grid' && 'mt-14')}
    >
      <ShopLabel as="h2" id={headingId}>
        Pairs well with
      </ShopLabel>
      <ul
        className={
          layout === 'row'
            ? 'flex flex-col gap-2'
            : 'grid grid-cols-2 gap-3 md:grid-cols-4'
        }
      >
        {products.map((product) => (
          <AddonCard key={product.id} product={product} layout={layout} />
        ))}
      </ul>
    </section>
  )
}

function AddonCard({
  product,
  layout,
}: {
  product: AddonRecommendation
  layout: 'row' | 'grid'
}) {
  const addToCart = useAddToCart()
  const variant = purchasableVariant(product)
  if (!variant) return null
  const label = addonVariantLabel(variant)
  const image = variant.image ?? product.featuredImage
  const name = label
    ? `Add ${product.title}, ${label}, to cart`
    : `Add ${product.title} to cart`

  const price = formatMoney(variant.price.amount, variant.price.currencyCode)
  const add = () =>
    addToCart.mutate({
      variantId: variant.id,
      quantity: 1,
      line: {
        productId: product.id,
        productTitle: product.title,
        productHandle: product.handle,
        productType: product.productType,
        tags: product.tags,
        variantTitle: variant.title,
        price: variant.price,
        image: variant.image,
        selectedOptions: variant.selectedOptions,
      },
    })

  if (layout === 'row') {
    return (
      <li className="flex items-center gap-2.5">
        <AddonImage image={image} title={product.title} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-shop-text">
            {product.title}
          </p>
          <ShopMono className="block truncate text-xs text-shop-muted">
            {label ? `${label} · ${price}` : price}
          </ShopMono>
        </div>
        <AddButton
          name={name}
          pending={addToCart.isPending}
          onClick={add}
          compact
        />
      </li>
    )
  }

  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border border-shop-line bg-shop-panel p-2">
      <AddonImage image={image} title={product.title} size="lg" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-shop-text">
          {product.title}
        </p>
        {label ? (
          <ShopMono className="block truncate text-xs text-shop-muted">
            {label}
          </ShopMono>
        ) : null}
        <ShopMono className="mt-0.5 block text-xs text-shop-text-2">
          {price}
        </ShopMono>
      </div>
      <AddButton name={name} pending={addToCart.isPending} onClick={add} />
    </li>
  )
}

function AddonImage({
  image,
  title,
  size,
}: {
  image: AddonRecommendation['featuredImage']
  title: string
  size: 'sm' | 'lg'
}) {
  return (
    <div
      className={twMerge(
        'overflow-hidden rounded-md bg-shop-bg',
        size === 'sm'
          ? 'h-12 w-12 shrink-0 border border-shop-line'
          : 'aspect-square',
      )}
    >
      {image ? (
        <img
          src={shopifyImageUrl(image.url, {
            width: size === 'sm' ? 96 : 280,
            format: 'webp',
          })}
          alt={image.altText ?? title}
          className="h-full w-full object-cover"
        />
      ) : null}
    </div>
  )
}

function AddButton({
  name,
  pending,
  onClick,
  compact,
}: {
  name: string
  pending: boolean
  onClick: () => void
  compact?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      aria-label={name}
      className={twMerge(
        'h-8 rounded-md border border-shop-line bg-shop-bg text-sm font-semibold text-shop-text transition-[border-color,background-color] hover:enabled:border-shop-line-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-shop-accent disabled:cursor-not-allowed disabled:opacity-50',
        compact ? 'shrink-0 px-3' : 'mt-auto',
      )}
    >
      {pending ? 'Adding…' : 'Add'}
    </button>
  )
}
