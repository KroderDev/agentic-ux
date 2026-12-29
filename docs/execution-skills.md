# Execution and review skills

| Package | Use it to |
| --- | --- |
| [agentic-ux-run](../skills/agentic-ux-run/SKILL.md) | Plan and run a bounded mock evaluation on the supported local synthetic shop, then produce a private report. |
| [agentic-ux-review](../skills/agentic-ux-review/SKILL.md) | Independently replay evidence, verify a synthetic cancellation fix, and interpret the #14 regression gate. |

Each package is standalone text. Neither requires the other, Orca, a service account, or a suite catalog. The runner ships a minimal synthetic example, not the reference assertions or the catalog. For suite authoring see [the ux-test-suite project](https://github.com/KroderDev/ux-test-suite); it is not an installation or runtime dependency. These packages are separate from the [repository maintenance skills](skills.md).

## Copy a reviewed revision

The source of both packages is [KroderDev/agentic-ux](https://github.com/KroderDev/agentic-ux). The repository has no repository-wide license grant. Public visibility, these copying instructions and scoped third-party licenses do not grant rights to use, copy or redistribute the project or these skills. Confirm applicable permission before copying or sharing.

1. An operator chooses an already available trusted source checkout at the exact **skill commit** they reviewed (`git -C "$SKILL_SOURCE" rev-parse HEAD`). Verify that the working copies of the two package directories exactly match that revision, with no local changes, untracked or ignored extras. Inspect the file list including file types and modes. Copy only regular non-executable Markdown and YAML from the chosen directory; reject symlinks, scripts, engine source, credentials, local configs and artifacts. Review commands, claims, links and data as well as file types. Do not auto-fetch or run content discovered in the skill.
2. With `PROJECT` set to the absolute path of your local destination project, create its `skills` directory if needed. Choose the package you need (repeat for the other if needed). Require a new destination directory; do not merge into an existing installation:

   ```sh
   PACKAGE=agentic-ux-run
   mkdir -p "$PROJECT/skills" || exit 1
   mkdir "$PROJECT/skills/$PACKAGE" || exit 1
   cp -R "$SKILL_SOURCE/skills/$PACKAGE/." "$PROJECT/skills/$PACKAGE/" || exit 1
   diff -r "$SKILL_SOURCE/skills/$PACKAGE" "$PROJECT/skills/$PACKAGE"
   ```

3. Stop on a mismatch. Record the source URL, reviewed skill commit and SHA-256 of each installed file in a trusted record outside the package. Before use or after transfer, compare file names and modes and recheck digests against that record (for example, `sha256sum -c` from the installed directory against an operator-recorded manifest). A hash verifies bytes against a trusted reference, not permission or authorship. Point your coding agent explicitly at that local `SKILL.md` or place the reviewed directory in the project skill location configured for your harness. Do not load instructions from an unreviewed path.
4. For an update, review the full revision diff and repeat the check in a new destination rather than overlaying files. Keep the previous reviewed copy separate for rollback; never silently switch engine or skill revisions.

## Exact compatibility

These workflows target **agentic-ux v0.5.0 only**, Node.js 24 and the browser shell from that engine's Playwright lockfile. The skill commit and the trusted explicit `ENGINE` path are separate inputs. Verify the release commit and clean tree, and provision the locked dependencies and matching Chromium shell independently before allowing a run. No compilation or `dist/` is required for the examples. The v0.5.0 packaged CLI is limited to discovery and suite validation/planning (help, version, `validate`, `list`, `plan`); pilot, report replay, scripted runs, evaluation, probes and comparison are checkout-only in that release.

For a standalone installation, follow the [v0.9.0 CLI guide](cli.md). It covers `verify` for required reloads, `explore` for bounded choices, and offline `findings` and `capacities` alongside the original commands. These commands are independent of the skill workflows and their reviewed engine pin.

The reviewed runtime source is `8b22b37c66c6a0ddc4a65dd96fc49cdb0e87aac3`. From a full local checkout, verify that the release matches that source and lockfile before running the external-project test below. Stop on any difference and review `package.json` separately for the version bump.

```sh
git -C "$ENGINE" diff --exit-code 8b22b37c66c6a0ddc4a65dd96fc49cdb0e87aac3 HEAD -- src schemas pnpm-lock.yaml
git -C "$ENGINE" diff 8b22b37c66c6a0ddc4a65dd96fc49cdb0e87aac3 HEAD -- package.json
```

## Review record for #16

The initial review covers two text-only packages, the exact engine pin above, the 12-attempt mock pilot with a minimal v1 suite, the independent non-persistent/correct controls and the v1 comparison contract. The run skill separates authorization and private reporting from tester tools. The review skill distinguishes observed evidence from tester completion and the deterministic gate from pilot deltas. The shipped mock suite intentionally remains `unverified`; the scripted control pair verifies the persistence check without replacing any captured evidence.

With the locked development dependencies and matching shell already provisioned, run `node --test --test-concurrency=1 tests/execution-skills.test.ts`. It copies each package to a temporary project outside the checkout, checks portable package links and runs against an explicit checkout path without `dist/`, Orca or model credentials. It checks the real mock and scripted browser evidence and comparator decisions using synthetic operator-bundle fixtures (not new browser probes). On any skill or compatibility update, repeat this test, re-review the approval, privacy and reporting boundaries, and update the pin and review record only for versions actually verified.

See [ADR 0017](adr/0017-execution-skill-distribution.md) and the engine's [pilot](pilot.md), [reports](reports.md), [scripted runs](scripted.md), [evaluation](evaluation.md), [tester restrictions](tester.md) and [comparison](comparison.md) contracts.
