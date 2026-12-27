declare const __GUM_BUILD_ID__: string

// The ID changes on every deploy. Compiling it into a client chunk renames that
// chunk and every chunk that imports it, so returning visitors would download
// the site again. The browser reads it from the document instead, once at
// startup: that stays the build this tab runs, even after a newer deploy.
export const appBuildId = import.meta.env.SSR
  ? typeof __GUM_BUILD_ID__ === 'undefined'
    ? 'development'
    : __GUM_BUILD_ID__
  : (document.documentElement.dataset.appBuild ?? 'development')
