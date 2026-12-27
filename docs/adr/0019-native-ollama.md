# ADR 0019: Identify native Ollama decisions in the local pilot

Status: Proposed

## Context and options

[Issue #41](https://github.com/KroderDev/agentic-ux/issues/41) adds a second local service to [ADR 0009](0009-local-pilot.md). Using an OpenAI compatibility endpoint would hide differences in completion and usage fields. A second runner would duplicate session isolation and budget enforcement.

## Decision

Select native Ollama explicitly in the existing coordinator. The adapter shares loopback validation, projections, schema and bounds with llama.cpp. Each decision gets a fresh non-streaming chat request. Only a completed assistant reply with bounded native counts can supply a decision. The tester checks the action and the evaluator retains the withheld checks. Operators verify the local alias, weights, template, isolation and disabled cloud access; a loopback address alone cannot establish those properties.

The attempt configuration prefix identifies the service. [Replay](0012-offline-reports.md) checks one provider per batch and includes only its allowlisted label in nonempty v1 summaries. [Comparison](0015-offline-comparison.md) rejects mismatches, including a known provider against an unknown one. Two historical unlabeled reports remain comparable under their original conditions check. The label does not authenticate the service or establish matching weights.

## Consequences and verification

Existing attempts need no migration. Replay both batches to upgrade a historical comparison. Older strict validators may reject the optional label; upgrade readers before producing new summaries. To roll back, disable Ollama selection and retain the updated offline reader. Run the [pilot checks](../pilot.md) for synthetic browser sessions, native HTTP failures and comparison compatibility without inference hardware.
