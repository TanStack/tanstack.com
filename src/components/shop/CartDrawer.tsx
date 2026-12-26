import { Link } from '@tanstack/react-router'
import { useIsMutating } from '@tanstack/react-query'
import {
  MinusIcon,
  PlusIcon,
  ShoppingCartIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { twMerge } from 'tailwind-merge'
import {
  CART_ADD_MUTATION_KEY,
  useCart,
  useRemoveCartLine,
  useUpdateCartLine,
} from '~/hooks/useCart'
import { AddonOffers } from './AddonOffers'
import { FreeShippingProgress } from './FreeShippingProgress'
import {
  addonAnchorProductId,
  isFreeStickerLine,
  lineAmountDueCents,
} from '~/utils/shop-addons'
import { formatMoney, shopifyImageUrl } from '~/utils/shopify-format'
import type { CartDetail, CartLineDetail } from '~/utils/shopify-queries'
import { ShopLabel, ShopMono } from './ui'
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerHeader,
} from '~/components/ds/ui'

type CartDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Slide-in cart drawer. Shares state with /shop/cart through the same
 * useCart React Query key. The root element wears `shop-scope` because the
 * drawer is portaled outside the ShopLayout tree.
 */
export function CartDrawer({ open, onOpenChange }: CartDrawerProps) {
  const { cart, totalQuantity } = useCart()
  const mutating = useIsMutating({ mutationKey: CART_ADD_MUTATION_KEY })
  const hasLines = !!cart && cart.lines.nodes.length > 0
  const awaitingCart = !hasLines && mutating > 0
  const anchorId = cart ? addonAnchorProductId(cart.lines.nodes) : null

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      {/* The DS panel supplies posture and behaviour; the shop keeps its own
          surface colours by overriding the semantic defaults. `anchor="navbar"`
          is what used to be this component's hand-written top offset. */}
      <DrawerContent
        side="right"
        size="sm"
        anchor="navbar"
        fit
        className={twMerge(
          'shop-scope cart-panel',
          'bg-shop-bg-2 border-shop-line text-shop-text',
        )}
      >
        <DrawerHeader
          className="border-shop-line px-5 py-3"
          title={
            <ShopLabel as="span">
              Cart{totalQuantity > 0 ? ` (${totalQuantity})` : ''}
            </ShopLabel>
          }
        />

        {hasLines ? (
          <>
            <DrawerBody className="fade-y fade-size-y-sm px-5 py-0">
              <ul>
                {cart.lines.nodes.map((line) => (
                  <DrawerCartLine
                    key={line.id}
                    line={line}
                    onClose={() => onOpenChange(false)}
                  />
                ))}
              </ul>
              {anchorId ? (
                <div className="py-4">
                  <AddonOffers productId={anchorId} layout="row" />
                </div>
              ) : null}
            </DrawerBody>
            <CartFooter cart={cart} onClose={() => onOpenChange(false)} />
          </>
        ) : awaitingCart ? (
          <CartPending />
        ) : (
          <CartEmpty onClose={() => onOpenChange(false)} />
        )}
      </DrawerContent>
    </Drawer>
  )
}

function CartPending() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center text-shop-text-2">
      <ShoppingCartIcon className="w-10 h-10 text-shop-muted" />
      <p>Adding to cart…</p>
    </div>
  )
}

function CartEmpty({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center text-shop-text-2">
      <ShoppingCartIcon className="w-10 h-10 text-shop-muted" />
      <p>Your cart is empty.</p>
      <Link
        to="/shop"
        onClick={onClose}
        className="
          inline-flex items-center gap-2 px-4 py-2.5 rounded-md
          bg-shop-accent text-shop-accent-ink font-semibold text-shop-ui
          transition-[filter] hover:brightness-110 group
        "
      >
        Shop all products
        <span className="transition-transform group-hover:translate-x-[3px]">
          →
        </span>
      </Link>
    </div>
  )
}

function CartFooter({
  cart,
  onClose,
}: {
  cart: CartDetail
  onClose: () => void
}) {
  const subtotal = cart.cost.subtotalAmount
  return (
    <footer className="px-5 py-4 flex flex-col gap-3 border-t border-shop-line">
      <FreeShippingProgress cart={cart} />
      <div className="flex justify-between text-sm">
        <span className="text-shop-text-2">Subtotal</span>
        <ShopMono className="font-medium text-shop-text">
          {formatMoney(subtotal.amount, subtotal.currencyCode)}
        </ShopMono>
      </div>
      <p className="font-shop-mono text-xs text-shop-muted tracking-[0.06em]">
        Shipping and taxes calculated at checkout.
      </p>
      {cart.checkoutUrl ? (
        <a
          href={cart.checkoutUrl}
          className="
            w-full h-10 rounded-md bg-shop-accent text-shop-accent-ink
            font-semibold text-shop-ui flex items-center justify-center gap-2
            transition-[filter] hover:brightness-110 group
          "
        >
          Checkout
          <span className="transition-transform group-hover:translate-x-[3px]">
            →
          </span>
        </a>
      ) : (
        <span
          className="
            w-full h-10 rounded-md bg-shop-accent text-shop-accent-ink
            font-semibold text-shop-ui flex items-center justify-center
            opacity-50
          "
        >
          Checkout
        </span>
      )}
      <Link
        to="/shop/cart"
        onClick={onClose}
        className="text-center text-sm text-shop-text-2 hover:underline"
      >
        View cart
      </Link>
    </footer>
  )
}

function DrawerCartLine({
  line,
  onClose,
}: {
  line: CartLineDetail
  onClose: () => void
}) {
  const update = useUpdateCartLine()
  const remove = useRemoveCartLine()
  const { merchandise } = line
  const options = merchandise.selectedOptions
    .filter((o) => o.name.toLowerCase() !== 'title')
    .map((o) => `${o.name}: ${o.value}`)
    .join(' · ')

  const adding = useIsMutating({ mutationKey: CART_ADD_MUTATION_KEY })
  const isBusy = adding > 0 || update.isPending || remove.isPending
  const gift = isFreeStickerLine(line)
  const amountDue = lineAmountDueCents(line)
  const lineIsFree = amountDue === 0

  return (
    <li className="flex gap-3 py-4 border-b border-shop-line">
      <Link
        to="/shop/$handle"
        params={{ handle: merchandise.product.handle }}
        onClick={onClose}
        className="shrink-0 w-16 h-16 rounded-md border border-shop-line bg-shop-panel overflow-hidden"
      >
        {merchandise.image ? (
          <img
            src={shopifyImageUrl(merchandise.image.url, {
              width: 160,
              format: 'webp',
            })}
            alt={merchandise.image.altText ?? merchandise.product.title}
            className="w-full h-full object-cover"
          />
        ) : null}
      </Link>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <Link
          to="/shop/$handle"
          params={{ handle: merchandise.product.handle }}
          onClick={onClose}
          className="text-sm font-semibold text-shop-text hover:underline truncate"
        >
          {merchandise.product.title}
        </Link>
        {options ? (
          <ShopMono className="block text-xs text-shop-muted truncate">
            {options}
          </ShopMono>
        ) : null}
        {gift ? (
          <p className="text-xs text-shop-muted">
            {lineIsFree ? 'Included free on this order' : 'Free sticker offer'}
          </p>
        ) : null}
        <div className="flex items-center justify-between mt-1">
          {gift ? (
            <ShopMono className="text-xs text-shop-muted">
              Qty {line.quantity}
            </ShopMono>
          ) : (
            <div className="inline-flex items-center border border-shop-line rounded-md text-xs">
              <button
                type="button"
                onClick={() => {
                  if (line.quantity <= 1) {
                    remove.mutate({ lineId: line.id, declineFreePack: gift })
                  } else {
                    update.mutate({
                      lineId: line.id,
                      quantity: line.quantity - 1,
                    })
                  }
                }}
                disabled={isBusy}
                aria-label="Decrease quantity"
                className="p-1.5 text-shop-text-2 hover:text-shop-text disabled:opacity-50"
              >
                <MinusIcon className="w-3 h-3" />
              </button>
              <span className="font-shop-mono text-shop-text min-w-[1.5rem] text-center">
                {line.quantity}
              </span>
              <button
                type="button"
                onClick={() =>
                  update.mutate({
                    lineId: line.id,
                    quantity: line.quantity + 1,
                  })
                }
                disabled={isBusy}
                aria-label="Increase quantity"
                className="p-1.5 text-shop-text-2 hover:text-shop-text disabled:opacity-50"
              >
                <PlusIcon className="w-3 h-3" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-2">
            <ShopMono className="text-sm font-medium text-shop-text">
              {lineIsFree
                ? 'Free'
                : formatMoney(
                    (amountDue / 100).toFixed(2),
                    line.cost.totalAmount.currencyCode,
                  )}
            </ShopMono>
            <button
              type="button"
              onClick={() =>
                remove.mutate({ lineId: line.id, declineFreePack: gift })
              }
              disabled={isBusy}
              aria-label={
                gift ? 'Remove free sticker pack' : 'Remove from cart'
              }
              className="p-1 rounded-md text-shop-muted hover:text-shop-text disabled:opacity-50"
            >
              <TrashIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </li>
  )
}
