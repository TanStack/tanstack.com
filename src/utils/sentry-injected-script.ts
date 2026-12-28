type EventWithStackFrames = {
  exception?: {
    values?: { stacktrace?: { frames?: { filename?: string }[] } }[]
  }
}

// Scripts injected by the browser or extensions run without a source URL.
export function isInjectedScriptError(event: EventWithStackFrames) {
  const frames = (event.exception?.values ?? []).flatMap(
    (exception) => exception.stacktrace?.frames ?? [],
  )
  return (
    frames.length > 0 &&
    !frames.some((frame) => /^(https?|blob):/.test(frame.filename ?? ''))
  )
}
