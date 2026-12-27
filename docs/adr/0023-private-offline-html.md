# ADR 0023: Render validated replay reports as private offline HTML

Status: Proposed

## Context and options

[Offline replay](0012-offline-reports.md) separates planned slots, observed outcomes and tester stops. Its Markdown is readable but does not provide keyboard filtering or paired drill-down. A browser app that loads JSON at runtime would need a server or additional browser permissions and would expose the whole report to the page. Static HTML alone could show all findings but would make reviewing selected groups or findings slower.

## Decision

The offline renderer consumes only the normalized v1 result of `validateReport()`. It projects values into escaped markup and omits attempt identifiers and raw evidence. The output is a single deterministically generated file, created exclusively and owner-only. Native disclosures keep details usable without JavaScript. A hash-allowlisted inline script only filters pre-rendered slots and announces results. A restrictive content security policy disallows external resources and connections.

Pair reports by ordered planned slot identities after checking the experiment, suite revision and known provider. Smoke runs are single-report views. Pairing describes findings without changing denominators or establishing significance; [the repeatable probe gate](0015-offline-comparison.md) remains a separate decision. Configuration slots represent settings for one model artifact within a replay; mock evidence covers plumbing.

## Consequences and verification

The report is portable and does not require network access, a browser service or an evidence bundle. The operator still owns evidence provenance, disclosure decisions and private paths; file permissions do not authenticate evidence. No existing replay data or v1 contract changes. To roll back, omit the HTML renderer and retain the JSON or Markdown. Verify input rejection, exclusivity, offline keyboard operation and no-JavaScript review using the [HTML verification steps](../html.md#verify).
