import { z } from 'zod'
import { isLivePage } from './live-shared'

export * from './live-shared'

export const liveActionSchema = z.enum([
  'page_view',
  'partner_clicked',
  'partner_inquiry_started',
  'application_starter_generated',
  'application_starter_activated',
  'install_command_copied',
  'external_link_click',
  'download_requested',
])

export const liveEventSchema = z.object({
  sessionId: z.uuid(),
  tabId: z.uuid(),
  sequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  page: z.string().refine(isLivePage),
  visible: z.boolean(),
  kind: z.enum(['update', 'leave']),
  action: liveActionSchema.optional(),
  chatProof: z.uuid().optional(),
})

export const liveCompanySchema = z.object({
  name: z.string().nullable(),
  domain: z.string(),
  industry: z.string().nullable(),
  company_size: z.string().nullable(),
  linkedin_url: z.string().nullable(),
})

export type LiveCompany = z.infer<typeof liveCompanySchema>
export type LiveEvent = z.infer<typeof liveEventSchema>
export type LiveActivity = {
  at: string
  page: string
  action: z.infer<typeof liveActionSchema>
}
