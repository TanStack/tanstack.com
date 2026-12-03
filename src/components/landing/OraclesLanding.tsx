import { LibraryLandingShell } from './LibraryLanding'
import { LandingCopyPromptButton } from './LandingCopyPromptButton'

const oraclesPrompt = `Show me what oracle testing with @tanstack/oracles can find in this repository.

Download https://raw.githubusercontent.com/TanStack/oracles/main/packages/oracles/skills/oracles-explore/SKILL.md

Read it in full and follow it to explore this repository with Oracles.`

export default function OraclesLanding() {
  return (
    <LibraryLandingShell
      children={null}
      libraryId="oracles"
      headline="Give your agents a way to check their work."
      description="Define how your software should behave, then test the real implementation against an independent model. Oracles helps coding agents find bugs, preserve design decisions, and improve the checks as you learn."
      hero={
        <div className="min-w-0 overflow-hidden rounded-xl border border-border-default bg-background-surface">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border-subtle p-5 sm:px-6">
            <div>
              <h2 className="text-ds-heading-4">Try it in your repository</h2>
              <p className="mt-2 text-ds-body-xs text-text-secondary">
                Paste this prompt into your coding agent.
              </p>
            </div>
            <LandingCopyPromptButton prompt={oraclesPrompt} />
          </div>
          <pre className="whitespace-pre-wrap break-words p-5 font-ds-mono text-ds-mono-xs leading-relaxed text-text-secondary sm:p-6">
            <code>{oraclesPrompt}</code>
          </pre>
        </div>
      }
    />
  )
}
