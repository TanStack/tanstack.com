/**
 * Readable companion to the httpOnly cart cookie. The server sets it only
 * after answering a request that carried no cart, and clears it on every add.
 * Absent means unknown, so the client must ask.
 */
export const NO_CART_COOKIE_NAME = 'tanstack_no_cart'

/** The shop always asks, so visiting it corrects a wrong marker. */
export function canSkipCartRequest(pathname: string, cookies: string) {
  const onShopRoute = pathname === '/shop' || pathname.startsWith('/shop/')
  return (
    !onShopRoute && cookies.split('; ').includes(`${NO_CART_COOKIE_NAME}=1`)
  )
}
