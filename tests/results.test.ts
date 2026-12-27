import assert from "node:assert/strict";
import test from "node:test";
import { validateResult } from "../src/contracts.ts";

function run(run_id: string) {
  return {
    version: 1,
    run_id,
    scenario_id: "cancel-order",
    suite_revision: "abc123",
    persona_id: "novice-shopper",
    model: "baseline",
    repetition: 1,
    duration_ms: 50,
    outcome: "pass",
    observations: [
      { run_id, id: "first", action: "Open history", evidence_ref: "history" },
    ],
    findings: [
      { check_id: "canceled", verdict: "pass", observation_id: "first" },
    ],
  };
}

test("UX verdicts require local observations and cannot coexist with a gap", () => {
  const result = run("a");
  const gap = {
    ...result,
    outcome: "unverified",
    observations: [],
    findings: [],
    evidence_gap: "Capture missing",
  };
  validateResult(gap);
  for (const outcome of ["blocked", "infrastructure_failure"])
    validateResult({ ...gap, outcome });
  for (const outcome of ["pass", "failure"]) {
    const finding = { ...result.findings[0], verdict: outcome };
    const valid = { ...result, outcome, findings: [finding] };
    validateResult(valid);
    for (const invalid of [
      { version: 2 },
      { observations: [] },
      { observations: undefined },
      { findings: [] },
      { findings: [finding, finding] },
      { observations: [...result.observations, ...result.observations] },
      { evidence_gap: "Missing" },
      { findings: [{ ...finding, observation_id: "missing" }] },
    ])
      assert.throws(() => validateResult({ ...valid, ...invalid }));
  }
  assert.throws(() => validateResult({ ...gap, findings: result.findings }));
  assert.throws(() => validateResult({ ...gap, evidence_gap: " " }));
  assert.throws(() => validateResult({ ...result, outcome: "failure" }));
});

test("concurrent results may reuse local IDs but not another run's observations", async () => {
  const [a, b] = await Promise.all(
    ["a", "b"].map(async (id) => validateResult(run(id))),
  );
  assert.equal(a.observations[0].run_id, "a");
  assert.equal(b.observations[0].run_id, "b");
  assert.throws(() => validateResult({ ...a, observations: b.observations }));
});
