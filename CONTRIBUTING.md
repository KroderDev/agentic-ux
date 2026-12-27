# Contributing

Read [AGENTS.md](AGENTS.md) and keep the PR focused on one issue. Keep source, tests, and config comment-free. Use red-green-refactor for behavior changes and prefer the smallest design that meets the requirement. Link a numbered [ADR](docs/adr/) for consequential decisions.

## Verify locally

Use Node.js 24 and the pnpm version pinned by the project. From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
pnpm check
pnpm test:coverage
pnpm smoke
```

For docs-only changes, run `git diff --check` and review links, paths, and commands against the worktree. CI checks still apply.

For project skills, read [docs/skills.md](docs/skills.md) and verify them with `sha256sum -c .agents/skills.sha256` before use. The reviewed `tdd`, `kiss`, and `adr` skills live under `.agents/skills/`.

## Open and merge a PR

Use a Conventional Commit title: `type(scope): summary` or `type: summary` (for example, `docs: define run boundaries`). Link the issue and any ADR, list the commands run and their results, and give reproducible steps and expected results for manual checks. Explain any skipped or unavailable check. Call out security and compatibility impact; include migration guidance for breaking changes and keep sensitive data out of evidence.

Squash merge after approval and required checks pass. Use the PR title as the squash commit subject.
