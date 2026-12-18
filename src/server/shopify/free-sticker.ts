import { getRequest } from '@tanstack/react-start/server'
import { shopifyServerFetch } from '~/server/shopify/fetch'
import {
  FREE_STICKER_DECLINED_ATTRIBUTE,
  FREE_STICKER_LINE_ATTRIBUTE,
  FREE_STICKER_PACK_HANDLE,
  isFreeStickerEligible,
  isFreeStickerLine,
  planFreeSticker,
  resolveShippingCountry,
  type FreeStickerPlan,
} from '~/utils/shop-addons'
import {
  CART_ATTRIBUTES_UPDATE_MUTATION,
  CART_LINES_ADD_MUTATION,
  CART_LINES_REMOVE_MUTATION,
  CART_LINES_UPDATE_MUTATION,
  FREE_STICKER_VARIANT_QUERY,
  type CartAttributeDetail,
  type CartAttributesUpdateResult,
  type CartDetail,
  type CartLinesAddResult,
  type CartLinesRemoveResult,
  type CartLinesUpdateResult,
  type FreeStickerVariantQueryResult,
} from '~/utils/shopify-queries'

const VARIANT_CACHE_MS = 60_000

let variantCache: { id: string | null; at: number } | null = null

function visitorCountryCode() {
  const request = getRequest()
  if (!('cf' in request)) return null
  const cf = request.cf
  if (typeof cf !== 'object' || cf === null || !('country' in cf)) return null
  const country = cf.country
  return typeof country === 'string' ? country : null
}

function shippingCountry(cart: CartDetail) {
  return resolveShippingCountry({
    buyerIdentityCountry: cart.buyerIdentity.countryCode,
    visitorCountry: visitorCountryCode(),
  }).countryCode
}

async function freeStickerVariantId() {
  const now = Date.now()
  if (variantCache && now - variantCache.at < VARIANT_CACHE_MS) {
    return variantCache.id
  }
  const result = await shopifyServerFetch<
    FreeStickerVariantQueryResult,
    { handle: string }
  >({
    query: FREE_STICKER_VARIANT_QUERY,
    variables: { handle: FREE_STICKER_PACK_HANDLE },
  })
  const id =
    result.product?.variants.nodes.find((variant) => variant.availableForSale)
      ?.id ?? null
  variantCache = { id, at: now }
  return id
}

function attributeInputs(attributes: Array<CartAttributeDetail>) {
  return attributes.flatMap((attribute) =>
    attribute.value == null
      ? []
      : [{ key: attribute.key, value: attribute.value }],
  )
}

async function updateAttributes(
  cart: CartDetail,
  next: Array<{ key: string; value: string }>,
) {
  const result = await shopifyServerFetch<
    CartAttributesUpdateResult,
    { cartId: string; attributes: Array<{ key: string; value: string }> }
  >({
    query: CART_ATTRIBUTES_UPDATE_MUTATION,
    variables: { cartId: cart.id, attributes: next },
  })
  if (result.cartAttributesUpdate.userErrors.length > 0) return null
  return result.cartAttributesUpdate.cart
}

async function applyPlan(
  cart: CartDetail,
  plan: FreeStickerPlan,
): Promise<CartDetail | null> {
  switch (plan.kind) {
    case 'none':
      return cart
    case 'add': {
      const variantId = await freeStickerVariantId()
      if (!variantId) return cart
      const result = await shopifyServerFetch<CartLinesAddResult>({
        query: CART_LINES_ADD_MUTATION,
        variables: {
          cartId: cart.id,
          lines: [
            {
              merchandiseId: variantId,
              quantity: 1,
              attributes: [
                {
                  key: FREE_STICKER_LINE_ATTRIBUTE,
                  value: FREE_STICKER_PACK_HANDLE,
                },
              ],
            },
          ],
        },
      })
      if (result.cartLinesAdd.userErrors.length > 0) return cart
      return result.cartLinesAdd.cart ?? cart
    }
    case 'remove': {
      const result = await shopifyServerFetch<CartLinesRemoveResult>({
        query: CART_LINES_REMOVE_MUTATION,
        variables: { cartId: cart.id, lineIds: plan.lineIds },
      })
      if (result.cartLinesRemove.userErrors.length > 0) return null
      return result.cartLinesRemove.cart
    }
    case 'set-quantity': {
      const result = await shopifyServerFetch<CartLinesUpdateResult>({
        query: CART_LINES_UPDATE_MUTATION,
        variables: {
          cartId: cart.id,
          lines: [{ id: plan.lineId, quantity: 1 }],
        },
      })
      if (result.cartLinesUpdate.userErrors.length > 0) return null
      return result.cartLinesUpdate.cart
    }
    case 'clear-declined': {
      const attributes = attributeInputs(cart.attributes).filter(
        (attribute) => attribute.key !== FREE_STICKER_DECLINED_ATTRIBUTE,
      )
      return (await updateAttributes(cart, attributes)) ?? cart
    }
    default: {
      const unexpected: never = plan
      throw new Error(
        `Unhandled free sticker plan: ${JSON.stringify(unexpected)}`,
      )
    }
  }
}

/**
 * Add, remove, or fix the free sticker pack so the cart matches eligibility.
 * Unpublished or sold-out packs are left off the cart. A shopper who removes
 * the pack is not offered it again until the cart stops qualifying.
 */
export async function reconcileFreeSticker(cart: CartDetail) {
  const result = await reconcileFreeStickerResult(cart)
  return result.cart
}

/** `ok` is false only when a sticker write threw. A missing pack is `ok`. */
export async function reconcileFreeStickerResult(
  cart: CartDetail,
): Promise<{ cart: CartDetail; ok: boolean }> {
  let current = cart
  try {
    const country = shippingCountry(cart)
    for (let step = 0; step < 3; step++) {
      const plan = planFreeSticker(current, country)
      if (plan.kind === 'none') return { cart: current, ok: true }
      const next = await applyPlan(current, plan)
      if (!next || next === current) return { cart: current, ok: true }
      current = next
    }
    return { cart: current, ok: true }
  } catch {
    return { cart: current, ok: false }
  }
}

/**
 * Remember that the shopper removed the free pack, when the cart would
 * otherwise add it straight back.
 */
function declineIsStored(cart: CartDetail) {
  return cart.attributes.some(
    (attribute) =>
      attribute.key === FREE_STICKER_DECLINED_ATTRIBUTE &&
      attribute.value === '1',
  )
}

export async function declineFreeSticker(cart: CartDetail): Promise<{
  cart: CartDetail
  persisted: boolean
  wrote: boolean
}> {
  try {
    if (!isFreeStickerEligible(cart, shippingCountry(cart))) {
      return { cart, persisted: true, wrote: false }
    }
    if (declineIsStored(cart)) return { cart, persisted: true, wrote: false }
    const attributes = attributeInputs(cart.attributes).filter(
      (attribute) => attribute.key !== FREE_STICKER_DECLINED_ATTRIBUTE,
    )
    attributes.push({ key: FREE_STICKER_DECLINED_ATTRIBUTE, value: '1' })
    const next = await updateAttributes(cart, attributes)
    if (!next || !declineIsStored(next)) {
      return { cart, persisted: false, wrote: false }
    }
    return { cart: next, persisted: true, wrote: true }
  } catch {
    return { cart, persisted: false, wrote: false }
  }
}

export async function clearFreeStickerDecline(cart: CartDetail) {
  try {
    const attributes = attributeInputs(cart.attributes).filter(
      (attribute) => attribute.key !== FREE_STICKER_DECLINED_ATTRIBUTE,
    )
    return (await updateAttributes(cart, attributes)) ?? cart
  } catch {
    return cart
  }
}

export function removedLineWasFreeSticker(cart: CartDetail, lineId: string) {
  return cart.lines.nodes.some(
    (line) => line.id === lineId && isFreeStickerLine(line),
  )
}
