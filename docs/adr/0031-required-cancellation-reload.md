# 0031. Require reload evidence in verified cancellation pilots

Status: Accepted

## Context and options

Immediate UI success can disappear on reload. Changing tester instructions would alter the experiment. Always reloading would repeat work and could obscure an observed reversion. Retrofitting the rule onto old attempts would change the meaning of past comparisons.

## Decision

Offer a separate verified run for all four reviewed cancellation plans. Each attempt stores `policy: "required-reload"` and a required `confirmation` field alongside the original tester report. The coordinator owns the check within the attempt's existing isolated browser callback. It gives the tester no new actions or information.

- After an observed target-only cancellation, reference a final observed tester reload as `{"source":"tester","step":2}` (one-based example). Never retry a contrary observation.
- Otherwise, after `finish` or `blocked`, with a spare action and time before the existing cleanup reserve, reload and read once without inference. Record `{"source":"coordinator","state":{"target":"cancelled","other":"pending"}}` for a successful read of that state. Use the same categorical observations as the tester and `state:null` for a coordinator fault. The deadline bounds both calls together. This costs elapsed time but adds no tester steps or tokens.
- Store `confirmation:null` when no check occurred. Do not initiate checks after faults or limit stops.

Replay validates the shared plan, provider, identity and tester evidence, derives the permitted source from the trace and checks the reference or observation. Only a reviewed immediate success with a matching reload can pass. Observed wrong-order cancellations and reversions disqualify a pass even if later corrected. Missing confirmation is unverified for an otherwise successful attempt. A sign-in view blocks, and a coordinator read fault is an infrastructure failure. Offline checks establish consistency, not authenticity of local files.

## Consequences and verification

Verified replay returns version 2 with the policy and per-slot confirmation, preserving tester references, slot identities and planned denominators. Keep the raw attempts private. Use [version 2 diagnosis](../diagnose.md#version-2-output) for the limited custodian projection. Do not pool policies: legacy readers reject verified batches, strict replay rejects legacy or empty batches, and both reject mixed batches. Keep historical data unchanged. To roll back, run a new immediate batch.

Run `node --test --test-concurrency=1 tests/diagnose.test.ts` for overlapping Chromium sessions, non-persistent and wrong-order fixtures, faults, budget limits, tampering and legacy compatibility.
