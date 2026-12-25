// Ships in the main browser chunk on every page, so keep it free of zod.
export const LIVE_HEARTBEAT_MS = 20_000
export const LIVE_TIMEOUT_MS = 65_000
export const LIVE_RETENTION_MS = 24 * 60 * 60 * 1000

export const liveActions = {
  page_view: 'Viewed page',
  partner_clicked: 'Clicked partner link',
  partner_inquiry_started: 'Started partner inquiry',
  application_starter_generated: 'Generated starter',
  application_starter_activated: 'Used starter',
  install_command_copied: 'Copied install command',
  external_link_click: 'Clicked external link',
  download_requested: 'Requested download',
}

// Only public content paths. Never store a query, fragment, or private route.
export const livePublicPagePattern =
  /^\/(?:$|(?:query|router|start|table|db|form|store|virtual|pacer|hotkeys|ai|charts|intent|oracles|devtools|config|cli|highlight|markdown|ranger|redact|mcp|workflow)(?:\/|$)|(?:blog|partners|application-starter|libraries|stack|stats)(?:\/|$)|(?:brand-guide|ethos|explore|feedback-leaderboard|learn|maintainers|paid-support|privacy|showcase|showcases|support|tenets|terms|workshops)\/?$)/
export const liveForbiddenPagePattern = /[?#\\\s%]|\.\./

export function isLivePage(page: string) {
  return (
    page.length <= 400 &&
    livePublicPagePattern.test(page) &&
    !liveForbiddenPagePattern.test(page)
  )
}
