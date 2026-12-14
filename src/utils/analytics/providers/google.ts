import { TRAFFIC_QUALITY_BOOTSTRAP } from '../traffic-quality'
import type { AnalyticsProvider, EventPayload } from '../types'

// Matches the declaration in @inth/integrations/google-tag, which defines
// gtag once Analytics is allowed.
declare global {
  interface Window {
    gtag: (...args: unknown[]) => void
  }
}

// Page views can arrive before Inth defines gtag: before the visitor chooses,
// or before hydration starts the loader. Hold them until gtag exists.
const pendingEvents: Array<[string, EventPayload]> = []
let analyticsConsent: boolean | undefined
let wrappedGtag: Window['gtag'] | undefined

export function setGoogleAnalyticsConsent(allowed: boolean | undefined) {
  analyticsConsent = allowed
  if (allowed === false) {
    pendingEvents.length = 0
  } else if (allowed && typeof window.gtag === 'function') {
    flushPendingGoogleAnalyticsEvents()
  }
}

// Inth defines gtag either from the server HTML or from its script loader.
// Either way, wrap it so every event carries traffic_quality, then send the
// held events in order.
export function flushPendingGoogleAnalyticsEvents() {
  if (!analyticsConsent) return
  if (window.gtag !== wrappedGtag) {
    new Function(TRAFFIC_QUALITY_BOOTSTRAP)()
    wrappedGtag = window.gtag
  }
  for (const [event, properties] of pendingEvents.splice(0)) {
    window.gtag('event', event, properties)
  }
}

export const googleAnalyticsProvider: AnalyticsProvider = {
  trackEvent(event, properties) {
    if (import.meta.env.MODE === 'staging' || typeof window === 'undefined') {
      return
    }

    if (analyticsConsent === false) return
    if (!analyticsConsent || typeof window.gtag !== 'function') {
      if (import.meta.env.PROD) {
        pendingEvents.push([event, properties])
      }
      return
    }

    flushPendingGoogleAnalyticsEvents()
    window.gtag('event', event, properties)
  },
}
