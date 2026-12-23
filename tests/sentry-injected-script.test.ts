import assert from 'node:assert/strict'
import test from 'node:test'
import { isInjectedScriptError } from '../src/utils/sentry-injected-script'

const withFrames = (...filenames: (string | undefined)[]) => ({
  exception: {
    values: [
      { stacktrace: { frames: filenames.map((filename) => ({ filename })) } },
    ],
  },
})

test('errors thrown only from scripts without a source URL are injected', () => {
  assert.equal(isInjectedScriptError(withFrames('undefined')), true)
  assert.equal(
    isInjectedScriptError(withFrames(undefined, '[native code]')),
    true,
  )
})

test('errors with an app frame or no stack trace are still reported', () => {
  assert.equal(
    isInjectedScriptError(
      withFrames('undefined', 'https://tanstack.com/assets/main-abc.js'),
    ),
    false,
  )
  assert.equal(
    isInjectedScriptError(withFrames('blob:https://tanstack.com/1')),
    false,
  )
  assert.equal(isInjectedScriptError({}), false)
  assert.equal(isInjectedScriptError({ exception: { values: [{}] } }), false)
})
