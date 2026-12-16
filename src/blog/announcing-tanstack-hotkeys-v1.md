---
title: 'Announcing TanStack Hotkeys 1.0'
published: 2026-12-16
excerpt: TanStack Hotkeys 1.0 is here! A type-safe and accessibility-friendly hotkeys library for the web!
library: hotkeys
headerImage: https://media.tanstack.com/blog/tanstack-hotkeys-1-0/v30-title-poster.jpg
headerVideo: https://media.tanstack.com/blog/tanstack-hotkeys-1-0/v30.mp4
authors:
  - Kevin Van Cott
---

Introducing TanStack Hotkeys 1.0! It is here and the API is stable!

This project started out as what I thought would be just a 5-minute adventure into adding type-safety to defining hotkeys on a project that I was working on at the beginning of the year. I honestly couldn't believe that no one else had yet put effort into solving this problem in a type-safe way that was also nice to use. The closest thing I could find was [react-hotkeys-hook](https://github.com/JohannesKlauss/react-hotkeys-hook), which lets you import pre-built TypeScript key enums... which leaves much to be desired, personally. That particular project is otherwise pretty good, and I tried it out for a while. Eventually, I thought of enough other features that I wanted to add that I decided to just start my own project.

_Note: I later found out while writing this blog post that someone made [this](https://github.com/webNeat/ctrl-keys) back in 2021 for vanilla JS, which solved type-safe shortcut definitions in a very similar way to what I eventually arrived at._

![Discord messages from January 18, 2026 showing the initial 1-hour TanStack Keys prototype and autocomplete](/blog-assets/announcing-tanstack-hotkeys-v1/discord-origin.png)

## Type-Safety is Just the Tip of the Iceberg

How hard can making a `window.addEventListener('keydown', () => {})` wrapper be? Well, apparently, very hard, or at least, more complex than you'd think. I thought that I would at most only have to work on this project for a few weeks this year and then it would be done and at the quality that it needed to be. But as I dove deeper into truly considering how to make this a comprehensive and accessible library that would make keyboard shortcuts work for all locales and keyboard layouts, I realized that this was going to be a much bigger project than I had originally anticipated. I also realized that there were a lot of edge cases that I had not considered, and that the library would need to be very flexible in order to accommodate all of them.

### `event.key` vs. `event.code` vs. deprecated `event.keyCode`

Every time you set up a keyboard shortcut or build a hotkeys library, you have to make a fundamental choice up front: do you match on `event.key` (the character the OS produced) or `event.code` (the physical key position on a US QWERTY keyboard)?

When I first started this project, I was inspired by [this blog post](https://www.hazelduvall.dev/blog/posts/2025-01-10-all-javascript-keyboard-shortcut-libraries-are-broken.html) by Hazel Duvall, which explained just how broken existing JavaScript hotkeys libraries were when it comes to keyboard layouts. Because of that, I initially tried to lean on `event.key` as much as possible. It didn't take long to learn that neither `event.key` nor `event.code` works on its own.

If you only match `event.code`, you break remapped Latin layouts like Dvorak and AZERTY. On Dvorak, `S` sits where US `;` is, and on AZERTY, `A` and `Q` are swapped. Matching strictly by physical key position breaks muscle memory and causes shortcuts to fire on the wrong keys.

On the other hand, if you only match `event.key`, you break non-Latin scripts and modified keys. On Russian or Korean layouts, pressing `Mod+K` produces `л` or `ㅏ`, so `Mod+K` never fires. Even on Latin layouts, macOS `Option+S` produces `ß`, dead keys report `'Dead'`, and the unshifted number row on French AZERTY types characters like `&` and `é` instead of numbers.

You might think the easy fix is to check `event.key` first and fall back to `event.code` whenever it doesn't match. We tried that too, and naive fallbacks create their own bugs. On German keyboards, `AltGr+M` types `µ` and can accidentally fire `M`, and on AZERTY or German layouts, `Cmd++` or `Cmd+-` can fall back to `Mod+/` and break browser zoom.

And even though MDN warns everyone away from deprecated `event.keyCode`, there are still cases where browsers leave you no other choice. On macOS `Option` combos, `event.key` gives you the transformed character like `ß` while `event.code` ignores your layout, so legacy `keyCode` is still the only way to tell which letter key was actually pressed.

### Ignoring inputs (and other focused controls)

Most keyboard shortcut libraries at least have simple checks similar to `tagName === 'INPUT' || tagName === 'TEXTAREA'` and call it good enough. In a real app, that breaks down quickly: `contenteditable` editors, `role="textbox"`, shadow DOM inputs, non-text inputs like sliders or checkboxes, and focused buttons or menus all have different expectations for which keys they own.

Really, you have to ask whether the focused control already uses the key that was pressed, not just whether the user is in an input. Not to mention that if you're manually writing your event listeners, you may forget about properly ignoring input events to begin with!

### Open overlays and `Escape`

When a user opens a native `<dialog>`, a `popover`, or a modal from a UI library like Radix UI or Headless UI and hits `Escape`, they expect that overlay to close. If your page also has a global `Escape` shortcut, a normal document listener will fire behind the overlay or steal `Escape` before the overlay gets a chance to handle it.

### IME composition (Chinese, Japanese, Korean)

If someone is typing in Chinese, Japanese, or Korean through an Input Method Editor (IME), pressing letters, `Enter`, or `Escape` is part of composing a character, not triggering your app's shortcuts. Checking `event.isComposing` handles most browsers, except Safari fires a trailing `Enter` `keydown` right after `compositionend` with `isComposing` already back to `false`. Catching that requires checking `event.keyCode === 229`, another spot where the deprecated property saves you from a real browser bug.

### Missing `keyup` events

If you track held keys or modifiers, browsers don't guarantee you'll get a `keyup` for every `keydown`. On macOS, a system shortcut like `Cmd+Shift+4` swallows the `keyup`, and holding `Cmd` suppresses `keyup` for the other key altogether. Switching tabs or blurring the window can drop `keyup` events too, leaving naive trackers stuck thinking a modifier is still held down.

### Accessibility traps

Keyboard shortcuts and accessibility collide in a few ways that are easy to miss. Single-character shortcuts like `K` or `?` can fire by accident for speech-input users (WCAG 2.1.4) unless your app lets them pause character-only shortcuts. Custom shortcut recorders can trap keyboard-only users if `Tab` or `Escape` doesn't get them back out. And screen readers expect `aria-keyshortcuts` in a different format (`Meta+K` or `Control+K`) than what you show visually (`⌘ K` or `Ctrl+K`), with no valid format for multi-key sequences at all.

Putting all of those edge cases together, here is what the matching path for a single keypress actually had to become:

```mermaid
flowchart TD
  E["KeyboardEvent"] --> IME{"IME composing?"}
  IME -- "Yes" --> NO["No match"]
  IME -- "No" --> MOD{"Control, Alt, and Meta match? (AltGr clears synthetic Ctrl+Alt)"}
  MOD -- "No" --> NO
  MOD -- "Yes" --> KIND{"Physical [Code] or logical key?"}
  KIND -- "Physical [Code]" --> PHYS{"Not AltGr, Shift matches, and event.code matches?"}
  PHYS -- "Yes" --> S3["Match (exact)"]
  PHYS -- "No" --> NO
  KIND -- "Logical key" --> EXACT{"event.key matches (or macOS Cmd+Shift+symbol)?"}
  EXACT -- "Exact key and Shift" --> S3
  EXACT -- "Symbol with implicit Shift" --> S2["Match (symbol)"]
  EXACT -- "No" --> FB{"Shift matches and layout fallback applies? (Non-Latin, macOS Option, dead key, digit row)"}
  FB -- "Yes (fallback key matches)" --> S1["Match (fallback)"]
  FB -- "No" --> NO
  S3 --> RANK["Pick winner: 1. Active scope, 2. Exact over symbol over fallback, 3. Physical over logical"]
  S2 --> RANK
  S1 --> RANK
```

If you're hand-rolling `keydown` listeners (or letting a coding agent whip one up for you), chances are it isn't handling half of that tree. TanStack Hotkeys takes care of it so you don't have to.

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

### App hotkeys and global cheat sheets

Most apps eventually need a `?` cheat sheet and a command palette that knows about every shortcut in the app. `defineAppHotkeys` lets you declare your app's shortcuts and metadata in one typed place (including commands that start unbound), and `findAppHotkeyConflicts` lets you catch cross-platform collisions in unit tests:

```ts
import { defineAppHotkeys } from '@tanstack/react-hotkeys'

export const appHotkeys = defineAppHotkeys({
  'doc.save': { hotkey: 'Mod+S', meta: { name: 'Save', group: 'Document' } },
  'nav.home': { hotkey: ['G', 'H'], meta: { name: 'Go home' } },
  'palette.open': { hotkey: null, meta: { name: 'Command palette' } },
})
```

Once registered on `HotkeysProvider`, `useAppHotkeyList()` gives you every declared shortcut and its live status for a cheat sheet, and `useHotkeyRegistrations()` exposes mounted registrations with `.trigger()` for command palettes.

### User rebinding and the hotkey recorder

For settings screens where users can customize their own shortcuts, `useHotkeyRecorder` pairs with `useCustomHotkeys()` to record chords or sequences, validate against conflicts, and persist only the user's overrides:

```tsx
const { setCustomHotkey, findConflicts } = useCustomHotkeys()
const { isRecording, startRecording } = useHotkeyRecorder({
  maxSteps: Infinity, // Record chords or sequences; Enter commits
  validate: (recorded, ctx) =>
    findConflicts(id, recorded, ctx).length === 0 || 'Already in use',
  onRecord: (recorded, ctx) => setCustomHotkey(id, recorded, ctx),
  onClear: () => setCustomHotkey(id, null),
})

return (
  <button onClick={startRecording}>
    {isRecording ? 'Press keys, then Enter' : formatForDisplay(hotkey)}
  </button>
)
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

### Held-key and lock-key tracking

If you need to know which keys or modifiers are currently held down (for example, to show live key state or drive hold-to-activate UI), hooks like `useHeldKeys()`, `useHeldKeyCodes()`, and `useKeyHold()` track live key state while reconciling modifiers automatically when browsers drop `keyup` events. You can also track lock keys like Caps Lock, Num Lock, and Scroll Lock with `useKeyLockState()` (handy for password fields or canvas tools).

### Built-in Devtools

`@tanstack/hotkeys-devtools` (along with framework devtools panels for React, Preact, Solid, Vue, Svelte, and Angular) lets you inspect active scopes, live sequence progress, conflicts, and held keys, and trigger shortcut callbacks directly while developing.

## TanStack Hotkeys Is a System

We made a deliberate tradeoff with TanStack Hotkeys: we set out to make this the most correct, user-friendly, and accessible hotkeys library available. That also makes it one of the larger hotkey libraries out there, at about 11.2 kB gzip for `@tanstack/hotkeys` 1.0.0 (`12.2 kB` with React).

If you just need a single `Cmd+K` listener on a marketing page, a 1 kB library like `tinykeys` is great. When keyboard shortcuts are a real part of your application across international layouts, overlays, scopes, sequences, and assistive tech, you need a full system, and those extra kilobytes are paying for real behavior.

You can see that tradeoff play out across our releases from `0.1.0` in February to `1.0.0` today, measured against our 159-check cross-browser suite (Chromium, Firefox, and WebKit):

![Line chart tracing @tanstack/hotkeys across releases in 2026 from 121/159 checks at 4.0 kB gzip in 0.1.0 to 159/159 checks at 11.2 kB gzip in 1.0.0, including the 2.4 kB drop at 0.20.0](/blog-assets/announcing-tanstack-hotkeys-v1/evolution-2026.png)

In `0.1.0`, we scored 121/159 at 4.0 kB gzip, right in the middle of the pack. As we fixed layout matching (`0.9.0`), added scopes and unified sequences (`0.16.0`), swapped out `@tanstack/store` for a small built-in store (`0.20.0`, saving 2.4 kB gzip), and closed the remaining edge cases (`0.36.0`), correctness climbed to 159/159.

Here is how `1.0.0` compares to other hotkey libraries on our 51-scenario cross-browser suite:

![Scatter plot comparing correctness out of 51 objective scenarios against gzipped bundle size across 10 hotkey libraries](/blog-assets/announcing-tanstack-hotkeys-v1/correctness-vs-bundle-size.png)

To be clear about what "correctness" means on these charts: both suites are custom internal benchmarks we built around the keyboard-matching scenarios we care about, sourced from web specs (UI Events, HTML, WAI-ARIA) and real-world bug reports. They test exact modifier matching, sequences, international layouts and modified keys (non-Latin scripts, macOS Option, dead keys, AltGr, and IME composition), dropped `keyup` recovery, editable and ARIA input handling, `<dialog>`/`popover` `Escape` behavior, and SSR safety across Chromium, Firefox, and WebKit. Libraries that intentionally skip features like sequences or shortcut recording naturally score lower on the 51-scenario chart too.

Every library on that chart sits at a different point on the size-versus-correctness curve, and we are happy owning the top-right corner. Most of these other libraries didn't even try to handle a lot of the edge cases that we are, and I don't necessarily hold it against them. A lot of this complexity feels like it should be handled by the browser, but it isn't, so we did it ourselves.

## How We Test Across International Layouts

A lot of our confidence in 1.0 comes from how we test it. Writing synthetic `new KeyboardEvent('keydown', { key: 's', code: 'KeyS' })` tests by hand is easy to fool because those tests only verify the assumptions you already had in your head.

To test international keyboards for real, we built our core suite around **132 real OS keyboard layout tables**: 51 Linux layouts extracted from `xkeyboard-config`, 32 Windows layouts from Unicode CLDR, and 49 macOS layouts extracted using Apple's `UCKeyTranslate` on a real Mac. Those tables generate **106,774 key presses** (26,158 distinct keydown events) in our test suite, verifying reachability, AltGr behavior, record-then-match roundtrips, out-of-order key releases, and zero accidental collisions.

On top of the layout tables, CI runs:

- **248 real-layout browser tests** on Linux using Playwright, `setxkbmap`, and `xdotool` to switch between 16 real keyboard layout setups in Chromium and Firefox.
- **2,359 core unit, property, and fuzz tests**, including `fast-check` fuzzing over random events, hotkey strings, and sequences.
- **Cross-OS, cross-engine E2E tests** across Chromium, Firefox, and WebKit on Linux, macOS, and Windows, plus specs against real Radix UI and Headless UI dialogs.

## Getting Started

Huge thanks to everyone who opened issues on non-US keyboards, helped build the framework adapters, and tested alphas and betas throughout the year. I can't believe that even before we published 2.0, we had already hit 2 million downloads per week! 🤯

Head over to the [TanStack Hotkeys docs](/hotkeys/latest) or jump straight into your framework's Quick Start guide to try 1.0 out:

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
