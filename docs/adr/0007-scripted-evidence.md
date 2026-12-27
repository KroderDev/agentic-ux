# ADR 0007: Allowlist visible observations for scripted cancellation

Status: Proposed

## Context

[ADR 0001](0001-run-boundaries-and-evidence.md) requires traceable evidence without exposing withheld checks. The [browser](0005-isolated-browser.md) returns untrusted text, and the [shop](0006-reference-shop-fixture-ownership.md) can show ambiguous or unavailable orders. The v1 result references evidence but has no fields for timestamps or visible state.

## Options considered

Raw screenshots or text with pattern-based masking retain more context but risk leaking unexpected data. Recording actions alone loses persistence and wrong-order observations. A small fixed vocabulary sacrifices generality to preserve the two visible statuses safely.

## Decision

The coordinator selects the fixture and owns credentials, budgets and storage. The fixed script receives browser controls and step accounting only. It matches known rendered rows and button names, never follows page instructions, and emits only fixed actions, status categories and blocker codes. Ignore unrelated text and stop on missing or conflicting order data. Discard page strings, URLs, identifiers supplied by users, credentials, error details and arbitrary output. Capture no HTML or images.

The coordinator generates a fresh execution ID even for retries. Fixed synthetic metadata identifies this standalone script rather than an offline experiment slot. Store a validated v1 result, stop code and timestamped evidence together in one private file. Resolve generated references only in that execution's map. Retain available steps on interruption. No assertions, model interaction or verdicts are part of this command.

## Consequences

Changes to rendered wording may produce evidence gaps. The operator controls retention. Verify with the [checkout guide](../scripted.md) and concurrent Chromium tests including injected canaries and delayed actions. The local envelope is not a published contract. No schema, packaged command or suite migration is needed; reverting the runner leaves existing v1 results readable.
