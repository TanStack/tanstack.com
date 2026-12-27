# Agent Guidelines

TanStack.com marketing site built with TanStack Start.

## Core principles for every task

Before writing code, walk this ladder. Stop at the first answer that works.

1. **Does this need to exist?** → no: skip it (YAGNI)
2. **Already in this codebase?** → reuse it, don't rewrite
3. **Stdlib does it?** → use it
4. **Native platform feature?** → use it
5. **Installed dependency?** → use it
6. **One line?** → one line
7. **Only then:** the minimum that works

Inspired by https://github.com/DietrichGebert/ponytail

### Abstraction & repetition

- **KISS** — keep it simple, stupid. Boring code beats clever code.
- **WET > DRY** — write everything twice (or more) before abstracting. Three similar usages with diverging needs is the cue to extract; two is not.
- Premature DRY couples unrelated code through a shared abstraction that ends up fighting both callers. Duplication is cheaper than the wrong abstraction.

### What this means in practice

- Don't add error handling, fallbacks, or validation for cases that can't happen.
- Don't introduce helpers, wrappers, or config knobs "for later."
- Don't refactor surrounding code while fixing a bug.
- When tempted to abstract: count the call sites and check they actually want the same behavior. If not, leave the duplication.

## Essentials

- Package manager: `pnpm`
- The commit hook runs `pnpm test`, so don't also run it yourself before you commit. While you work, run only the tests that cover your change. If the hook fails, never bypass it.
- Don't run builds or tests after every change. This is a visual site; assume changes work unless reported otherwise.
- Rely on `tsc` or your built-in LSP integration (hopefully you have this)
- **Typesafety is paramount.** Never cast types; fix at source instead. See `.agents/typescript.md`.
- Don't use a bare `git stash`. Every worktree of this repo shares one stash, so you can pop someone else's work.

## Easy to miss

Agents have repeatedly got these wrong here:

- **Crashes:** find out how the bad value came about before you guard against it. Then search for other places with the same cause, and fix them or list them in your reply.
- **Links from outside:** anything from npm, GitHub, users or an API can be a `javascript:` URL. Check it with `isSafeHref` from `~/utils/url-boundary` before you render or open it.
- **Shared queries:** when you change a component's query options, make the same change in the route loader that prefetches them. If they differ, the page fetches twice.
- **Motion:** animations, carousels and tickers that play by themselves must not start for visitors who prefer reduced motion, and must stop if they turn that on later. Use `usePrefersReducedMotion` from `~/utils/usePrefersReducedMotion`. Motion's `useReducedMotion` doesn't follow later changes. Plain text that has to stay correct, such as "12s ago", should keep updating.

## Topic Guides

These files are in `.agents/`. Read the ones that apply before you start.

- [TypeScript Conventions](/.agents/typescript.md): Type inference, casting rules, generic naming
- [TanStack Patterns](/.agents/tanstack-patterns.md): Loaders, server functions, environment shaking
- [UI Style Guide](/.agents/ui-style.md): Visual design principles for 2026
- [Workflow](/.agents/workflow.md): Build commands, debugging, Playwright
- [Analytics](/.agents/analytics.md): GA4 event taxonomy, funnel definition, custom dimensions

## Writing and documentation

Use `tanner-writing-style` for public front-page headings and marketing copy,
and `editorial-restraint` for clarity and grounded claims, when those skills
are available. Front-page copy should be personable, punchy, and informal.
Lead with the benefit and preserve supplied sales emphasis while polishing
awkward phrasing. Concrete grounding does not require API names in every
headline or subhead; examples and linked documentation can carry that detail.

Keep API references and technical guides precise and approachable. Preserve
identifiers and explain actual behavior and relevant limitations without
imposing the marketing voice on reference documentation.

Write only what your source says. Don't fill gaps with a likely reason, benefit
or explanation of an option, even a harmless one. Leave it out of the text and
ask about it in your reply. Explain a technical term in plain words in the
sentence where it first appears.

Read relevant implementation, contracts, and examples before changing product
claims. Keep capabilities, measurements, guarantees, and comparisons accurate.
If a consequential claim is unsupported, offer a stronger accurate alternative
briefly and continue within the requested scope. Subjective praise and useful
promotional hooks do not need to become dry technical prose.
