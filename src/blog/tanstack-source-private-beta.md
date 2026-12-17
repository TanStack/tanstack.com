---
title: 'TanStack Source Is in Private Beta: Source Control Built for Agents'
published: 2026-12-17
excerpt: TanStack Source is a git forge built for AI-assisted development. Agents get the whole forge from the CLI, REST and MCP, CI never holds a secret, and strangers never reach your agents unchecked.
authors:
  - Alem Tuzlak
---

![TanStack Source private beta](/blog-assets/tanstack-source-private-beta/header.png)

# TanStack Source Is in Private Beta: Source Control Built for Agents

Coding agents now open pull requests, wait on CI, fix failed tests and read your issues. On many teams, they now do a real share of the work.

The forge they work in was built for a person at a keyboard. Agents poll APIs to learn that CI is done. They lose the context of the last session. And in CI, the agent that reads a stranger's issue runs in the same job as your repository's secrets.

We spent this year on a forge built for how teams work now. Today, **TanStack Source opens as a private beta**: a git forge for AI-assisted development, with security in CI and on the platform as part of the design, not an add-on.

It is a beta, and we want you to help shape it. This post explains what we set out to fix, what Source does today, and how to get in.

## Forges have not caught up with agents

Look at how most teams use agents today:

- **Agents wait the hard way.** To learn that CI is done or that a pull request merged, an agent polls an API in a loop.
- **Context gets lost.** The next agent, or the next person, does not know what the last agent was asked or what it decided.
- **CI agents sit next to secrets.** An agent on a pull request runs inside a job that holds the repository's secrets and model keys.
- **Text from strangers reaches the agent.** An issue body, a comment or a pull request description goes straight into the prompt.

That last point is no longer theory. This year, security researchers at [Microsoft](https://microsoft.com/en-us/security/blog/2026/06/05/securing-ci-cd-in-agentic-world-claude-code-github-action-case) and the [Cloud Security Alliance](https://labs.cloudsecurityalliance.org/research/csa-research-note-ai-github-actions-security-20260503-csa-st/) wrote up the same pattern. An agent in CI reads text from someone outside the project, while it holds tools and secrets. A hidden instruction in that text is enough to leak them.

## We learned this the hard way

On May 11, 2026, an attacker published 84 malicious versions of 42 `@tanstack/*` packages to npm, in about six minutes. No npm token was stolen. The attack chained three things that GitHub Actions allows:

1. A `pull_request_target` workflow ran code from the attacker's fork in the context of our repository.
2. That code saved a poisoned pnpm store into a cache that our release workflow restored later.
3. In the release job, the malware read the OIDC token from the memory of the runner, and published straight to npm.

We wrote up each step, and what we changed, in our [postmortem](https://tanstack.com/blog/npm-supply-chain-compromise-postmortem).

That incident is a big reason why CI on Source is safe by default. Each link of that chain is closed by the design of the forge, not by a setting that each repository must remember:

- **There is no `pull_request_target`.** A run from a fork is `untrusted`. It waits until a person with write access approves it, then runs with a read-only token and no secrets by default.
- **A fork never writes a cache that a release reads.** A fork saves only the cache of its own pull request. Only protected runs save the cache that other runs read.
- **An untrusted run never gets an OIDC token.** Only a job of a trusted or protected run that asks for one gets it, and it is good for 5 minutes and for one audience.

You can harden GitHub workflows by hand, and we did. But each repository must get it right, every time, and one missed file is enough. We wanted a forge where the safe path is the default.

## What we set out to build

We started from three rules:

1. **The forge speaks agent.** Every feature works from a CLI, a REST API and MCP, not only from a web page.
2. **No secret lives where untrusted code runs.** Not in a CI job, and not in the prompt of an agent.
3. **People decide what ships.** Agents do the work. Only people approve. The factory merges only if an admin turns on auto-merge, which is off by default.

Then we built everything a team expects from a forge on top of those rules: plain git over HTTPS, issues, pull requests, reviews, forks, releases, CI, organizations and two-way sync with GitHub.

## Built for how agents actually work

An agent does not click through a web page. It runs commands, reads JSON and waits for things to happen. So every feature of Source works the same way from three places:

- **`src`, our CLI**, has the commands of `gh`. An agent that knows `gh pr create` already knows `src pr create`.
- **A REST API and an MCP endpoint** give the same features. Tests in our repository fail when one of the three falls behind.
- **One `agents.md`** per repository tells any agent how to work on it.

`src agent setup` installs a skill that teaches Claude Code, Codex, Cursor and other agents to use `src` in place of `gh`. After that, your agent knows the forge.[^access]

### Live streams, not poll loops

Agents wait a lot: for CI, for a review, for a push. On Source, `src watch` follows a live stream of the forge and prints each change as it happens.

```sh
src watch checks 7 --exit-status
```

The command ends when the checks of pull request 7 are done, and its exit code says if they passed. It needs no poll loop and no webhook server.

### Handoffs between agents

Claude Code, Codex, Cursor and OpenCode can upload their session transcripts to a pull request. Source sums up why the change exists, what was asked and what was decided. The next agent reads that summary and continues. **Memories** keep what your agents learned about the repository, outside git, and people can edit them on the web.

### Agents that fix things, not only comment

The **agent factory** runs agents on the forge itself. Turn on the ones you want:

- **CI self-heal** fixes the cause of a failed run, never by deleting a test.
- **Conflict fixer** merges the base into a pull request.
- **Dependencies** opens update pull requests from a plan that code builds, and fixes the code when CI fails.
- **Review, security audit, architecture and impact** explain a pull request before you read the diff.

You can also write your own agents in TypeScript with TanStack AI. In every case, **the model keys stay on the forge**. No agent container holds them.

## CI that is safe by default, and fast

This is the part we are most proud of.

A CI job on Source never holds a secret value. Each secret is a placeholder, a new random string for each run. When the job sends a request to a host that the secret is bound to, the forge swaps the placeholder for the real value on the way out.

```ts
import { defineWorkflow, pullRequest } from '@tanstack-source/ci'

export default defineWorkflow('pr', {
  on: [pullRequest({ branches: ['main'] })],
}).job('test', {
  environment: 'preview',
  secrets: { NX_CLOUD_ACCESS_TOKEN: {} },
  egress: ['registry.npmjs.org', 'cloud.nx.app'],
  steps: [
    { name: 'Install', run: 'pnpm install --frozen-lockfile' },
    { name: 'Test', run: 'pnpm nx run-many -t test' },
  ],
})
```

In this job, `NX_CLOUD_ACCESS_TOKEN` holds only a placeholder. The real token goes only to `cloud.nx.app`, only in its header. A script that prints the variable, or sends it to any other host, gives away only the placeholder.

```mermaid
sequenceDiagram
    participant Job as CI job (placeholder only)
    participant Forge as Source egress
    participant Host as cloud.nx.app
    Job->>Forge: request with tss_ph_... in Authorization
    Forge->>Forge: Is the host bound to this secret? Is the run allowed?
    Forge->>Host: request with the real token
    Host-->>Job: response
```

### The GitHub Actions footguns we removed

GitHub Actions leaves a few sharp edges for each repository to get right. Many of the CI leaks of recent years came through them. On Source, we removed them from the design, so no repository has to remember.

| The footgun on GitHub Actions                                                                     | On Source                                                                                                                                                |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull_request_target` runs with your secrets, and one checkout of the fork's code hands them over | There is no such trigger. A fork's pull request runs only after a person with write access approves it, with a read-only token and no secrets by default |
| Every step can read the secrets of its job, and print them or send them anywhere                  | No secret value enters a job. A step sees only a placeholder                                                                                             |
| A run of fork code can save a cache that your release restores later                              | A fork saves only the cache of its own pull request. Only protected runs save the cache that other runs read                                             |
| A tag like `@v4` can move to new code after you reviewed it                                       | A job runs a GitHub action only at a full commit SHA, and `src ci update` pins it for you                                                                |
| A comment or an issue from anyone can start a workflow that has your secrets                      | It waits for a person with write access. Then it runs with no write permission, and no secret unless an admin lets untrusted runs use an environment     |
| A pull request can edit its workflow file to ask for more                                         | Secrets, permissions and egress hosts come from the base branch. A pull request that asks for more runs without it, with a warning                       |
| A pull request's workflow names its own concurrency group, so it can cancel or hold up a deploy   | Groups come from the base branch, one for each trust level. A stranger's pull request never touches a deploy                                             |
| The model key of an AI agent sits in a workflow secret                                            | The key stays on the forge. The agent never holds it                                                                                                     |

Two more guards sit on top. **Production secrets go only to protected runs**: pushes to a branch whose rule requires a pull request. And **hidden checks** live in the vault, for admins only, so contributors and their agents see the result but cannot read or change the check.

### Workflows in TypeScript, checked by types

A workflow is a TypeScript file in `.source/workflows/`, not YAML. Your editor and `tsc` check it before it ever runs:

- **`needs` takes only jobs that the workflow declared.** A typo in a job name is a type error.
- **Each step's `ctx` is typed from its job**: the matrix cell with its exact types, the inputs, the outputs of the jobs it needs, and a placeholder for each secret it declared.
- **A step can be a TypeScript function**, not only a shell line.

```ts
import { defineWorkflow, push } from '@tanstack-source/ci'

export default defineWorkflow('release', { on: [push({ branches: ['main'] })] })
  .job('build', {
    outputs: ['version'],
    steps: [
      { name: 'Version', do: async (ctx) => ctx.setOutput('version', '1.4.0') },
    ],
  })
  .job('publish', {
    needs: ['build'],
    steps: [
      {
        name: 'Tag',
        do: async (ctx) => {
          await ctx.sh`git tag v${ctx.needs.build.outputs.version}`
        },
      },
    ],
  })
```

Here `ctx.needs.build.outputs.version` is checked: a wrong job or output name fails in your editor, not in a run ten minutes later. Your agent gets the same checks, so it can write and fix workflows with the type checker as its guide.

On the forge, each job runs in a fresh VM.

### Test your CI on your machine

A failed CI job usually means a push, a wait for a machine, and another push. On Source, you run the job on your machine first:

```sh
src ci plan               # check each workflow and list its jobs
src ci run release build  # run one job, as the forge runs it
```

`src ci run` uses the same runner code as the forge, with the same workflow file, steps, matrix cell and needs. It works without the forge. The steps run in your checkout with your own tools, and writes to the forge are dry runs unless you add `--live`. The forge never sends your repository's secrets to a local run. You give the job its values yourself, from your environment or your `.env` file, and it reads only the secrets that it declares. If you are a reader of the `development` environment, `src env pull --env development` writes those values to `.env` for you. Nobody reads the values of `production` back.

When a job fails on the forge with a matrix cell, inputs and needs that are hard to set up by hand, copy its repro command from the run page:

```sh
src ci run --repro '<run>/test (shard: 2)'
```

It runs that exact job cell again on your machine. Fix it there, and push once. Your agent can do the same loop, with no push for each try.

### Nearly 2x faster than GitHub's standard runner

Safe CI is no good if it is slow. So we measured. The workload is the install, build and unit tests of TanStack/form, with no cache, in a private repository on each side. Each time is the median of 5 to 6 runs:

| Machine                        | Time       | Speed       |
| ------------------------------ | ---------- | ----------- |
| GitHub standard runner, 2 vCPU | 3 min 47 s | 1x          |
| Source medium, 2 vCPU          | 2 min 4 s  | 1.8x faster |
| Source large, 4 vCPU           | 1 min 57 s | 1.9x faster |

The faster run does not cost more. At list prices, the Source medium run cost $0.023 and the GitHub run cost $0.024. Source bills by the second, and GitHub rounds each job up to the whole minute.

### Caches that skip the work

The fastest job is the one that does not run. Source caches at each level, and the most common cache is on by default:

- **Package downloads.** The caches of pnpm, npm, Yarn and Bun are on by default. They stay on the disk of the repository, so there is no archive to restore or save. A deploy has its own cache, and forks get none.
- **Unchanged jobs.** Give a job its `inputs`. When those files did not change since a run where the job passed, the job takes that pass and starts no container. A docs fix no longer runs your tests again.
- **Merges.** When a pull request from a branch of the repository merges, and the merge commit has the files that it tested, jobs that use no secret or permission take its pass. The push to `main` does not run everything again.
- **Slow steps.** `cache: { inputs, outputs }` skips a step, like a build, when its input files did not change, and brings back the files it made. `cache: { package }` skips the tests of the packages that did not change.
- **Nx and Turborepo tasks.** Every job gets a task cache with no setup and no Nx Cloud or Vercel account. Forks cannot write to it.

With that task cache, the same TanStack/form run on an unchanged commit took under a minute. And you do not have to write the cache keys yourself: the CI cache agent reads which files the Node programs of each step read, and opens a pull request that caches your steps.

### Agents can see where CI time goes

Slow CI costs every pull request. Source keeps the time of each part of each job: the wait for a slot, the start of the VM, the checkout and each step. For each job, it also records the machine and the CPU time that the job used, with the time the host held back, the wait on disk and the throttling.

Each job is compared with the median of its last 10 passing runs, for both time and CPU use. So you can tell a slower machine from a commit that does more work.

Your agent reads the same numbers, with `src ci timing`, the MCP tool `get_ci_run_timing` or REST:

```text
$ src ci timing <run> --job test
step   Install dependencies   success  +29.5 s   21.4 s
step   Test                   success  +50.9 s   98.2 s
Speed: 151.3 s, 34% slower than the median of its last 10 successful runs (113.0 s).
CPU time: 760.0 s busy in 151.3 s, 11.0 s held back by the host, 2.5 s waiting on disk, throttled 0.2 s.
CPU use: 760.0 s, 60% more than the median of its last 10 passing runs (475.0 s), on the same CPU model.
```

Ask your agent to make CI faster, and it starts from real numbers, not from a guess.

## A platform that keeps strangers away from your agents

Open source means text from strangers. On Source, that text does not reach your agents unchecked.

- **Screened before it opens.** An AI model reads each issue and pull request from someone without write access. Spam is rejected. A prompt injection is held for a maintainer, and agents never read it.
- **Bans need proof.** The spam agent closes spam. Code, not the model, decides a ban, and a banned person can appeal.
- **Push protection.** A push that adds a `.env` file, a known secret format, or a big binary outside Git LFS is refused.
- **The basics are there.** Two-factor sign-in with an app or a passkey, a security log for every account, and SSO and SCIM on Enterprise.

## Private where you need it, public where you want it

GitHub gives a repository one switch: public or private. Real projects are not that simple. You build in the open, but some things must stay with the team: the next release, the keys, some of the checks. Source makes each of these private on its own, and keeps the rest open.

### Private pull requests

Build a change in a public repository before anyone knows about it: a v1, an experiment, or the blog post for a release.

```sh
src pr create --private --title "Version 1" --body "Not public yet"
```

The branch lives in a private companion repository, so its commits stay out of the public repository until you merge. Otherwise it is a normal pull request, with CI and agents. To show it to an outside reviewer, share it read only, by a link or by name, for 1, 7 or 30 days.

### Private files, like `.env`

`.env` files, local keys and internal docs live in the vault, encrypted on the forge, each at its path, never in git.

```sh
src vault put .env                               # only you can read it
src vault put config/dev.json --scope role:read  # everyone who can read the repository gets it
```

`src repo clone` writes the files into each new clone, and `src pull` keeps them up to date. Push protection refuses a push that adds a `.env` file, so one cannot slip into git by mistake.

### Hidden workflows

Some checks must stay out of reach of the people that they check, like a check that the license stays MIT. A hidden workflow lives in the vault, for admins only. It runs next to the workflows of the repository, but a pull request cannot read or change it.

Contributors and their agents see only its result, a summary, and a command to reproduce it. Its jobs get no write permission, and in a run from a fork they reach no host.

### Choose who sees each part

On Source, a public repository does not have to be all public. An admin gives each part its own audience: **Code, Clone and download, Issues, Pull requests, CI, Agents and Assets**. Each one goes from everyone to admins only. For example:

- Open issues, and code for members only.
- Code that everyone reads, but only members clone.
- CI logs and agent runs for your team only.
- A private repository with public assets, so the images and videos of your site load from cached URLs.

An audience only narrows: nobody gets more than their role allows. An agent or a CI job sees a part only when the person it works for sees it.

### Kept apart underneath

In git, anyone who can fetch from a store can ask for any object in it by its id. So private content never shares a git object store with public content.

## Source and GitHub, side by side

GitHub is a great forge for people. Here is how the usual GitHub setup compares with Source today, when agents do part of the work. On GitHub, we assume agents that run in GitHub Actions with the repository's secrets.

|                                        | Usual GitHub setup                             | TanStack Source                                                                                                                 |
| -------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Secrets during CI                      | Inside the job                                 | Never inside the job                                                                                                            |
| A stranger posts a prompt injection    | It reaches your agent                          | Held. Agents never read it                                                                                                      |
| A stranger's comment starts a workflow | It runs at once, with the repository's secrets | It waits for approval, then runs with no write permission, and no secret unless an admin lets untrusted runs use an environment |
| Who can change the agent's prompts?    | A pull request runs its own                    | Admins only                                                                                                                     |
| Wait for CI                            | Poll the API, or `gh run watch`, which polls   | A live stream with `src watch`                                                                                                  |
| Run CI on your machine                 | Only with a third-party tool such as act       | `src ci run`, with the same runner as the forge                                                                                 |
| A secret change to a public repository | A separate private copy                        | A private pull request, with CI and agents                                                                                      |
| Hide part of a public repository       | Public or private, as a whole                  | Code, clones, issues, pull requests, CI, agents and assets each get their own audience                                          |
| `.env` files and local keys            | Outside the repository, shared by hand         | In the vault, at their paths, written into each clone                                                                           |
| Where CI time goes                     | The time of each step                          | Each part of each job, its CPU time, and a comparison with its last 10 runs, for people and agents                              |
| CI fails on a pull request             | You read the log and push a fix                | An agent can fix the cause, when you turn it on                                                                                 |
| Merge conflicts                        | You resolve them                               | An agent can merge the base in, when you turn it on                                                                             |
| What changed since you last looked     | One long timeline                              | The timeline in rounds, one for each push                                                                                       |

## More to explore

Agents and security are why we built Source. But a forge is something you use all day, so we did not stop there. Here are some of the other things you will find in the beta.

### Pull requests and review

- **Stacked pull requests.** A push to one pull request merges into each one above it, with no force push. One merge lands the whole stack from the bottom, in order.
- **Ask a pull request.** A chat next to the pull request answers in plain words and takes you to the file, line, comment or commit it talks about. It can draw a diagram too.
- **Architecture and Impact tabs.** Architecture shows how the code fits together, with diagrams and a package graph. Impact lists each change to the public API, and why.
- **A timeline in rounds.** Each push is a round. Older rounds fold, and a line marks what came after your last visit.
- **Review by domain.** A big pull request shows its files grouped by domain, in reading order, not as one flat list.

### CI

- **Bring your GitHub Actions.** `src ci convert` turns each YAML workflow into TypeScript. The `action()` step runs actions from GitHub, pinned to a commit.
- **arm64 and GPU jobs.** Run a job on AWS Graviton with up to 16 vCPU, or with an NVIDIA L4 on a paid plan.
- **Package previews.** `packagePreview()` puts the npm and Python packages of a pull request in the repository's assets, with install lines on a card at the top of the pull request.
- **Debug a failed job.** Run it again with debug, then open a shell in it with `src ci shell`.

### Agents in your day

- **Agent workflows.** A TypeScript file in `.source/agent-workflows/` runs agent jobs on a schedule or on an event, like CI. Its agents push only to their own branches and open pull requests for you to review. A failed job runs again from the step that failed.
- **Send to my agent.** One click starts your agent on your computer, in a new `src ws` workspace at the right commit of a pull request, issue or failed run. Workspaces come from a pool with their dependencies installed.
- **Artifacts.** Plans, reports and small HTML pages from your agents stay on the issue or pull request, with versions and comments. They are private until you share them.
- **Live cards in your agent.** In an MCP client that shows MCP Apps, like Claude or VS Code with Copilot, pull requests, CI runs and agent runs come as live cards.
- **Skills.** A `SKILL.md` folder gets a new version on each push, and public skills list themselves in the marketplace. There is no publish step.

### Repositories and teams

- **Import everything.** Your GitHub repositories, the organizations you own, your profile and your stars come over in one run.
- **Monorepos across repositories.** Public and private repositories can work as one monorepo, with one pull request across them.
- **An Assets tab** for your site's images and videos, with cached URLs.
- **The everyday tools.** Releases, Git LFS, code and commit search with no clone, and file edits in the browser that run the same checks and CI as a push.

### Community and discovery

- **A Community tab**, on by default, for ideas, questions and a roadmap. Only people post and vote. When an idea ships, its author gets the credit on their profile.
- **Discovery without star counts.** Bookmarks are private. Rankings count visits, reading time, clones, forks and accepted outside contributions, and maintainers, agents and bots never count.
- **npm downloads** of your packages on a tab of each repository and organization, with a chart for each package.
- **Who clones your repository**, split by people, agents and CI, for up to a year.

### Anywhere

- **On your phone, and offline.** A phone layout that you can add to your home screen. Pages you visited stay available, and supported changes save on your device and go up when you reconnect.
- **Live pages.** New issues, comments, pushes, CI runs and agent runs show up without a reload.

## Bring one repository and keep GitHub

You do not have to move everything on day one. Source keeps a repository in **two-way sync with GitHub**. New issues, pull requests and comments on GitHub come to Source in seconds. What people do on Source goes to GitHub, under each person's own GitHub account. If GitHub is down, writes wait on Source and go up when GitHub answers again.

So you can import one repository, turn on one agent, and see how it feels. Your team and your contributors can stay on GitHub while you try it.

## What "private beta" means

Source is in use every day. We build Source on Source, and many TanStack repositories already live there. But we want to grow it with care, so we let people in in small groups.

Here is how it works:

1. **Sign in** at [source.tanstack.com](https://source.tanstack.com) with GitHub, Google or your TanStack account. Your first sign-in puts you on the waitlist.
2. **Tell us about you.** The waitlist page has a short, optional form: your role, your team and what you want to use Source for. The TanStack team reads it to pick whom to approve. People who tell us more get access sooner.
3. **Get approved.** The TanStack team approves people in small groups. The waitlist page shows your status.

While you wait, you can browse public repositories. After approval, onboarding helps you import your repositories from GitHub, set up your coding agent and take a tour.

## Help us shape it

Source is young, and we want to build it with the people who use it. Our goal is plain: the best forge in the industry for teams that build with agents. We can only get there with you.

Once you are in, **[open an issue on TanStack/source](https://source.tanstack.com/@TanStack/source/issues)** for:

- **A bug or a rough edge.** Tell us what you did, what you expected and what happened.
- **A feature you want.** Tell us the problem first. The best requests say what you tried to do and where the forge got in the way.
- **What your agents need.** If your agent fights the forge somewhere, we want to know where.

We read them, and they shape what we build next.

## Join the private beta

We built Source for teams that build with agents. Agents get the whole forge from the CLI, REST and MCP. CI never holds a secret. Strangers never reach your agents unchecked. And people still decide what ships.

**[Join the waitlist](https://source.tanstack.com/signup)**, bring one repository, turn on your first agent, and tell us what to build next.

Already approved? Paste this into your terminal:

```sh
curl -fsSL https://source.tanstack.com/install | sh
```

Then ask your agent to run `src agent setup`, and let it get to work.

[^access]: The setup logs `src` in as you, so your agent acts as you, with all of your access. When you want an agent to have less, you can give it a granular token. `src agent start` gives it a session of its own for one repository: it pushes only to its own branches, never merges into `main`, never approves, and stops at once when you revoke it. `src token create` lets the agent ask for a token limited to the repositories and actions that you pick, which you approve in the browser.
