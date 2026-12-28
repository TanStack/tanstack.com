import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addonAnchorProductId,
  lineAmountDueCents,
  cartHasAndyShippedItem,
  freeShippingMessage,
  freeShippingProgress,
  isAndyShipped,
  isFreeStickerEligible,
  isPatchOrSticker,
  planFreeSticker,
  resolveShippingCountry,
  selectAddonRecommendations,
  type AddonCandidate,
  type AddonCart,
} from '../src/utils/shop-addons'

const tee = { productType: 'Tops', tags: ['Tanstack'] }
const patch = { productType: 'Patches', tags: ['Patches', 'Tanstack'] }
const sticker = { productType: 'Stickers', tags: ['Stickers'] }
const koozie = {
  productType: 'Accessories',
  tags: ['add-on', 'Koozie', 'merch'],
}
const hat = { productType: 'Hats', tags: ['Tanstack'] }

function line(
  product: { productType: string; tags: readonly string[] },
  options?: {
    id?: string
    amount?: string
    quantity?: number
    attributes?: AddonCart['lines']['nodes'][number]['attributes']
  },
): AddonCart['lines']['nodes'][number] {
  return {
    id: options?.id ?? 'line',
    quantity: options?.quantity ?? 1,
    attributes: options?.attributes ?? [],
    merchandise: {
      price: { amount: options?.amount ?? '10.00', currencyCode: 'USD' },
      product,
    },
  }
}

function cart(
  lines: AddonCart['lines']['nodes'],
  extras?: Partial<AddonCart>,
): AddonCart {
  return {
    attributes: [],
    discountAllocations: [],
    lines: { nodes: lines },
    ...extras,
  }
}

const giftAttributes = [
  { key: '_tanstack_free_sticker', value: 'tanstack-sticker-pack' },
]

test('identifies Andy-shipped products from type and tags', () => {
  assert.equal(isPatchOrSticker(patch), true)
  assert.equal(isPatchOrSticker(sticker), true)
  assert.equal(isPatchOrSticker(koozie), false)
  assert.equal(isPatchOrSticker(hat), false)
  assert.equal(isAndyShipped(patch), true)
  assert.equal(isAndyShipped(sticker), true)
  assert.equal(isAndyShipped(koozie), true)
  assert.equal(isAndyShipped(tee), false)
  assert.equal(isAndyShipped(hat), false)
  assert.equal(
    isAndyShipped({ productType: 'Accessories', tags: ['andy-shipped'] }),
    true,
  )
})

test('free sticker eligibility needs a US cart, an Andy-shipped item, and $45', () => {
  const under = cart([
    line(patch, { amount: '8.00' }),
    line(tee, { amount: '35.00', id: 'tee' }),
  ])
  const exact = cart([
    line(patch, { amount: '8.00' }),
    line(tee, { amount: '37.00', id: 'tee' }),
  ])
  const printfulOnly = cart([line(tee, { amount: '80.00' })])
  const koozieCart = cart([
    line(koozie, { amount: '7.00' }),
    line(tee, { amount: '40.00', id: 'tee' }),
  ])

  assert.equal(isFreeStickerEligible(under, 'US'), false)
  assert.equal(isFreeStickerEligible(exact, 'US'), true)
  assert.equal(isFreeStickerEligible(exact, 'us'), true)
  assert.equal(isFreeStickerEligible(exact, 'CA'), false)
  assert.equal(isFreeStickerEligible(printfulOnly, 'US'), false)
  assert.equal(isFreeStickerEligible(koozieCart, 'US'), true)
  assert.equal(cartHasAndyShippedItem(printfulOnly), false)
  assert.equal(cartHasAndyShippedItem(koozieCart), true)
})

test('the auto-added sticker does not qualify itself or count toward the subtotal', () => {
  const onlyGift = cart([
    line(sticker, {
      id: 'gift',
      amount: '5.00',
      attributes: giftAttributes,
    }),
    line(tee, { id: 'tee', amount: '50.00' }),
  ])
  assert.equal(cartHasAndyShippedItem(onlyGift), false)
  assert.equal(isFreeStickerEligible(onlyGift, 'US'), false)
  assert.equal(freeShippingProgress(onlyGift).subtotalCents, 5000)
})

test('plans add, remove, quantity fix, and a shopper decline', () => {
  const qualifying = cart([
    line(patch, { amount: '20.00' }),
    line(tee, { id: 'tee', amount: '30.00' }),
  ])
  assert.deepEqual(planFreeSticker(qualifying, 'US'), { kind: 'add' })

  const withGift = cart([
    ...qualifying.lines.nodes,
    line(sticker, { id: 'gift', amount: '5.00', attributes: giftAttributes }),
  ])
  assert.deepEqual(planFreeSticker(withGift, 'US'), { kind: 'none' })

  const doubled = cart([
    ...qualifying.lines.nodes,
    line(sticker, {
      id: 'gift',
      amount: '5.00',
      quantity: 2,
      attributes: giftAttributes,
    }),
  ])
  assert.deepEqual(planFreeSticker(doubled, 'US'), {
    kind: 'set-quantity',
    lineId: 'gift',
  })

  const dropped = cart([
    line(tee, { amount: '20.00' }),
    line(sticker, {
      id: 'gift',
      amount: '5.00',
      attributes: giftAttributes,
    }),
  ])
  assert.deepEqual(planFreeSticker(dropped, 'US'), {
    kind: 'remove',
    lineIds: ['gift'],
  })

  const declined = cart(qualifying.lines.nodes, {
    attributes: [{ key: '_tanstack_free_sticker_declined', value: '1' }],
  })
  assert.deepEqual(planFreeSticker(declined, 'US'), { kind: 'none' })

  const declinedAndIneligible = cart([line(tee, { amount: '10.00' })], {
    attributes: [{ key: '_tanstack_free_sticker_declined', value: '1' }],
  })
  assert.deepEqual(planFreeSticker(declinedAndIneligible, 'US'), {
    kind: 'clear-declined',
  })
})

test('free shipping progress uses $75 and a shipping discount allocation', () => {
  const halfway = cart([line(tee, { amount: '35.00' })])
  const halfwayProgress = freeShippingProgress(halfway)
  assert.equal(halfwayProgress.remainingCents, 4000)
  assert.equal(halfwayProgress.unlocked, false)
  assert.equal(
    freeShippingMessage(halfwayProgress),
    '$40 away from free US shipping',
  )

  const unlocked = cart([line(tee, { amount: '75.00' })])
  assert.equal(freeShippingProgress(unlocked).unlocked, true)
  assert.equal(
    freeShippingMessage(freeShippingProgress(unlocked)),
    'Free US shipping',
  )

  const discounted = cart([line(tee, { amount: '20.00' })], {
    discountAllocations: [{ targetType: 'SHIPPING_LINE' }],
  })
  assert.equal(freeShippingProgress(discounted).unlocked, true)
  assert.equal(
    freeShippingMessage(freeShippingProgress(discounted)),
    'Free US shipping',
  )
})

test('a fully discounted sticker line is free even when totalAmount is still gross', () => {
  const due = lineAmountDueCents({
    cost: {
      subtotalAmount: { amount: '5.00' },
      totalAmount: { amount: '5.00' },
    },
    discountAllocations: [{ discountedAmount: { amount: '5.00' } }],
  })
  assert.equal(due, 0)
})

test('country falls back from buyer identity to visitor to the US storefront', () => {
  assert.deepEqual(
    resolveShippingCountry({
      buyerIdentityCountry: 'CA',
      visitorCountry: 'US',
    }),
    { countryCode: 'CA', source: 'buyer-identity' },
  )
  assert.deepEqual(
    resolveShippingCountry({
      buyerIdentityCountry: null,
      visitorCountry: 'gb',
    }),
    { countryCode: 'GB', source: 'visitor' },
  )
  assert.deepEqual(
    resolveShippingCountry({
      buyerIdentityCountry: null,
      visitorCountry: null,
    }),
    { countryCode: 'US', source: 'storefront-locale' },
  )
})

function candidate(
  handle: string,
  product: { productType: string; tags: readonly string[] },
  available = true,
): AddonCandidate {
  return {
    id: `gid://shopify/Product/${handle}`,
    handle,
    ...product,
    variants: {
      nodes: [
        {
          id: `gid://shopify/ProductVariant/${handle}`,
          availableForSale: available,
          selectedOptions: [{ name: 'Title', value: 'Default Title' }],
        },
      ],
    },
  }
}

test('recommendations hide Andy-shipped pitches on a Printful-only cart', () => {
  const hatProduct = candidate('trucker-cap', hat)
  const patchProduct = candidate('tanstack-patch', patch)
  const stickerProduct = candidate('mega-sticker-pack', sticker)
  const koozieProduct = candidate('tanstack-koozie', koozie)
  const gift = candidate('tanstack-sticker-pack', sticker)
  const printfulCart = cart([line(tee)])
  const andyCart = cart([line(patch, { amount: '8.00' })])

  assert.deepEqual(
    selectAddonRecommendations({
      complementary: [patchProduct, hatProduct],
      related: [koozieProduct],
      cart: printfulCart,
    }).map((product) => product.handle),
    ['trucker-cap'],
  )

  assert.deepEqual(
    selectAddonRecommendations({
      complementary: [patchProduct, stickerProduct],
      related: [hatProduct, koozieProduct],
      cart: printfulCart,
    }).map((product) => product.handle),
    ['trucker-cap'],
  )

  assert.deepEqual(
    selectAddonRecommendations({
      complementary: [koozieProduct],
      related: [hatProduct],
      cart: printfulCart,
    }).map((product) => product.handle),
    ['trucker-cap'],
  )

  assert.deepEqual(
    selectAddonRecommendations({
      complementary: [],
      related: [hatProduct, patchProduct, gift, koozieProduct],
      cart: andyCart,
      excludeHandles: ['tanstack-patch'],
    }).map((product) => product.handle),
    ['trucker-cap', 'tanstack-koozie'],
  )

  assert.equal(
    selectAddonRecommendations({
      complementary: [candidate('sold-out-hat', hat, false)],
      related: [],
      cart: printfulCart,
    }).length,
    0,
  )
})

test('addon anchor skips the free sticker and optimistic lines without a product id', () => {
  assert.equal(
    addonAnchorProductId([
      {
        attributes: [],
        merchandise: { product: { id: '' } },
      },
      {
        attributes: giftAttributes,
        merchandise: { product: { id: 'gid://shopify/Product/99' } },
      },
      {
        attributes: [],
        merchandise: { product: { id: 'gid://shopify/Product/7' } },
      },
    ]),
    'gid://shopify/Product/7',
  )
})
