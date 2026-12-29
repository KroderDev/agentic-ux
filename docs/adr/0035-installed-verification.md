# 0035 Installed verification

Status: Accepted

## Context and options

Consumers need the reviewed operations from ADRs 0031–0034 without a checkout. Adding reload checks to `run` would silently change its evidence policy and break v1 replay. Separate commands require explicit selection but keep existing automation reproducible.

## Decision

In 0.9.0 the [installed CLI](../cli.md) owns argument checks, private output creation, sanitized errors and exit status. `verify` shares `run` preflight but delegates to the verified pilot. The coordinator owns reload confirmation. The CLI checks v2 diagnosis for operational failures, including coordinator read faults, without emitting a v1 report or exposing outcomes to the tester.

`diagnose` reads either policy. `findings` and `capacities` delegate to the existing offline readers and print private results. `explore` passes one authorized origin and a checked config file to the bounded browser adapter and prints its sanitized result. Unverified exploration exits 3 so automation can distinguish it from a failure.

## Consequences

Keep batches separate by policy. Existing commands need no migration. To roll back, resume `run` with fresh directories and retain a compatible reader for verified evidence. Check command statuses with `tests/cli.test.ts` and run `pnpm smoke` to verify the 29-file archive and exercise the installed binary outside the checkout.
