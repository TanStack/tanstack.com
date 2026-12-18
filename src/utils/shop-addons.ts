/**
 * Merch add-on rules for the headless shop.
 *
 * Andy-shipped products (patches, stickers, koozies) share the Shopify
 * delivery profile "Andy-shipped small flat items (patches + stickers)".
 * The Storefront API cannot read delivery profiles, so fulfillment is
 * identified from `productType` and `tags`, which match that profile today:
 * patches and stickers by type or tag, the koozie by its `Koozie` tag
 * (its type is Accessories). A product tagged `andy-shipped` also matches,
 * if that tag is added later. No new tag is required for the current catalog.
 *
 * The free TanStack Sticker Pack (`tanstack-sticker-pack`) is added and
 * removed by the cart. Shopify does not auto-add Buy X Get Y gifts. The
 * 100% off price comes from a separate automatic discount; see the comment
 * on `FREE_STICKER_PACK_HANDLE`.
 */

/** US merchandise subtotal for the free-shipping progress bar. Andy owns the matching discount. */
export const FREE_US_SHIPPING_THRESHOLD_CENTS = 7_500

/**
 * Merchandise subtotal for the free sticker pack. Default $45, unconfirmed.
 * Counted before discount codes and excluding the auto-added pack itself.
 */
export const FREE_STICKER_SUBTOTAL_THRESHOLD_CENTS = 4_500

export const FREE_STICKER_PACK_HANDLE = 'tanstack-sticker-pack'

/** Hidden checkout line property. Marks the pack the cart added. */
export const FREE_STICKER_LINE_ATTRIBUTE = '_tanstack_free_sticker'

/**
 * Hidden cart attribute set when the shopper removes the auto-added pack.
 * Cleared once the cart stops qualifying, so the offer returns next time.
 */
export const FREE_STICKER_DECLINED_ATTRIBUTE = '_tanstack_free_sticker_declined'

/**
 * Country used when the cart has no buyer identity and the edge request has
 * no visitor country. tanstack.com has no country switcher; the shop's
 * primary market is the US.
 */
export const STOREFRONT_COUNTRY = 'US'

const PATCH_OR_STICKER_WORDS = new Set([
  'patch',
  'patches',
  'sticker',
  'stickers',
])

const KOOZIE_WORDS = new Set(['koozie', 'koozies', 'koozy', 'koozys'])

const EXPLICIT_ANDY_SHIPPED_TAG = 'andy-shipped'

export const ADDON_LIMIT = 4

export type AddonIdentity = {
  productType: string
  tags: readonly string[]
}

export type AddonAttribute = {
  key: string
  value: string | null
}

export type AddonCartLine = {
  id: string
  quantity: number
  attributes: readonly AddonAttribute[]
  merchandise: {
    price: { amount: string; currencyCode: string }
    product: AddonIdentity
  }
}

export type AddonCart = {
  attributes: readonly AddonAttribute[]
  discountAllocations: readonly { targetType: string }[]
  lines: { nodes: readonly AddonCartLine[] }
}

export type AddonVariantChoice = {
  id: string
  availableForSale: boolean
  selectedOptions: readonly { name: string; value: string }[]
}

export type AddonCandidate = AddonIdentity & {
  id: string
  handle: string
  variants: { nodes: readonly AddonVariantChoice[] }
}

function norm(value: string) {
  return value.trim().toLowerCase()
}

function hasWord(product: AddonIdentity, words: ReadonlySet<string>) {
  if (words.has(norm(product.productType))) return true
  return product.tags.some((tag) => words.has(norm(tag)))
}

export function normalizeCountry(
  country: string | null | undefined,
): string | null {
  if (!country) return null
  const code = country.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return null
  return code
}

export function isPatchOrSticker(product: AddonIdentity) {
  return hasWord(product, PATCH_OR_STICKER_WORDS)
}

/** Patches, stickers, koozies, or an explicit `andy-shipped` tag. */
export function isAndyShipped(product: AddonIdentity) {
  if (product.tags.some((tag) => norm(tag) === EXPLICIT_ANDY_SHIPPED_TAG)) {
    return true
  }
  return isPatchOrSticker(product) || hasWord(product, KOOZIE_WORDS)
}

export function isFreeStickerLine(line: {
  attributes: readonly AddonAttribute[]
}) {
  return line.attributes.some(
    (attribute) =>
      attribute.key === FREE_STICKER_LINE_ATTRIBUTE &&
      attribute.value === FREE_STICKER_PACK_HANDLE,
  )
}

function isDeclined(cart: AddonCart) {
  return cart.attributes.some(
    (attribute) =>
      attribute.key === FREE_STICKER_DECLINED_ATTRIBUTE &&
      attribute.value === '1',
  )
}

export function lineAmountDueCents(line: {
  cost: {
    subtotalAmount: { amount: string }
    totalAmount: { amount: string }
  }
  discountAllocations: readonly { discountedAmount: { amount: string } }[]
}) {
  if (line.discountAllocations.length === 0) {
    return moneyToCents(line.cost.totalAmount.amount)
  }
  const subtotal = moneyToCents(line.cost.subtotalAmount.amount)
  const discounted = line.discountAllocations.reduce(
    (sum, allocation) => sum + moneyToCents(allocation.discountedAmount.amount),
    0,
  )
  return Math.max(0, subtotal - discounted)
}

export function moneyToCents(amount: string) {
  const negative = amount.startsWith('-')
  const unsigned = negative ? amount.slice(1) : amount
  const [wholeRaw, fracRaw = ''] = unsigned.split('.')
  const whole = wholeRaw === '' ? 0 : Number(wholeRaw)
  const frac = Number((fracRaw + '00').slice(0, 2))
  return (negative ? -1 : 1) * (whole * 100 + frac)
}

/** Pre-discount merchandise subtotal, excluding the auto-added sticker pack. */
export function merchandiseSubtotalCents(cart: AddonCart) {
  return cart.lines.nodes.reduce((sum, line) => {
    if (isFreeStickerLine(line)) return sum
    return sum + moneyToCents(line.merchandise.price.amount) * line.quantity
  }, 0)
}

export function cartHasAndyShippedItem(cart: AddonCart) {
  return cart.lines.nodes.some(
    (line) =>
      !isFreeStickerLine(line) && isAndyShipped(line.merchandise.product),
  )
}

export function isFreeStickerEligible(cart: AddonCart, countryCode: string) {
  if (normalizeCountry(countryCode) !== 'US') return false
  if (!cartHasAndyShippedItem(cart)) return false
  return merchandiseSubtotalCents(cart) >= FREE_STICKER_SUBTOTAL_THRESHOLD_CENTS
}

export type ShippingCountrySource =
  | 'buyer-identity'
  | 'visitor'
  | 'storefront-locale'

/**
 * Buyer identity wins when checkout country was set on the cart. Otherwise
 * the edge visitor country (Cloudflare). Otherwise the US storefront locale.
 * Shipping address is still collected on Shopify checkout, so a shopper can
 * change country after the pack is added. See the free-sticker discount note.
 */
export function resolveShippingCountry(input: {
  buyerIdentityCountry: string | null | undefined
  visitorCountry: string | null | undefined
}): { countryCode: string; source: ShippingCountrySource } {
  const buyer = normalizeCountry(input.buyerIdentityCountry)
  if (buyer) return { countryCode: buyer, source: 'buyer-identity' }
  const visitor = normalizeCountry(input.visitorCountry)
  if (visitor) return { countryCode: visitor, source: 'visitor' }
  return { countryCode: STOREFRONT_COUNTRY, source: 'storefront-locale' }
}

export type FreeStickerPlan =
  | { kind: 'none' }
  | { kind: 'add' }
  | { kind: 'remove'; lineIds: string[] }
  | { kind: 'set-quantity'; lineId: string }
  | { kind: 'clear-declined' }

export function planFreeSticker(
  cart: AddonCart,
  countryCode: string,
): FreeStickerPlan {
  const giftLines = cart.lines.nodes.filter((line) => isFreeStickerLine(line))
  const eligible = isFreeStickerEligible(cart, countryCode)
  const declined = isDeclined(cart)

  if (!eligible) {
    if (giftLines.length > 0) {
      return { kind: 'remove', lineIds: giftLines.map((line) => line.id) }
    }
    if (declined) return { kind: 'clear-declined' }
    return { kind: 'none' }
  }

  if (declined) {
    if (giftLines.length > 0) {
      return { kind: 'remove', lineIds: giftLines.map((line) => line.id) }
    }
    return { kind: 'none' }
  }

  if (giftLines.length === 0) return { kind: 'add' }
  if (giftLines.length > 1) {
    return {
      kind: 'remove',
      lineIds: giftLines.slice(1).map((line) => line.id),
    }
  }
  const only = giftLines[0]
  if (!only) return { kind: 'none' }
  if (only.quantity !== 1) return { kind: 'set-quantity', lineId: only.id }
  return { kind: 'none' }
}

export type FreeShippingProgress = {
  subtotalCents: number
  thresholdCents: number
  remainingCents: number
  unlocked: boolean
  currencyCode: string
}

export function freeShippingProgress(cart: AddonCart): FreeShippingProgress {
  const subtotalCents = merchandiseSubtotalCents(cart)
  const unlockedByDiscount = cart.discountAllocations.some(
    (allocation) => allocation.targetType === 'SHIPPING_LINE',
  )
  const remainingCents = Math.max(
    0,
    FREE_US_SHIPPING_THRESHOLD_CENTS - subtotalCents,
  )
  const currencyCode =
    cart.lines.nodes.find((line) => !isFreeStickerLine(line))?.merchandise.price
      .currencyCode ?? 'USD'
  return {
    subtotalCents,
    thresholdCents: FREE_US_SHIPPING_THRESHOLD_CENTS,
    remainingCents: unlockedByDiscount ? 0 : remainingCents,
    unlocked: unlockedByDiscount || remainingCents === 0,
    currencyCode,
  }
}

function formatThresholdMoney(cents: number, currencyCode: string) {
  const hasCents = cents % 100 !== 0
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currencyCode,
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  }).format(cents / 100)
}

export function freeShippingMessage(progress: FreeShippingProgress) {
  if (progress.unlocked) return 'Free US shipping'
  return `${formatThresholdMoney(progress.remainingCents, progress.currencyCode)} away from free US shipping`
}

export function addonAnchorProductId(
  lines: readonly {
    attributes: readonly AddonAttribute[]
    merchandise: { product: { id: string } }
  }[],
) {
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]
    if (!line || isFreeStickerLine(line)) continue
    if (line.merchandise.product.id.startsWith('gid://shopify/Product/')) {
      return line.merchandise.product.id
    }
  }
  return null
}

export function purchasableVariant<
  TVariant extends AddonVariantChoice,
>(product: { variants: { nodes: readonly TVariant[] } }) {
  return product.variants.nodes.find((variant) => variant.availableForSale)
}

export function addonVariantLabel(variant: AddonVariantChoice) {
  const parts = variant.selectedOptions
    .filter((option) => norm(option.name) !== 'title')
    .map((option) => option.value)
    .filter((value) => norm(value) !== 'default title')
  if (parts.length === 0) return null
  return parts.join(' / ')
}

function passesAddonGate(product: AddonCandidate, cart: AddonCart | null) {
  if (product.handle === FREE_STICKER_PACK_HANDLE) return false
  if (!purchasableVariant(product)) return false
  if (isAndyShipped(product) && !(cart && cartHasAndyShippedItem(cart))) {
    return false
  }
  return true
}

/**
 * Complementary recommendations win when Search & Discovery has any that
 * survive the fulfillment gate. If every complementary product is
 * Andy-shipped (patches, stickers, koozies) and the cart is Printful-only,
 * fall back to related so hats and other Printful items can still be pitched.
 */
export function selectAddonRecommendations<
  TProduct extends AddonCandidate,
>(input: {
  complementary: readonly TProduct[] | null
  related: readonly TProduct[] | null
  cart: AddonCart | null
  excludeHandles?: readonly string[]
  limit?: number
}) {
  const limit = input.limit ?? ADDON_LIMIT
  const excluded = new Set(input.excludeHandles ?? [])
  const filter = (products: readonly TProduct[] | null) =>
    (products ?? []).filter(
      (product) =>
        !excluded.has(product.handle) && passesAddonGate(product, input.cart),
    )
  const complementary = input.complementary ?? []
  const keptComplementary = filter(complementary)
  if (complementary.length > 0 && keptComplementary.length > 0) {
    return keptComplementary.slice(0, limit)
  }
  return filter(input.related).slice(0, limit)
}
