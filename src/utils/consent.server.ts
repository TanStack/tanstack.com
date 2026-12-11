import type { ResolveConsentOptions } from '@inth/tanstack-start/server'
import { scheduleHostRuntimeTask } from '~/server/runtime/host.server'
import { consentCategories } from '~/utils/consent'

// The project URL and policy snapshot come from consentManifest() in
// vite.config.ts.
export const consentOptions = {
  consentCategories,
  // Session reports run after the response. Keep the Worker alive for them.
  onBackgroundRevalidate: (task) => {
    scheduleHostRuntimeTask(() => task)
  },
} satisfies ResolveConsentOptions
