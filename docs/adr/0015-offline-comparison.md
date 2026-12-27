# ADR 0015: Gate on repeated new probe failures

Status: Proposed

## Context and options

[Issue #14](https://github.com/KroderDev/agentic-ux/issues/14) needs a repeatable comparison. Gating on aggregate pilot success confuses small stochastic samples, blocked sessions and missing attempts with regressions. A single probe run costs less but cannot reveal unstable outcomes. Changing the producers to include deployment and environment metadata would require migrating saved evidence.

## Decision

The coordinator binds the [v1 pilot report](0012-offline-reports.md) and two independent pairs of [layout](0013-layout-lab.md) and [keyboard](0014-independent-accessibility-observer.md) captures to a target build digest and a separate conditions digest. The checkout command validates both bundles offline. Compare identical plans, contexts and fixture matrices across builds. Require two passes followed by two violations per deterministic check. Report uncertainty separately; show pilot success changes only for complete, unblocked comparisons. No tester receives comparison inputs. CI retains only the bounded summary.

## Consequences and verification

Collection doubles probe work. Matching metadata does not authenticate evidence or establish independence. The gate covers synthetic controls only. Follow the [comparison guide](../comparison.md) and run `node --test tests/comparison.test.ts` to verify the exit codes, advisory separation and input rejection. Existing v1 contracts and packaged consumers need no migration. Remove the checkout command and its CI usage to roll back.
