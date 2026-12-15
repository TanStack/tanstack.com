---
title: 'Announcing TanStack Hotkeys 1.0'
published: 2026-12-15
draft: true
excerpt: TanStack Hotkeys 1.0 is here! A type-safe and accessibility-friendly hotkeys library for the web!
library: hotkeys
headerImage: https://media.tanstack.com/blog/tanstack-hotkeys-1-0/v30-title-poster.jpg
headerVideo: https://media.tanstack.com/blog/tanstack-hotkeys-1-0/v30.mp4
authors:
  - Kevin Van Cott
---

Introducing TanStack Hotkeys 1.0! It is here and the API is stable!

This project started out as what I thought would be just a 5-minute adventure into adding type-safety to defining hotkeys on a project that I was working on at the beginning of the year. I honestly couldn't believe that no one else had yet put effort into solving this problem in a type-safe way that was also nice to use. The closest thing I could find was [react-hotkeys-hook](https://github.com/JohannesKlauss/react-hotkeys-hook), which lets you import pre-built TypeScript key enums... which leaves much to be desired, personally. That particular project is otherwise pretty good, and I tried it out for a while. Eventually, I thought of enough other features that I wanted to add that I decided to just start my own project.

![Discord messages from January 18, 2026 showing the initial 1-hour TanStack Keys prototype and autocomplete](/blog-assets/announcing-tanstack-hotkeys-v1/discord-origin.png)

> I later found out while writing this blog post that someone made [this](https://github.com/webNeat/ctrl-keys) back in 2021 for vanilla JS, which solved type-safe shortcut definitions in a very similar way to what I eventually arrived at.

## Type-Safety is Just the Tip of the Iceberg

How hard can making a `window.addEventListener('keydown', () => {})` wrapper be? Well, apparently, very hard, or at least, more complex than you'd think. I thought that I would at most only have to work on this project for a few weeks this year and then it would be done and at the quality that it needed to be. But as I dove deeper into truly considering how to make this a comprehensive and accessible library that would make keyboard shortcuts work for all locales and keyboard layouts, I realized that this was going to be a much bigger project than I had originally anticipated. I also realized that there were a lot of edge cases that I had not considered, and that the library would need to be very flexible in order to accommodate all of them.

### `event.key` vs. `event.code` vs. deprecated `event.keyCode`

Every hotkeys library has to make a fundamental choice up front: do you match `event.key` (the character the OS produced) or `event.code` (the physical key position on a US QWERTY keyboard)?

When I first started this project, I was inspired by [this blog post](https://www.hazelduvall.dev/blog/posts/2025-01-10-all-javascript-keyboard-shortcut-libraries-are-broken.html) by Hazel Duvall, which explained just how broken existing JavaScript hotkeys libraries were when it comes to keyboard layouts. Because of that, I initially tried to lean on `event.key` as much as possible. It didn't take long to learn that neither `event.key` nor `event.code` works on its own.

If you only match `event.code`, you break remapped Latin layouts like Dvorak and AZERTY. On Dvorak, `S` sits where US `;` is, and on AZERTY, `A` and `Q` are swapped. Matching strictly by physical key position breaks muscle memory and causes shortcuts to fire on the wrong keys.

On the other hand, if you only match `event.key`, you break non-Latin scripts and modified keys. On Russian or Korean layouts, pressing `Mod+K` produces `л` or `ㅏ`, so `Mod+K` never fires. Even on Latin layouts, macOS `Option+S` produces `ß`, dead keys report `'Dead'`, and the unshifted number row on French AZERTY types characters like `&` and `é` instead of numbers.

You might think the easy fix is to check `event.key` first and fall back to `event.code` whenever it doesn't match. We tried that too, and naive fallbacks create their own bugs. On German keyboards, `AltGr+M` types `µ` and can accidentally fire `M`, and on AZERTY or German layouts, `Cmd++` or `Cmd+-` can fall back to `Mod+/` and break browser zoom.

And even though MDN warns everyone away from deprecated `event.keyCode`, there are still cases where browsers leave you no other choice. On macOS `Option` combos, `event.key` gives you the transformed character like `ß` while `event.code` ignores your layout, so legacy `keyCode` is still the only way to tell which letter key was actually pressed.

### IME composition (Chinese, Japanese, Korean)

If someone is typing in Chinese, Japanese, or Korean through an Input Method Editor (IME), pressing letters, `Enter`, or `Escape` is part of composing a character, not triggering your app's shortcuts. Checking `event.isComposing` handles most browsers, except Safari fires a trailing `Enter` `keydown` right after `compositionend` with `isComposing` already back to `false`. Catching that requires checking `event.keyCode === 229`, another spot where the deprecated property saves you from a real browser bug.

### Ignoring inputs (and other focused controls)

Most shortcut code checks `tagName === 'INPUT' || tagName === 'TEXTAREA'` and calls it good enough. In a real app, that misses a lot:

- `contenteditable` editors, `role="textbox"`, and inputs inside shadow roots behave like text fields too.
- Non-text inputs like `<input type="range">` or checkboxes shouldn't block single-key shortcuts on the rest of the page.
- A focused `<button>` needs to keep `Enter` and `Space` so keyboard users can activate it, while still letting a `K` shortcut fire.
- Inside a text field, users still expect `Mod+S`, `Escape`, and F-keys to work since none of those type a character, while single keys, `Enter`, and arrows belong to the field.

Really, you have to ask whether the focused control already uses the key that was pressed, not just whether the user is in an input.

### Open overlays and `Escape`

When a user opens a native `<dialog>`, a `popover`, or a modal from a UI library like Radix UI or Headless UI and hits `Escape`, they expect that overlay to close. If your page also has a global `Escape` shortcut, a normal document listener will fire behind the overlay or steal `Escape` before the overlay gets a chance to handle it.

### Missing `keyup` events

If you track held keys or modifiers, browsers don't guarantee you'll get a `keyup` for every `keydown`. On macOS, a system shortcut like `Cmd+Shift+4` swallows the `keyup`, and holding `Cmd` suppresses `keyup` for the other key altogether. Switching tabs or blurring the window can drop `keyup` events too, leaving naive trackers stuck thinking a modifier is still held down.

### Accessibility traps

Keyboard shortcuts and accessibility collide in a few ways that are easy to miss. Single-character shortcuts like `K` or `?` can fire by accident for speech-input users (WCAG 2.1.4) unless your app lets them pause character-only shortcuts. Custom shortcut recorders can trap keyboard-only users if `Tab` or `Escape` doesn't get them back out. And screen readers expect `aria-keyshortcuts` in a different format (`Meta+K` or `Control+K`) than what you show visually (`⌘ K` or `Ctrl+K`), with no valid format for multi-key sequences at all.

## All of the TanStack Hotkeys Features

TanStack Hotkeys handles all of the messy problems above out of the box. You don't have to configure a `matchBy` mode or write browser-specific workarounds for Safari IMEs, macOS Option keys, stuck `keyup` events, or open dialogs. Logical shortcuts match the typed character first and only fall back to key position when the character can't name a shortcut (like Cyrillic or Korean), while `ignoreInputs: 'auto'` and overlay `Escape` handling keep your shortcuts from fighting the rest of the page.

Here is a look at the main features in 1.0.

### Type-safe, layout-aware hotkeys (and physical bindings)

You get autocomplete and compile-time checks for modifiers, keys, and platform-aware `Mod` (`Cmd` on macOS, `Ctrl` everywhere else). When you genuinely want a physical key position (like WASD movement), wrap the code in brackets like `[KeyW]`, and if a shortcut differs by OS, pass a platform object:

```tsx
import { useHotkey } from '@tanstack/react-hotkeys'

export function Editor() {
  // Cmd+S on macOS, Ctrl+S on Windows/Linux (works inside the textarea)
  useHotkey('Mod+S', () => saveDocument())

  // Matches `?` on whichever key types it; ignored while typing
  useHotkey('?', () => openHelp())

  // Physical US W position (Z on French AZERTY)
  useHotkey('[KeyW]', () => moveUp())

  // Different defaults per platform
  useHotkey({ default: 'Mod+Y', mac: 'Mod+Shift+Z' }, () => redo())

  return <textarea />
}
```

### Unified sequences

There is no separate sequence hook or manager. A hotkey is either a single chord or an array of chords, and arrays work everywhere a hotkey is accepted (`useHotkey`, `useHotkeys`, `defineAppHotkeys`, formatters, and the recorder):

```tsx
import { useHotkeys } from '@tanstack/react-hotkeys'

export function Workspace() {
  useHotkeys([
    { hotkey: 'Mod+P', callback: () => openSearch() },
    { hotkey: ['G', 'H'], callback: () => goHome(), options: { timeout: 800 } },
    { hotkey: ['Mod+K', 'Mod+C'], callback: () => commentSelection() },
  ])

  return null
}
```

### Smart `ignoreInputs` and overlay support

With `ignoreInputs: 'auto'` (the default), shortcuts with `Mod`, `Escape`, F-keys, and media keys still fire inside text fields, while single keys, `Enter`, and arrows stay out of the user's way. Focused buttons keep `Enter` and `Space`, menus keep arrows and typeahead, and open native `<dialog>`, `popover`, and ARIA overlays get `Escape` first so global shortcuts don't fire behind them.

### Scopes (separate from DOM targets)

A `target` ref controls which DOM element has to be focused, while a `scope` controls which part of your app is active. Because scopes follow your component tree (including portals), a modal can suspend the rest of the app's shortcuts while it is open, and nested scopes automatically take precedence over their parents:

```tsx
import { useRef } from 'react'
import { HotkeysProvider, useHotkey } from '@tanstack/react-hotkeys'

export function EditDialog({ onClose }: { onClose: () => void }) {
  return (
    <HotkeysProvider scope="edit-dialog" exclusive>
      <DialogBody onClose={onClose} />
    </HotkeysProvider>
  )
}

function DialogBody({ onClose }: { onClose: () => void }) {
  const listRef = useRef<HTMLUListElement>(null)

  useHotkey('Escape', () => onClose())
  useHotkey('Mod+S', () => saveAndClose())
  // Only fires in this scope while focus is inside the list
  useHotkey('Delete', () => removeRow(), { target: listRef })

  return (
    <div role="dialog" aria-label="Edit">
      <ul ref={listRef} tabIndex={0} />
    </div>
  )
}
```

### App hotkeys, global cheat sheets, and user rebinding

Most apps eventually need a `?` cheat sheet, a command palette, and a way for users to customize shortcuts. `defineAppHotkeys` lets you declare your app's shortcuts and metadata in one typed place (including commands that start unbound), and `findAppHotkeyConflicts` lets you catch cross-platform collisions in unit tests:

```ts
import { defineAppHotkeys } from '@tanstack/react-hotkeys'

export const appHotkeys = defineAppHotkeys({
  'doc.save': { hotkey: 'Mod+S', meta: { name: 'Save', group: 'Document' } },
  'nav.home': { hotkey: ['G', 'H'], meta: { name: 'Go home' } },
  'palette.open': { hotkey: null, meta: { name: 'Command palette' } },
})
```

Once registered on `HotkeysProvider`, `useAppHotkeyList()` gives you every declared shortcut and its live status for a cheat sheet, and `useHotkeyRegistrations()` exposes mounted registrations with `.trigger()` for command palettes. For settings screens, `useHotkeyRecorder` pairs with `useCustomHotkeys()` to record chords or sequences, validate conflicts, and persist only the user's overrides:

```tsx
import {
  useAppHotkeys,
  useCustomHotkeys,
  useFormatForDisplay,
  useHotkeyRecorder,
} from '@tanstack/react-hotkeys'
import type { AppHotkeyId } from '@tanstack/react-hotkeys'

export function ShortcutRow({ id }: { id: AppHotkeyId }) {
  const { hotkey } = useAppHotkeys()[id]
  const { setCustomHotkey, findConflicts } = useCustomHotkeys()
  const formatForDisplay = useFormatForDisplay()
  const { isRecording, startRecording } = useHotkeyRecorder({
    maxSteps: Infinity, // Record chords or sequences; Enter commits
    validate: (recorded, context) =>
      findConflicts(id, recorded, context).length === 0 || 'Already in use',
    onRecord: (recorded, context) => setCustomHotkey(id, recorded, context),
    onClear: () => setCustomHotkey(id, null),
  })

  return (
    <button onClick={startRecording}>
      {isRecording
        ? 'Press keys, then Enter'
        : (hotkey && formatForDisplay(hotkey)) || 'Unassigned'}
    </button>
  )
}
```

### Display formatting, hints, and accessibility helpers

`useFormatForDisplay()` renders platform-appropriate labels (`⇧ ⌘ S` on macOS, `Ctrl+Shift+S` elsewhere), `useFormatForAria()` outputs valid `aria-keyshortcuts` values (and returns `undefined` for sequences or inactive hotkeys so React omits the attribute), and `useHotkeyHint()` tells you when a shortcut's modifiers are held and it can actually fire. You can also pass `suspendCharacterKeys` to `HotkeysProvider` to pause single-character shortcuts for speech-input users (WCAG 2.1.4).

```tsx
import {
  useFormatForAria,
  useFormatForDisplay,
  useHotkey,
  useHotkeyHint,
} from '@tanstack/react-hotkeys'

export function SaveButton() {
  useHotkey('Mod+S', () => saveDocument())
  const formatForAria = useFormatForAria()
  const formatForDisplay = useFormatForDisplay()
  const showHint = useHotkeyHint('Mod+S')

  return (
    <button
      onClick={() => saveDocument()}
      aria-keyshortcuts={formatForAria('Mod+S')}
    >
      Save {showHint && <kbd>{formatForDisplay('Mod+S')}</kbd>}
    </button>
  )
}
```

### Held keys, ten framework adapters, and Devtools

On top of the shortcut hooks, TanStack Hotkeys includes held-key tracking that reconciles modifier state when browsers drop `keyup` events, a framework-agnostic core (`@tanstack/hotkeys`) with ten adapters (React, Preact, Solid 2, Vue, Svelte 5, Angular, Lit, Alpine, Ember, and Octane), and Devtools panels to inspect active scopes, sequence progress, conflicts, and held keys, and to trigger callbacks while developing.

## Measuring Correctness vs. Bundle Size

It is easy to say a hotkeys library handles edge cases well, so before calling 1.0 ready I wanted actual numbers. Over the last couple of months, I ran cross-browser benchmark suites across Chromium, Firefox, and WebKit alongside esbuild bundle-size measurements (one `Mod+S` registration plus cleanup, minified ESM, gzipped) to see how correctness and bundle size evolved over the year and how we stack up against other libraries.

### How TanStack Hotkeys Evolved Through Alpha and Beta

We ran 36 published versions of `@tanstack/hotkeys`, all the way back to `0.1.0` from February 13 through `0.49.0` (the final build before 1.0), retrospectively against 159 sourced correctness checks and the same bundle-size fixture:

![Line chart tracing @tanstack/hotkeys across 36 releases in 2026 from 121/159 checks at 4.0 kB gzip in 0.1.0 to 159/159 checks at 11.1 kB gzip in 0.49.0, including the 2.4 kB drop at 0.20.0](/blog-assets/announcing-tanstack-hotkeys-v1/evolution-2026.png)

Looking at that curve tells the whole story of the year. `0.1.0` started at 121/159 (76.1%) and 4.0 kB gzip, right in the middle of the pack with other libraries, failing mostly on non-US layouts, shifted symbols, sequences, and AltGr. The `0.9.0` matching overhaul jumped us to 142/159 at 6.4 kB. In `0.20.0`, we replaced our `@tanstack/store` runtime dependency with a small built-in store implementing the same API, which shaved 2.4 kB gzip off core (9.5 kB down to 7.1 kB) without losing a single passing check. After our November audit (`0.33.1` scored 153/159), we fixed the remaining 6 edge cases in `0.34.0` through `0.36.0` to hit 159/159, and finished at 11.1 kB gzip in `0.49.0` with the full 1.0 feature set.

### Compared to Other Hotkey Libraries

For an apples-to-apples comparison across libraries, we also ran a 51-scenario objective suite (mostly trusted browser input, plus synthetic edge cases) where every library is scored against the exact same 51 scenarios across Chromium, Firefox, and WebKit, with unsupported API capabilities tracked separately from failures:

![Scatter plot comparing correctness out of 51 objective scenarios against gzipped bundle size across 10 hotkey libraries](/blog-assets/announcing-tanstack-hotkeys-v1/correctness-vs-bundle-size.png)

| Library                     | Version       | Pass (of 51) | Fail |  Unsupported |  Minified |      Gzip |    Brotli |
| --------------------------- | ------------- | -----------: | ---: | -----------: | --------: | --------: | --------: |
| **@tanstack/hotkeys**       | 0.49.0        |       **51** |    0 |            0 |   30.5 kB |   11.1 kB |   10.1 kB |
| **@tanstack/react-hotkeys** | 0.37.0\*      |       **51** |    0 |            0 | 33.6 kB\* | 12.2 kB\* | 11.2 kB\* |
| Mousetrap                   | 1.6.5         |           46 |    4 |            1 |    5.9 kB |    2.8 kB |    2.5 kB |
| react-hotkeys-hook          | 5.4.0         |           43 |    6 |   1 (+1 n/a) |    6.8 kB |    2.7 kB |    2.4 kB |
| tinykeys                    | 4.0.1         |           41 |    7 |   2 (+1 n/a) |    1.8 kB |    1.0 kB |    0.9 kB |
| hotkeys-js                  | 4.1.4         |           37 |    5 |            9 |   10.2 kB |    4.4 kB |    3.9 kB |
| UI SDK core                 | 0.1.0-beta.24 |           37 |    4 |           10 |    5.6 kB |    2.6 kB |    2.4 kB |
| Mantine `useHotkeys`        | 9.9.0         |           30 |   11 |   9 (+1 n/a) |    1.8 kB |    0.9 kB |    0.8 kB |
| KeyboardJS                  | 2.8.1         |           30 |   10 | 9 (+2 other) |   18.7 kB |    5.5 kB |    4.9 kB |
| VueUse `onKeyStroke`        | 15.1.0        |           12 |   10 |  26 (+3 n/a) |    2.9 kB |    1.4 kB |    1.3 kB |

_\*React adapter and competitor sizes were measured on Dec 7, 2026 (`@tanstack/react-hotkeys` 0.34.1); all correctness runs were re-verified on Dec 11._

On the larger 161-check suite (where unsupported checks are excluded per library), `@tanstack/hotkeys` passed 159/159 (100%), compared to Mousetrap at 141/156 (90.4%), `@zag-js/hotkeys` at 138/161 (85.7%), `tinykeys` at 129/159 (81.1%), and `react-hotkeys-hook` at 122/151 (80.8%).

I want to be upfront about the tradeoffs and caveats here. First, TanStack Hotkeys is obviously not the smallest library. At 11.1 kB gzip for one shortcut, it is roughly 11x `tinykeys` and 4x Mousetrap or `react-hotkeys-hook`. If you just need a single `Cmd+K` listener on a marketing page, `tinykeys` is great. With TanStack Hotkeys, you are paying about 8 kB gzip for layout and locale matching, smart input and overlay handling, scopes, sequences, recording, and accessibility helpers. Second, these are our own benchmark suites (built with help from AI agents), we fixed the 6 cases our own suite caught between `0.33.1` and `0.36.0`, and real-layout cross-library testing was Linux-only. Still, backed by 2,359 core unit/fuzz tests, 132 real OS keyboard layout tables, and 248 real-layout browser tests, this is the most confidence I have ever had shipping a 1.0.

## Getting Started

Huge thanks to everyone who opened issues on non-US keyboards, helped build the framework adapters, and tested alphas and betas throughout the year. Head over to the [TanStack Hotkeys docs](/hotkeys/latest) or jump straight into your framework's Quick Start guide to try 1.0 out:

- [React Hotkeys Quick Start](/hotkeys/latest/docs/framework/react/quick-start)
- [Preact Hotkeys Quick Start](/hotkeys/latest/docs/framework/preact/quick-start)
- [Vue Hotkeys Quick Start](/hotkeys/latest/docs/framework/vue/quick-start)
- [Solid Hotkeys Quick Start](/hotkeys/latest/docs/framework/solid/quick-start)
- [Svelte Hotkeys Quick Start](/hotkeys/latest/docs/framework/svelte/quick-start)
- [Angular Hotkeys Quick Start](/hotkeys/latest/docs/framework/angular/quick-start)
- [Lit Hotkeys Quick Start](/hotkeys/latest/docs/framework/lit/quick-start)
- [Alpine Hotkeys Quick Start](/hotkeys/latest/docs/framework/alpine/quick-start)
- [Ember Hotkeys Quick Start](/hotkeys/latest/docs/framework/ember/quick-start)
- [Octane Hotkeys Quick Start](/hotkeys/latest/docs/framework/octane/quick-start)
