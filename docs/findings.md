# Ranked cancellation findings

Use one saved verified cancellation batch and its matching suite. From a checkout with Node.js 24 and project dependencies:

```sh
node src/findings.ts <suite> <experiment> <batch>
node src/findings.ts <suite> <experiment> <batch> --markdown
```

The first command writes one JSON object; the second renders the same ranking for reading. Both are offline. Invalid input exits 1 with `Findings failed` on stderr and no report. Empty, immediate and mixed-policy batches do not qualify. A partial verified batch does: missing slots remain in the plan.

`rankedFindings([suite, experiment, batch])` reads [version 2 diagnosis](diagnose.md#version-2-output) once. The result has `version: 1`, `experiment_id`, `suite_revision`, `planned` and `findings`. Pass that result directly to `findingsMarkdown(result)` for a string. A clean verified mock smoke pass has `planned: 1` and `findings: []`.

## Reading the ranking

Each finding includes `category`, `severity`, `confidence`, an actionable `explanation`, affected slot `count`, planned `denominator` and `evidence`. Sort by severity, then confidence, then count, all descending. Exact ties follow table order.

| Category                 | Severity | Evidence required                                                                            |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------- |
| `wrong_order`            | critical | Other order observed pending and later cancelled, including when both orders show cancelled. |
| `reversion`              | high     | Target observed cancelled and later pending.                                                 |
| `failure`                | high     | Replayed failure without either change above.                                                |
| `sign_in`                | medium   | Sign-in view at any observation.                                                             |
| `blocked_after_pass`     | medium   | Tester declared blocked; replay passed.                                                      |
| `finish_without_success` | medium   | Tester declared finish; replay failed or was blocked.                                        |
| `budget_after_pass`      | medium   | A step, time or token limit stopped a run with a confirmed pass.                             |
| `infrastructure_failure` | low      | Replay classified a runner fault.                                                            |
| `unverified`             | low      | Replay could not reach a verdict.                                                            |
| `absent`                 | low      | Planned slot without an attempt.                                                             |

Confidence describes support for the listed pattern within this batch. One matching slot gives medium confidence; two or more give high. Absent and unverified categories always have low confidence. Only observations supporting a particular change count toward that change, even in interrupted runs. A missing read never establishes a transition. Categories can overlap, so do not sum counts. Neither confidence nor frequency estimates risk in the user population.

Each evidence entry shows the slot’s replay `outcome` in JSON and Markdown. The `sign_in` count includes every slot that showed sign-in, even if replay returned `infrastructure_failure` or `unverified`. Only `outcome: "blocked"` identifies a replay blocker.

`budget_after_pass` cites the final observation. Check the diagnosis for the exact limit and action history. A confirmed result can coexist with a tester that never declares completion. The limit alone does not prove wasted actions or a product defect.

For example, `{"position":3,"outcome":"blocked","observations":["action 1"]}` cites the first sign-in for a blocked `finish_without_success`. If the other order changes from pending at `initial` to cancelled at `action 2`, `wrong_order` reports that transition separately. For a failed finish, the mismatch cites a wrong-order change, a reversion or, if neither occurred, the last observation.

Positions and action indexes start at one. `initial` precedes actions. Tester reloads keep their action number; `coordinator confirmation` identifies a separate check. A transition cites its first occurrence with the most recent supporting prior state; retries cannot erase it. Each category cites a slot once. An absent slot has an empty observation list.

Keep these results with the custodian. They reveal outcomes even though they omit attempt identifiers, raw paths, configuration, timing and free text. Stops are tester declarations; a discrepancy calls for investigation and does not establish sentiment, cause or a product defect. See [ADR 0033](adr/0033-ranked-findings.md).
