import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { example } from "./comparison-example.ts";

test("only unexpected shift scores above the lab threshold count", () => {
  const candidate = example("b");
  for (const { layout } of candidate.captures) {
    const item = layout.measurements[1];
    Object.assign(item.shifts, {
      count: 2,
      score: 0.02,
      entries: [
        { value: 0.1, hadRecentInput: true },
        { value: 0.02, hadRecentInput: false },
      ],
    });
    item.findings.push("unexpected-shift");
  }
  assert.deepEqual(run(example(), candidate, 1).regressions, [
    "390/delayed-content/unexpected-shift",
  ]);
});

function run(
  baseline: unknown,
  candidate: unknown,
  code: number,
  link = false,
) {
  const dir = mkdtempSync(join(tmpdir(), "comparison-"));
  try {
    const paths = [baseline, candidate].map((data, i) => {
      const path = join(dir, `private-${i}`);
      if (link && i) symlinkSync(join(dir, "private-0"), path);
      else if (data !== undefined) writeFileSync(path, JSON.stringify(data));
      return path;
    });
    const result = spawnSync(process.execPath, ["src/compare.ts", ...paths], {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.stderr, "");
    assert.equal(result.status, code, result.stdout);
    assert.ok(result.stdout.length < 4096);
    assert.doesNotMatch(result.stdout, /private|aaaaaaaa/);
    return JSON.parse(result.stdout);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("the one-attempt smoke plan cannot be compared with itself", () => {
  const input = example();
  input.report.experiment_id = "order-cancellation-smoke";
  input.report.slots.length = 1;
  input.report.groups.length = 1;
  for (const metrics of [
    input.report.overall,
    input.report.groups[0].metrics,
  ]) {
    for (const metric of Object.values(metrics)) metric.denominator = 1;
    metrics.success.numerator = 1;
  }
  Object.assign(input.report, { provider: "mock" });
  run(input, input, 2);
});

test("different experiments cannot compare even with matching claimed revisions", () => {
  const baseline = example();
  baseline.report.experiment_id = "order-cancellation-model-comparison";
  baseline.report.slots.length = 4;
  baseline.report.groups.length = 2;
  for (const metric of Object.values(baseline.report.overall))
    metric.denominator = 4;
  baseline.report.overall.success.numerator = 4;
  const candidate = example("b");
  Object.assign(baseline.report, { provider: "mock" });
  Object.assign(candidate.report, { provider: "mock" });
  run(baseline, baseline, 0);
  run(baseline, candidate, 2);
});

test("provider comparisons require matching labels or two historical reports", () => {
  const baseline = example();
  const candidate = example("b");
  assert.equal(run(baseline, candidate, 0).provider, undefined);
  Object.assign(candidate.report, { provider: "ollama" });
  run(baseline, candidate, 2);
  for (const provider of ["llama", "mock"]) {
    Object.assign(baseline.report, { provider });
    run(baseline, candidate, 2);
  }
  Object.assign(baseline.report, { provider: "ollama" });
  assert.equal(run(baseline, candidate, 0).provider, "ollama");
  Object.assign(candidate.report, { provider: "ollama-v2" });
  run(baseline, candidate, 2);
  Object.assign(baseline.report, { provider: "ollama-v2" });
  assert.equal(run(baseline, candidate, 0).provider, "ollama-v2");
});

test("different targets and worse AI results leave deterministic checks clean", () => {
  const candidate = example("b", "failure");
  candidate.report.slots[0].duration_ms = 99999;
  const result = run(example(), candidate, 0);
  assert.equal(result.status, "clean");
  assert.equal(result.advisory.successDelta, -12);
  assert.equal(result.advisory.groups[0].successDelta, -2);
});

test("blocked and unavailable pilot samples suppress deltas without gating", () => {
  for (const outcome of ["blocked", "unverified", "infrastructure_failure"]) {
    const result = run(example("a", outcome), example("b"), 0);
    assert.equal(
      result.advisory.status,
      outcome === "blocked" ? "blocked" : "unavailable",
    );
    assert.equal(result.advisory.successDelta, undefined);
  }
});

test("only repeated new violations in the same case gate", () => {
  const candidate = example("b");
  for (const { layout, keyboard } of candidate.captures) {
    layout.measurements[0].after.overflow = 2;
    layout.measurements[0].findings.push("horizontal-overflow");
    Object.assign(keyboard.cases[2].names[1], {
      outcome: "violation",
      observation: "name-empty",
    });
    Object.assign(keyboard.cases[3].keyboard, {
      outcome: "violation",
      observation: "focus-barrier",
      focus_order: Array.from({ length: 8 }, (_, i) => ({
        key: i < 4 ? "Tab" : "Shift+Tab",
        focus: "entry",
      })),
    });
  }
  const result = run(example(), candidate, 1);
  assert.equal(result.status, "regressed");
  assert.deepEqual(result.regressions, [
    "390/clean/horizontal-overflow",
    "1280/clean/control-name/quantity",
    "1280/defect/keyboard-target",
  ]);
  assert.equal(run(candidate, candidate, 0).status, "clean");
  candidate.captures[1] = example().captures[1];
  assert.equal(run(example(), candidate, 3).status, "unavailable");
});

test("invalid or incompatible evidence never yields deltas or echoes input", () => {
  const invalid = { version: 1, status: "invalid" };
  for (const input of [
    undefined,
    "private".repeat(20000),
    example("b", "pass", "f".repeat(64)),
    { ...example(), conditions: "f".repeat(64) },
    { ...example(), targetRevision: "private" },
  ])
    assert.deepEqual(run(input, example(), 2), invalid);
  assert.deepEqual(run(example(), example(), 2, true), invalid);
  const forged = example();
  forged.report.slots[0].run_id = "private";
  assert.deepEqual(run(example(), forged, 2), invalid);
});

test("reject mismatched probes, viewports, invented observations and findings", () => {
  for (const change of [
    (c: ReturnType<typeof example>["captures"][number]) => c.layout.version++,
    (c: ReturnType<typeof example>["captures"][number]) =>
      (c.layout.fixtureRevision = "e".repeat(64)),
    (c: ReturnType<typeof example>["captures"][number]) =>
      c.keyboard.cases[1].viewport.width++,
    (c: ReturnType<typeof example>["captures"][number]) =>
      c.keyboard.cases[0].keyboard.focus_order.pop(),
    (c: ReturnType<typeof example>["captures"][number]) =>
      c.layout.measurements[0].findings.push("unexpected-shift"),
    (c: ReturnType<typeof example>["captures"][number]) =>
      (c.keyboard.cases[1].names[0].control = "private"),
  ]) {
    const candidate = example("b");
    change(candidate.captures[1]);
    assert.equal(run(example(), candidate, 2).status, "invalid");
  }
});

test("unsupported shifts and missing capabilities are unknown baseline checks", () => {
  const base = example();
  for (const { layout, keyboard } of base.captures) {
    Object.assign(layout.measurements[0], {
      shifts: { status: "unsupported" },
    });
    Object.assign(keyboard.cases[0].keyboard, {
      outcome: "unavailable",
      observation: "browser-unavailable",
      focus_order: [],
    });
  }
  const result = run(base, example("b"), 3);
  assert.deepEqual(result.unavailable, [
    "390/clean/unexpected-shift",
    "390/clean/keyboard-target",
  ]);
});
