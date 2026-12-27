# ADR 0010: Evaluate held-out checks from captured evidence

Status: Accepted

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) keeps withheld assertions outside the tester. The reference shop runner and tester report actions and observations, but neither completing the script nor asking to finish is a UX verdict. The cancel-order assertions distinguish cancellation of UX-1042 from unintended changes to UX-1043 and require evidence for both.

## Options

- Grade a runner's outcome or provider's completion claim. This is simple but cannot distinguish the observed correct and wrong-order cases.
- Interpret arbitrary assertion prose at runtime. This extends to more scenarios but makes the meaning and repeatability of verdicts dependent on an interpreter.
- Review the cancel-order checks once, pin the source digest, and evaluate the resulting categorical checks over both existing evidence formats. This is reproducible and independent of the tester, but every changed or additional assertion set needs review.

## Decision

Use the reviewed, digest-pinned interpretation. The coordinator supplies trusted run metadata and binds evidence to the execution; the evaluator checks the capture sequence, derives findings from the final usable order state, and validates the v1 result. Only the result, finite stop code, and sanitized referenced evidence are emitted. A visible sign-in blocker, an incomplete capture, and an infrastructure fault have different meanings. Budget stops are retained independently of the UX outcome.

The existing runner and tester formats are unchanged. The evaluator adds a coordinator-only suite digest accessor and separate post-run entry points. See [evaluation](../evaluation.md) for invocation, provenance requirements, outcome semantics, and observer limitations.

## Consequences

Verification uses local shop variants and perturbed ordered evidence, without a model or external suite dependency. Unsupported or changed assertion sets remain unverified until a reviewer adds a supported interpretation. Current evidence has no authenticated transport, so the coordinator must protect and associate retained records. Removing the evaluator restores the previous unevaluated runs without a contract migration.
