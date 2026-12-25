import {
  isLivePage,
  liveActionSchema,
  LIVE_HEARTBEAT_MS,
  LIVE_RETENTION_MS,
} from './live'
import { hasVisitorChatHint } from '../visitor-chat/bootstrap'

let report: ((action?: string) => void) | undefined
let chatLoading = false
let pageViewTracked = false
export async function resumeVisitorChat() {
  const hashId = location.hash.startsWith('#visitor-chat-test=')
    ? location.hash.slice('#visitor-chat-test='.length)
    : undefined
  let testId = hashId
  try {
    if (hashId && liveUuid(hashId))
      sessionStorage.setItem('tanstack.visitor-chat.test', hashId)
    else
      testId = sessionStorage.getItem('tanstack.visitor-chat.test') || undefined
  } catch {}
  if (testId && liveUuid(testId)) await loadVisitorChat(testId)
  else if (hasVisitorChatHint(document.cookie)) await loadVisitorChat()
}
export async function loadVisitorChat(testId?: string) {
  if (chatLoading || document.getElementById('tanstack-visitor-chat')) return
  chatLoading = true
  try {
    const chat = await import('../../components/visitor-chat/VisitorChat')
    chat.mountVisitorChat(testId)
  } finally {
    chatLoading = false
  }
}

function trackingAllowed() {
  return (
    navigator.doNotTrack !== '1' &&
    !(
      'globalPrivacyControl' in navigator &&
      navigator.globalPrivacyControl === true
    )
  )
}

export function trackLiveAction(action: string) {
  if (action === 'page_view') pageViewTracked = true
  const parsed = liveActionSchema.safeParse(action)
  if (parsed.success) report?.(parsed.data)
}

export function startLivePresence() {
  if (
    import.meta.env.DEV ||
    import.meta.env.MODE === 'staging' ||
    location.hostname !== 'tanstack.com' ||
    !trackingAllowed()
  )
    return () => {}

  // A session cookie groups tabs, without linking visits to an account or device.
  const cookieName = 'tanstack_live'
  let tabId = crypto.randomUUID()
  let sequence = 0
  let wasOnPublicPage = false

  const send = (kind: 'update' | 'leave', action?: string) => {
    if (!trackingAllowed()) return
    const page = location.pathname
    if (!isLivePage(page)) {
      if (wasOnPublicPage) sendLeave()
      return
    }
    let saved = document.cookie
      .split('; ')
      .find((value) => value.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1)
    const [id, created, proof] = saved?.split('.') ?? []
    if (
      !id ||
      !liveUuid(id) ||
      !created ||
      Date.now() - Number(created) >= LIVE_RETENTION_MS
    )
      saved = `${crypto.randomUUID()}.${Date.now()}.${crypto.randomUUID()}`
    else if (!proof || !liveUuid(proof))
      saved = `${crypto.randomUUID()}.${Date.now()}.${crypto.randomUUID()}`
    document.cookie = `${cookieName}=${saved}; Path=/; SameSite=Lax; Secure; Max-Age=1800`
    if (!document.cookie.split('; ').includes(`${cookieName}=${saved}`)) return
    const sessionId = saved?.split('.')[0]
    if (lastPayload && sessionId !== lastPayload.sessionId) {
      sendLeave()
      tabId = crypto.randomUUID()
      sequence = 0
    }
    const parsedAction = liveActionSchema.safeParse(action)
    const payload = {
      sessionId,
      chatProof: saved?.split('.')[2],
      tabId,
      sequence: ++sequence,
      page,
      visible: document.visibilityState === 'visible',
      kind,
      ...(parsedAction.success ? { action: parsedAction.data } : {}),
    }
    lastPayload = payload
    wasOnPublicPage = kind !== 'leave'
    void fetch('/_a/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (
          response.status !== 200 ||
          chatLoading ||
          document.getElementById('tanstack-visitor-chat')
        )
          return
        const value: unknown = await response.json()
        if (
          !value ||
          typeof value !== 'object' ||
          !('chat' in value) ||
          value.chat !== true
        )
          return
        await loadVisitorChat()
      })
      .catch(() => {})
  }

  let lastPayload:
    | {
        sessionId: string | undefined
        tabId: string
        sequence: number
        page: string
        visible: boolean
        kind: string
      }
    | undefined
  const sendLeave = () => {
    if (!lastPayload || !wasOnPublicPage) return
    const body = JSON.stringify({
      ...lastPayload,
      sequence: ++sequence,
      kind: 'leave',
    })
    wasOnPublicPage = false
    // Some clients (e.g. Apple Mail webviews, Firefox with beacons disabled)
    // have no Beacon API, so fall back to a keepalive fetch.
    if (typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(
        '/_a/live',
        new Blob([body], { type: 'application/json' }),
      )
      return
    }
    void fetch('/_a/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      cache: 'no-store',
    }).catch(() => {})
  }
  report = (action) => send('update', action)
  const onVisibility = () => send('update')
  // pageshow also fires on a normal load. Only a page restored from the
  // back/forward cache has left and needs to rejoin.
  const onPageShow = (event: PageTransitionEvent) => {
    if (event.persisted) send('update')
  }
  const timer = setInterval(() => send('update'), LIVE_HEARTBEAT_MS)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', sendLeave)
  window.addEventListener('pageshow', onPageShow)
  // On a normal load the first page_view follows and announces the visitor.
  // If it already happened (presence was turned on late), announce now.
  if (pageViewTracked) send('update')
  return () => {
    sendLeave()
    clearInterval(timer)
    report = undefined
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', sendLeave)
    window.removeEventListener('pageshow', onPageShow)
  }
}

function liveUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  )
}
