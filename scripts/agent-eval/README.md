# Agent evals

These evals check whether coding agents follow this repo's instructions. Each case is a synthetic version of a mistake that agents have made here, taken mostly from code review comments.

The runner starts Claude Code in a disposable copy of the repo, so it tests the real `CLAUDE.md`, `.agents` guides and skills. It uses your Claude Code login and counts towards your usage.

```bash
# Every case once, with the instructions in your working tree
pnpm tsx scripts/agent-eval/run.ts

# One case, three times
pnpm tsx scripts/agent-eval/run.ts --case release-prose --runs 3

# The instructions on main, for comparison
pnpm tsx scripts/agent-eval/run.ts --config origin/main --runs 3 --out .cache/agent-eval/main.json
```

| Option               | Default                         | Meaning                                                                |
| -------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| `--case`             | all                             | Case id. Repeat it to run several.                                     |
| `--config`           | working tree                    | Git ref to take `CLAUDE.md`, `AGENTS.md`, `.agents` and `.claude` from |
| `--model`, `--judge` | `claude-opus-5-6`               | Model that does the task, and model that grades it                     |
| `--runs`             | 1                               | Attempts per case                                                      |
| `--parallel`         | 4                               | Attempts at the same time                                              |
| `--out`              | `.cache/agent-eval/latest.json` | Full results, with each diff, answer and grading reason                |

## Improving the instructions

1. Add a case to `cases.ts`. Write a synthetic prompt, and don't hint at the mistake in it.
2. Run it against `origin/main` and confirm that it fails.
3. Read the diffs and reasons in the results file. Check the grader before you blame the agent.
4. Edit the instructions in your working tree and run it again.

Code comes from the latest commit, and only the instruction files come from your working tree.

## Limits

- Results vary between runs. Use at least three, and don't read much into a change of one check.
- Some checks are graded by a second Claude, which can be wrong.
- Dependencies aren't installed, apart from the router's source. `pnpm` is a stub that always passes, or always fails in `rejected-commit`.
- Personal settings, skills and MCP servers are left out. Only Claude Code is tested.
