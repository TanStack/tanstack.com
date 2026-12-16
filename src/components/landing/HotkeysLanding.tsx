import * as React from 'react'
import { ClientOnly } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'

import { highlightInline, highlightLines } from './highlightLines'
import {
  LandingSection,
  LandingWindow,
  LibraryLandingShell,
} from './LibraryLanding'

// Live demos register real shortcuts, so their module only loads in the browser.
const loadDemos = createIsomorphicFn()
  .client(() => import('./HotkeysLandingDemos.client'))
  .server(async () => {
    throw new Error('Hotkeys landing demos only load in the browser.')
  })
const ShortcutLab = React.lazy(() =>
  loadDemos().then((m) => ({ default: m.ShortcutLab })),
)
const ScopesLab = React.lazy(() =>
  loadDemos().then((m) => ({ default: m.ScopesLab })),
)
const RebindLab = React.lazy(() =>
  loadDemos().then((m) => ({ default: m.RebindLab })),
)

const hotkeysPrompt =
  "Add keyboard shortcuts with TanStack Hotkeys. Register commands with useHotkey using Mod bindings so they work on macOS, Windows, and Linux. When an OS uses different keys, pass a platform object such as { default: 'Mod+Y', mac: 'Mod+Shift+Z' }, use null to leave a command off one OS, and add alternates for extra keys. Use physical [Code] bindings only where key position matters. Pass an array of keys such as ['G', 'G'] for a sequence. Define a hotkey that several components share once with hotkey(), which type-checks it and keeps its literal type. Wrap dialogs and other overlays in a HotkeysProvider with a scope and exclusive so their hotkeys suspend the rest of the page while they are open. Show platform-correct labels with useFormatForDisplay, set aria-keyshortcuts with useFormatForAria, and reveal hints with useHotkeyHint, which shows a hint while its modifier is held or after the first key of its sequence. Let users turn off single-key shortcuts with useSuspendCharacterKeys, and save that choice with suspendCharacterKeys and onSuspendCharacterKeysChange on HotkeysProvider. Declare app hotkeys with defineAppHotkeys, list them in a cheat sheet with useAppHotkeyList, and pass them to HotkeysProvider as appHotkeys, with customHotkeys and onCustomHotkeysChange to persist user rebinding. Use useHotkeyRecorder with detectConflicts and onReject to record new bindings. In a unit test, assert that findAppHotkeyConflicts(appHotkeys) returns an empty array, so no two app hotkeys collide on any OS."

// A hand-written save shortcut after a few bug reports. Each card points at
// the line that patches it, and most of those patches have holes.
const listenerCode = [
  "document.addEventListener('keydown', (e) => {",
  '  const el = document.activeElement',
  "  if (el?.closest('input, textarea')) return",
  "  if (el?.closest('button')) return",
  '  if (dialogOpen) return',
  '  if (e.isComposing) return',
  '  const mod = isMac ? e.metaKey : e.ctrlKey',
  "  if (mod && (e.key === 's' || e.code === 'KeyS')) {",
  '    e.preventDefault()',
  '    save()',
  '  }',
  '  // TODO: update the cheat sheet',
  '  // TODO: Ctrl+Y for redo, except on a Mac',
  '  // TODO: aria-keyshortcuts',
  '})',
]
const listenerLines = highlightLines(listenerCode.join('\n'), 'ts')

const edgeCases: Array<{
  tag: string
  title: string
  body: string
  lines: Array<number>
}> = [
  {
    tag: '⌘S',
    title: 'Browser shortcuts',
    body: '⌘S saves your doc, not the web page.',
    lines: [8],
  },
  {
    tag: 'Mod+S',
    title: 'Mac and Windows modifiers',
    body: 'Write Mod once. Mac users get ⌘, everyone else gets Ctrl.',
    lines: [6],
  },
  {
    tag: 'J in a textarea',
    title: 'Typing in a field',
    body: 'Letter shortcuts wait while someone types. ⌘S and Esc still work from the field.',
    lines: [2],
  },
  {
    tag: 'Esc',
    title: 'Dialogs over the page',
    body: 'Put the dialog in a scope, and Esc closes it, not the page behind it too.',
    lines: [4],
  },
  {
    tag: 'Enter on a button',
    title: 'Focused buttons and menus',
    body: 'Buttons keep Enter and Space, and menus keep their arrow keys.',
    lines: [3],
  },
  {
    tag: 'Dvorak · AZERTY · Русский',
    title: 'Other keyboard layouts',
    body: 'Shortcuts match the letter people press, and still work on non-Latin layouts.',
    lines: [7],
  },
  {
    tag: 'AltGr+Q → @',
    title: 'AltGr and input methods',
    body: "Typing @ on a German keyboard won't fire Ctrl+Alt+Q, and composing Japanese won't fire letter shortcuts.",
    lines: [5, 6],
  },
  {
    tag: '?',
    title: 'Out-of-date cheat sheets',
    body: 'Declare shortcuts once, and the cheat sheet and settings page read the same list.',
    lines: [11],
  },
  {
    tag: '⇧⌘Z · Ctrl+Y',
    title: 'Different keys on each OS',
    body: 'Redo is ⇧⌘Z on a Mac and Ctrl+Y on Windows. One binding carries both.',
    lines: [12],
  },
  {
    tag: 'aria-keyshortcuts',
    title: 'Screen readers and speech input',
    body: 'Label controls for screen readers, and let people turn off single-key shortcuts so speech input does not set them off.',
    lines: [13],
  },
]

// Lines a card points at. Hovering one lights its cards.
const linesWithCards = new Set(edgeCases.flatMap((item) => item.lines))

// Real completions from the Hotkey type for 'Mod+Shift+Arrow.
const completions = [
  ['Mod+Shift+Arrow', 'Down'],
  ['Mod+Shift+Arrow', 'Left'],
  ['Mod+Shift+Arrow', 'Right'],
  ['Mod+Shift+Arrow', 'Up'],
] as const

// The select line is unfinished, as if mid-typing. It is tokenized with its
// closing quote so the lines after it highlight normally, then shown without.
const typeErrorUnderline =
  'underline decoration-ds-terracotta-300 decoration-wavy underline-offset-4'
const editorSaveSource =
  "  save: { hotkey: 'Mod+Control+S' }, // Ctrl + Ctrl on Windows"
const editorRedoSource =
  "  redo: { hotkey: { default: 'Mod+Y', mac: 'Mod+Shfit+Z' } }, // misspelled"
// Where each bad string starts, so its Type error label lines up under it.
const saveErrorColumn = editorSaveSource.indexOf("'")
const redoErrorColumn = editorRedoSource.indexOf("'Mod+Shfit")
const [editorOpen, editorSelect, editorSave, editorRedo, editorClose] =
  highlightLines(
    [
      'defineAppHotkeys({',
      "  select: { hotkey: 'Mod+Shift+Arrow'",
      editorSaveSource,
      editorRedoSource,
      '})',
    ].join('\n'),
    'tsx',
    {
      "'Mod+Shift+Arrow'": { text: "'Mod+Shift+Arrow" },
      "'Mod+Control+S'": { className: typeErrorUnderline },
      "'Mod+Shfit+Z'": { className: typeErrorUnderline },
    },
  )

export default function HotkeysLanding() {
  return (
    <LibraryLandingShell
      description="Type-safe keyboard shortcuts that keep working in text fields, dialogs, other keyboard layouts, and every OS. One framework-agnostic core, plus adapters for React, Vue, Solid, Svelte, Angular, and more."
      headline="Great defaults for everyone. Superpowers for your power users."
      hero={
        <LiveDemo fallbackHeight="min-h-[27rem]" label="launch board">
          <ShortcutLab />
        </LiveDemo>
      }
      libraryId="hotkeys"
      prompt={hotkeysPrompt}
      promptLabel="Copy Hotkeys prompt"
    >
      <LandingSection tone="raised">
        <SectionHeader
          body="A keydown listener takes five minutes. Then someone types in a text box, opens your app on Windows, or uses a German keyboard, and the patches pile up."
          title="What a keydown listener misses"
        />
        <KeydownMisses />
      </LandingSection>

      <LandingSection>
        <div className="grid gap-12 lg:grid-cols-[0.65fr_1.35fr] lg:items-center">
          <SectionHeader
            body="Your editor autocompletes every shortcut, including the keys for each OS. Typos and impossible combos fail before you ship them."
            title="Typed shortcut strings"
          />
          <TypeSafetyEditor />
        </div>
      </LandingSection>

      <LandingSection tone="raised">
        <SectionHeader
          body="Wrap a dialog in an exclusive scope and it owns the keyboard. ⌘S saves the issue, not the board behind it, and the board's other shortcuts wait until it closes. Nothing else has to know the dialog is open."
          title="Hotkey scopes"
        />
        <div className="mt-12">
          <LiveDemo fallbackHeight="min-h-[33rem]" label="hotkey scopes">
            <ScopesLab />
          </LiveDemo>
        </div>
      </LandingSection>

      <LandingSection tone="accent">
        <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:items-center">
          <div>
            <SectionHeader
              body="List your shortcuts once and get a cheat sheet and a settings page out of it. Users press the keys they want, and Hotkeys tells them when something else already has them. Labels match each OS and keyboard layout, so ⌘P on a Mac is Ctrl+P on Windows."
              title="Shortcuts users can change"
            />
          </div>
          <LiveDemo fallbackHeight="min-h-[26rem]" label="shortcut settings">
            <RebindLab />
          </LiveDemo>
        </div>
      </LandingSection>

      <LandingSection>
        <SectionHeader
          body="See every registered shortcut and watch what fires as you press keys. Much better than console.log."
          title="Awesome Devtools"
        />
      </LandingSection>
    </LibraryLandingShell>
  )
}

function SectionHeader({
  body,
  title,
}: {
  body: React.ReactNode
  title: string
}) {
  return (
    <div className="max-w-180">
      <h2 className="font-ds-display text-ds-heading-1 md:text-ds-display-sm">
        {title}
      </h2>
      <p className="mt-6 border-l-2 border-(--landing-accent) pl-5 text-ds-body-sm text-text-secondary sm:text-ds-body-md">
        {body}
      </p>
    </div>
  )
}

function KeydownMisses() {
  // Hovering a card lights its lines, and hovering a line lights its cards.
  const [hovered, setHovered] = React.useState<{
    kind: 'card' | 'line'
    index: number
  } | null>(null)
  const litCards =
    hovered === null
      ? []
      : hovered.kind === 'card'
        ? [hovered.index]
        : edgeCases.flatMap((item, index) =>
            item.lines.includes(hovered.index) ? [index] : [],
          )
  const litLines =
    hovered === null
      ? []
      : hovered.kind === 'card'
        ? edgeCases[hovered.index].lines
        : [hovered.index]

  return (
    <div className="mt-12 grid gap-6 lg:grid-cols-[0.9fr_1.1fr] lg:items-start">
      <div className="lg:sticky lg:top-24">
        <LandingWindow label="keydown.ts">
          <pre className="overflow-x-auto py-4 font-ds-mono text-ds-mono-xs text-(--th-token)">
            <code>
              {listenerLines.map((line, index) => {
                const hasCard = linesWithCards.has(index)
                return (
                  <span
                    key={index}
                    className={`block h-7 whitespace-pre px-5 leading-7 transition-[background-color,opacity] duration-150 ${
                      litLines.includes(index)
                        ? 'bg-[rgb(var(--landing-glow)/0.16)] shadow-[inset_2px_0_0_var(--landing-accent)]'
                        : litLines.length === 0
                          ? ''
                          : 'opacity-35'
                    }`}
                    onMouseEnter={
                      hasCard
                        ? () => setHovered({ kind: 'line', index })
                        : undefined
                    }
                    onMouseLeave={hasCard ? () => setHovered(null) : undefined}
                  >
                    {line}
                  </span>
                )
              })}
            </code>
          </pre>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border-subtle px-5 py-4">
            <span className="font-ds-mono text-ds-mono-caps-xs uppercase text-text-primary/45">
              The same shortcut with Hotkeys
            </span>
            <code className="font-ds-mono text-ds-mono-sm text-(--th-token)">
              {highlightInline("useHotkey('Mod+S', save)", 'ts')}
            </code>
          </div>
        </LandingWindow>
        <p className="mt-3 hidden text-ds-label-sm text-text-primary/45 lg:block">
          Hover a card to find its patch, or a patch to find its card.
        </p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2">
        {edgeCases.map((item, index) => (
          <li
            key={item.title}
            className={`rounded-xl border bg-background-surface p-5 transition-[border-color,box-shadow] duration-150 ${
              litCards.includes(index)
                ? 'border-(--landing-accent) shadow-[0_0_28px_rgb(var(--landing-glow)/0.28)]'
                : 'border-border-subtle'
            }`}
            onMouseEnter={() => setHovered({ kind: 'card', index })}
            onMouseLeave={() => setHovered(null)}
          >
            <code className="inline-block rounded-md bg-[rgb(var(--landing-glow)/0.12)] px-2 py-1 font-ds-mono text-ds-mono-xs text-(--landing-accent-bright)">
              {item.tag}
            </code>
            <h3 className="mt-5 text-ds-heading-5 text-text-primary">
              {item.title}
            </h3>
            <p className="mt-2 text-ds-body-sm text-text-primary/60">
              {item.body}
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}

function LiveDemo({
  children,
  fallbackHeight,
  label,
}: {
  children: React.ReactNode
  fallbackHeight: string
  label: string
}) {
  const fallback = (
    <LandingWindow label={label}>
      <div className={fallbackHeight} />
    </LandingWindow>
  )
  return (
    <ClientOnly fallback={fallback}>
      <React.Suspense fallback={fallback}>{children}</React.Suspense>
    </ClientOnly>
  )
}

function TypeSafetyEditor() {
  return (
    <LandingWindow label="Editor.tsx">
      <div className="overflow-x-auto p-5 font-ds-mono text-ds-mono-xs leading-8 text-(--th-token) sm:p-6">
        <p className="whitespace-pre">{editorOpen}</p>
        <p className="whitespace-pre">
          {editorSelect}
          <span className="inline-block h-5 w-0.5 translate-y-1 bg-(--landing-accent-bright)" />
        </p>
        <div className="ml-6 mt-1 w-fit min-w-72 rounded-lg border border-border-default bg-background-subtle p-1.5 shadow-lg">
          {completions.map(([match, rest], index) => (
            <p
              key={`${match}${rest}`}
              className={`rounded px-3 leading-8 ${
                index === 0 ? 'bg-[rgb(var(--landing-glow)/0.16)]' : ''
              }`}
            >
              <span className="text-(--landing-accent-bright)">{match}</span>
              <span className="text-text-primary/70">{rest}</span>
            </p>
          ))}
        </div>
        <p className="mt-3 whitespace-pre">{editorSave}</p>
        <TypeErrorNote column={saveErrorColumn} />
        <p className="mt-3 whitespace-pre">{editorRedo}</p>
        <TypeErrorNote column={redoErrorColumn} />
        <p className="mt-3 whitespace-pre">{editorClose}</p>
      </div>
    </LandingWindow>
  )
}

// `ch` is one character of the editor's monospace font, so the label starts
// under the underlined string.
function TypeErrorNote({ column }: { column: number }) {
  return (
    <p className="mt-1" style={{ paddingLeft: `${column}ch` }}>
      <span className="inline-block rounded-md border border-ds-terracotta-300/40 bg-ds-terracotta-300/10 px-2.5 py-1 font-sans text-ds-label-sm font-bold leading-5 text-ds-terracotta-300">
        Type error
      </span>
    </p>
  )
}
