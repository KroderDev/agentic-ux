import { writeFileSync } from "node:fs";
import { join } from "node:path";

export function example(
  target = "a",
  outcome = "pass",
  suite_revision = "c".repeat(64),
) {
  const slots = Array.from({ length: 12 }, (_, i) => {
    const run_id = `${suite_revision}-${i + 1}`;
    return {
      suite_revision,
      run_id,
      scenario_id: "cancel-order",
      persona_id: [
        "novice-shopper",
        "experienced-shopper",
        "exploratory-shopper",
      ][Math.floor(i / 4)],
      model: i % 4 < 2 ? "baseline" : "comparison",
      repetition: (i % 2) + 1,
      attempt_id: `${target.repeat(8)}-0000-4000-8000-${String(i).padStart(12, "0")}`,
      duration_ms: 100,
      step_count: 1,
      outcome,
      stop: outcome === "infrastructure_failure" ? "provider-error" : "finish",
      evidence_refs: [`${run_id}-initial`, `${run_id}-step-1`],
    };
  });
  function metrics(denominator: number) {
    const count = (match = false) => ({
      numerator: match ? denominator : 0,
      denominator,
    });
    return {
      success: count(outcome === "pass"),
      friction: count(),
      blockers: count(outcome === "blocked"),
      infrastructure_failures: count(outcome === "infrastructure_failure"),
      missing_observations: count(),
    };
  }
  const groups = slots
    .filter((s) => s.repetition === 1)
    .map(({ scenario_id, persona_id, model }) => ({
      scenario_id,
      persona_id,
      model,
      metrics: metrics(2),
    }));
  const report = {
    version: 1,
    experiment_id: "order-cancellation",
    suite_revision,
    slots,
    groups,
    overall: metrics(12),
  };
  const matrix = [390, 390, 1280, 1280].map((width) => ({
    width,
    height: 720,
  }));
  function capture() {
    const measurements = matrix.map((viewport, i) => {
      const geometry = {
        viewport,
        target: { x: 0, y: 0, width: viewport.width, height: 100 },
        overflow: 0,
      };
      return {
        condition: i % 2 ? "delayed-content" : "clean",
        before: geometry,
        after: { ...geometry },
        shifts: { status: "supported", score: 0, count: 0, entries: [] },
        findings: [] as string[],
      };
    });
    const cases = matrix.map((viewport, i) => ({
      variant: i % 2 ? "defect" : "clean",
      viewport,
      names: ["target", "quantity"].map((control) => ({
        control,
        rule_id: "control-name",
        outcome: "pass",
        observation: "name-present",
      })),
      keyboard: {
        rule_id: "keyboard-target",
        control: "target",
        outcome: "pass",
        observation: "activated",
        focus_order: [{ key: "Tab", focus: "target" }],
      },
    }));
    return {
      layout: { version: 1, fixtureRevision: "d".repeat(64), measurements },
      keyboard: { version: 1, fixture_revision: "keyboard-fixtures-v1", cases },
    };
  }
  return {
    targetRevision: target.repeat(64),
    conditions: "e".repeat(64),
    report,
    captures: [capture(), capture()],
  };
}

if (import.meta.main) {
  for (const [file, data] of [
    ["baseline", example()],
    ["candidate", example("b", "failure")],
  ] as const)
    writeFileSync(join(process.argv[2], `${file}.json`), JSON.stringify(data), {
      flag: "wx",
      mode: 0o600,
    });
}
