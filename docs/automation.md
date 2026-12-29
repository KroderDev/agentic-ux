# Repository automation

## Repository settings

Under **Settings → Actions → General**, keep the default workflow permissions read-only and enable **Allow GitHub Actions to create and approve pull requests**. The combined setting permits Release Please to open a PR; approval is a human review step. Under **Settings → General → Pull Requests**, enable squash merging and use the PR title as the default commit title. Use Conventional Commit titles so the squash commit preserves the release signal.

Keep `documentation`, `ci`, `dependencies`, `skills`, `cli` and `tests` available as repository labels. The `pull_request_target` labeler reads changed paths and the base repository's `.github/labeler.yml` through GitHub's API. It never checks out the PR or runs PR code. Its only write permission is for pull requests.

In the repository Actions policies, allow `pull_request_target` only for `.github/workflows/labeler.yml`. This lets the labeler apply labels to contributions from forks. Keep the workflow metadata-only and review any change to that path before merging.

## Checks and coverage

CI runs on PRs, pushes to `main` and manual dispatch. A newer run cancels an older run for the same event and ref. The read-only check job has ten minutes to verify skill checksums, install the frozen lockfile and run the [local checks](../README.md#verify-changes). Node runs one test file at a time.

On pushes to `main` the check job saves `coverage/lcov.info` for one day. Only after that job passes does a separate five-minute job download the report from the same run and upload it to Codecov using OIDC (`id-token: write`). The job with token access does not install project dependencies or run tests. Enable the repository in Codecov and confirm that the commit appears there after the first push. Codecov upload errors are informational; local coverage thresholds block CI independently.

## Verify the first release

1. After merging a release-worthy change such as `feat: bootstrap the CLI`, inspect **Actions → Release Please** on `main`. The Node manifest starts at `0.0.0`; `initial-version` sets the first release to `0.1.0`.
2. Confirm the PR author is `github-actions[bot]`, the base is `main`, and the changelog, `package.json` and `.release-please-manifest.json` describe the expected release. Check that the PR contains only release changes.
3. The built-in `github.token` limits recursive workflow triggers. Bot events can skip downstream workflows or leave PR checks awaiting approval. If checks are missing, use **Actions → CI → Run workflow**, select the release PR's head branch and verify that the run SHA matches the current PR head. Confirm the check job passes. Repeat after updates. If a required check is still missing, resolve it before merging.
4. After human review and squash merge, check the next Release Please run for the expected GitHub tag and release. There is no npm publishing step. The workflow uses no PAT, does not approve PRs and serializes writes without cancelling an active release. Its write permissions cover contents for branches and releases, pull requests for the release PR and issues for labels.

## Attach the CLI archive

From v0.7.0, a maintainer attaches the package to the GitHub release after Release Please finishes and CI passes. Confirm the tag resolves to the reviewed release commit. Start in a **clean checkout of that exact tag**, with Node 24 and the repository's pinned pnpm. Use a new output directory outside the checkout:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
assets=$(mktemp -d)
pnpm pack --pack-destination "$assets"
version=$(node -p 'require("./package.json").version')
archive="agentic-ux-$version.tgz"
tar -tzf "$assets/$archive"
(cd "$assets" && sha256sum "$archive" > SHA256SUMS && sha256sum --check --strict SHA256SUMS)
```

Stop on any error. Review the inventory against the package allowlist and the smoke test. Rebuild from the same source in another fresh directory and require identical archive bytes. Exercise the first archive in an empty consumer project following the [CLI guide](cli.md). Check the installed version, the browser smoke plan, offline replay and `diagnose` on the recorded batch.

Exercise `app` and `visual` with the [book finder controls](https://github.com/KroderDev/ux-test-suite/blob/8c75205d8bccdb3e408902251c567050f9acecd3/docs/book-finder.md). Use separate, explicitly authorized loopback servers for each revision. Verify identical views for two working instances, a change only at 390 pixels for the restyled instance and unavailable views for the broken journey. Keep the checks local and retain no screenshots.

For v0.9.0, check all 29 package entries. Run `verify` on the mock plans and inspect `diagnose` and `findings` offline. Check that immediate replay rejects the verified batches. Use `capacities` on two [matched batches](capacities.md) and verify that a duplicate batch is rejected. Run `explore` with the [save controls](https://github.com/KroderDev/ux-test-suite/blob/eaa319f3045102fd644ee16c78b31ec2ea2ee2fd/docs/save-flow.md): both paths must pass after reload, a transient save and a wrong-item save must fail, and a pre-existing success must stay unverified.

Upload only the verified archive and the single-line GNU checksum file, without overwriting any existing assets:

```sh
gh release upload "v$version" "$assets/$archive" "$assets/SHA256SUMS"
```

Download both assets to a fresh directory, compare the checksum file with the original and rerun verification. The checksum covers the package, not the npm dependency tree or Chromium download. Consumers should retain their project lockfiles. This distribution uses GitHub release assets only.

## Dependency updates

Keep `@types/node` on the Node.js major in `engines.node` so the compiler checks against the runtime used in CI. Dependabot tracks minor and patch updates for these declarations. Update the major alongside a runtime upgrade.

Dependabot groups weekly npm and GitHub Actions updates separately. Review each new full commit SHA against its upstream release before merging. Keep this pin list current and run `actionlint` on workflow changes.

| Action | Release | Commit |
| --- | --- | --- |
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-node | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| pnpm/action-setup | v6.1.1 | `73e46992e05b19abd31f2f3c20e0e7370d762115` |
| actions/upload-artifact | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| actions/download-artifact | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |
| codecov/codecov-action | v7.2.0 | `84b928902c8a96b3233d9019a0c1384c2a593d32` |
| actions/labeler | v7.0.0 | `bf12e9b00b37c5c0ca2b87b79b2daf7891dbda13` |
| googleapis/release-please-action | v5.0.4 | `27f1e904f8f8f51ba798e71484ab92895a74d0dc` |
