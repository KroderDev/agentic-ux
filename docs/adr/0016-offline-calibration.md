# ADR 0016: Calibrate from pinned benchmark scores

Status: Proposed

## Context and options

[Issue #15](https://github.com/KroderDev/agentic-ux/issues/15) needs comparable measurements across independent control captures. Reimplementing evidence matching risks divergence from the suite. Importing an operator-selected scorer runs external code in the coordinator. Summary ratios alone cannot reveal which slots changed or lacked evidence.

## Decision

The suite owns matching. The operator separately runs its reviewed v1 scorer on private recordings from the [scripted matrix](0011-scripted-reference-matrix.md), [layout lab](0013-layout-lab.md) and [keyboard observer](0014-independent-accessibility-observer.md). The coordinator reads bounded score data, checks claims against a fixed slot and polarity allowlist, and pools counts. Repeatability compares only slots observed across every independent batch. Optional paired labels and known costs supply separate measures; neither can override the scorer. Only versioned aggregate counts and fixed metadata leave the evaluator. Model findings stay advisory.

## Consequences

The operator must verify pins, independence and accounting scope. Score validation cannot authenticate recordings. Review the allowlist and version the format before changing benchmark semantics. The checkout command requires no migration of scenarios, results or packaged commands; removing it leaves the suite replay usable. Verify with the [offline reproduction and tests](../calibration.md).
