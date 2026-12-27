import assert from "node:assert/strict";
import {
  lstatSync,
  realpathSync,
  openSync,
  readSync,
  closeSync,
} from "node:fs";
import { resolve } from "node:path";
import { smoke } from "./cancellation.ts";
import { validateReport } from "./report.ts";
import type { observeLayout } from "./layout.ts";
import type { observeKeyboard } from "./keyboard.ts";

type Measurement = Awaited<
  ReturnType<Awaited<ReturnType<typeof observeLayout>>>
> & { condition: string };
type Keyboard = Awaited<ReturnType<typeof observeKeyboard>>;
type Case = {
  viewport: { width: number; height: number };
  variant: string;
  names: Omit<Keyboard, "focus_order">[];
  keyboard: Keyboard;
};
type Capture = {
  layout: {
    version: number;
    fixtureRevision: string;
    measurements: Measurement[];
  };
  keyboard: { version: number; fixture_revision: string; cases: Case[] };
};
type Check = "pass" | "violation" | "inconclusive" | "unavailable";

function geometry(value: Measurement["after"], width: number) {
  const { target, overflow } = value;
  const { x, y, width: w, height } = target;
  assert([x, y, w, height].every(Number.isFinite) && w >= 0 && height >= 0);
  assert(Number.isSafeInteger(overflow) && overflow >= 0);
  assert.deepEqual(value, {
    viewport: { width, height: 720 },
    target: { x, y, width: w, height },
    overflow,
  });
}

function layoutChecks(item: Measurement, i: number, width: number) {
  const { before, after, shifts } = item;
  geometry(before, width);
  geometry(after, width);
  const findings = after.overflow > 1 ? ["horizontal-overflow"] : [];
  if (shifts.status === "supported") {
    const { entries, count, score } = shifts;
    assert.deepEqual(shifts, { status: "supported", entries, count, score });
    assert(
      Number.isSafeInteger(count) &&
        count >= 0 &&
        Array.isArray(entries) &&
        entries.length === Math.min(count, 16),
    );
    let sum = 0;
    for (const entry of entries) {
      const { value, hadRecentInput } = entry;
      assert.deepEqual(entry, { value, hadRecentInput });
      assert(
        Number.isFinite(value) &&
          value >= 0 &&
          typeof hadRecentInput === "boolean",
      );
      if (!hadRecentInput) sum += value;
    }
    assert(
      Number.isFinite(score) && (count > 16 ? score >= sum : score === sum),
    );
    if (score > 0.01) findings.push("unexpected-shift");
  } else assert.deepEqual(shifts, { status: "unsupported" });
  assert.deepEqual(item, {
    condition: i % 2 ? "delayed-content" : "clean",
    before,
    after,
    shifts,
    findings,
  });
}

function observation(
  outcome: Check,
  reason: string,
  pass: string,
  violation: string,
  inconclusive: string[],
) {
  if (outcome === "pass") assert.equal(reason, pass);
  else if (outcome === "violation") assert.equal(reason, violation);
  else if (outcome === "unavailable")
    assert(["not-requested", "browser-unavailable"].includes(reason));
  else
    assert(
      outcome === "inconclusive" &&
        [...inconclusive, "observation-failed"].includes(reason),
    );
}

function keyboardChecks(item: Case, i: number, width: number) {
  const { names, keyboard } = item;
  assert.deepEqual(item, {
    variant: i % 2 ? "defect" : "clean",
    viewport: { width, height: 720 },
    names,
    keyboard,
  });
  assert(Array.isArray(names) && names.length === 2);
  names.forEach((name, index) => {
    const { outcome, observation: reason } = name;
    assert.deepEqual(name, {
      rule_id: "control-name",
      control: index ? "quantity" : "target",
      outcome,
      observation: reason,
    });
    observation(outcome, reason, "name-present", "name-empty", [
      "control-not-observed",
    ]);
  });
  const { outcome, observation: reason, focus_order: trace } = keyboard;
  assert.deepEqual(keyboard, {
    rule_id: "keyboard-target",
    control: "target",
    outcome,
    observation: reason,
    focus_order: trace,
  });
  observation(outcome, reason, "activated", "focus-barrier", [
    "activation-not-observed",
    "precondition-not-observed",
    "target-not-reached",
  ]);
  assert(Array.isArray(trace) && trace.length <= 8);
  trace.forEach((step, index) => {
    assert.deepEqual(step, {
      key: index < 4 ? "Tab" : "Shift+Tab",
      focus: step.focus,
    });
    assert(
      ["entry", "target", "quantity", "document", "other"].includes(step.focus),
    );
    if (step.focus === "target") assert.equal(index, trace.length - 1);
  });
  if (outcome === "unavailable" || reason === "precondition-not-observed")
    assert.equal(trace.length, 0);
  if (reason === "activated" || reason === "activation-not-observed")
    assert.equal(trace.at(-1)?.focus, "target");
  if (reason === "focus-barrier" || reason === "target-not-reached") {
    assert(trace.length === 8 && trace.at(-1)?.focus !== "target");
    assert.equal(
      trace.every((step) => step.focus === "entry"),
      reason === "focus-barrier",
    );
  }
}

function checks(capture: Capture, fixtureRevision: string) {
  const { layout, keyboard } = capture;
  const { measurements } = layout;
  const { cases } = keyboard;
  assert.deepEqual(capture, {
    layout: { version: 1, fixtureRevision, measurements },
    keyboard: { version: 1, fixture_revision: "keyboard-fixtures-v1", cases },
  });
  assert(
    Array.isArray(measurements) &&
      measurements.length === 4 &&
      Array.isArray(cases) &&
      cases.length === 4,
  );
  [390, 390, 1280, 1280].forEach((width, i) => {
    layoutChecks(measurements[i], i, width);
    keyboardChecks(cases[i], i, width);
  });
  const results = new Map<string, Check>();
  for (const { after, condition, findings, shifts } of layout.measurements) {
    const id = `${after.viewport.width}/${condition}`;
    results.set(
      `${id}/horizontal-overflow`,
      after.overflow > 1 ? "violation" : "pass",
    );
    results.set(
      `${id}/unexpected-shift`,
      shifts.status === "unsupported"
        ? "unavailable"
        : findings.includes("unexpected-shift")
          ? "violation"
          : "pass",
    );
  }
  for (const item of keyboard.cases) {
    const id = `${item.viewport.width}/${item.variant}`;
    for (const name of item.names)
      results.set(`${id}/control-name/${name.control}`, name.outcome);
    results.set(`${id}/keyboard-target`, item.keyboard.outcome);
  }
  return results;
}

type Report = ReturnType<typeof validateReport>;

function advisory(base: Report, next: Report) {
  function state(report: Report) {
    const {
      blockers,
      friction,
      missing_observations,
      infrastructure_failures,
    } = report.overall;
    if (blockers.numerator || friction.numerator) return "blocked";
    if (
      missing_observations.numerator ||
      infrastructure_failures.numerator ||
      report.slots.some((s) => s.outcome === "unverified")
    )
      return "unavailable";
    return "available";
  }
  const baseline = state(base),
    candidate = state(next);
  if (baseline !== "available" || candidate !== "available")
    return {
      status:
        baseline === "blocked" || candidate === "blocked"
          ? "blocked"
          : "unavailable",
      baseline,
      candidate,
    };
  function delta(a: Report["overall"], b: Report["overall"]) {
    return {
      planned: a.success.denominator,
      baseline: a.success.numerator,
      candidate: b.success.numerator,
      successDelta: b.success.numerator - a.success.numerator,
    };
  }
  const groups = base.groups.map(
    ({ scenario_id, persona_id, model, metrics }, i) => ({
      scenario_id,
      persona_id,
      model,
      ...delta(metrics, next.groups[i].metrics),
    }),
  );
  return { status: "available", ...delta(base.overall, next.overall), groups };
}

function read(path: string) {
  const file = resolve(path);
  const stat = lstatSync(file);
  assert(stat.isFile() && stat.size <= 131072 && realpathSync(file) === file);
  const buffer = Buffer.alloc(stat.size + 1);
  const fd = openSync(file, "r");
  try {
    assert.equal(readSync(fd, buffer), stat.size);
  } finally {
    closeSync(fd);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      buffer.subarray(0, stat.size),
    ),
  );
}

function digest(value: unknown) {
  assert(typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
  return value;
}

function load(path: string) {
  const data = read(path);
  const { targetRevision, conditions, report, captures } = data;
  assert.deepEqual(data, { targetRevision, conditions, report, captures });
  digest(targetRevision);
  assert(Array.isArray(captures) && captures.length === 2);
  const fixture = digest(captures[0].layout.fixtureRevision);
  return {
    conditions: digest(conditions),
    fixture,
    report: validateReport(report),
    runs: captures.map((c) => checks(c, fixture)),
  };
}

function compare(base: ReturnType<typeof load>, next: ReturnType<typeof load>) {
  assert.equal(base.conditions, next.conditions);
  assert.equal(base.fixture, next.fixture);
  assert.equal(base.report.suite_revision, next.report.suite_revision);
  assert.equal(base.report.experiment_id, next.report.experiment_id);
  assert.notEqual(base.report.experiment_id, smoke);
  assert.equal(base.report.provider, next.report.provider);
  const regressions = [],
    unavailable = [];
  for (const [id, a] of base.runs[0]) {
    const b = next.runs[0].get(id);
    if (
      a !== base.runs[1].get(id) ||
      b !== next.runs[1].get(id) ||
      a === "unavailable" ||
      a === "inconclusive" ||
      b === "unavailable" ||
      b === "inconclusive"
    )
      unavailable.push(id);
    else if (a === "pass" && b === "violation") regressions.push(id);
  }
  const status = regressions.length
    ? "regressed"
    : unavailable.length
      ? "unavailable"
      : "clean";
  return {
    status,
    provider: base.report.provider,
    regressions,
    unavailable,
    advisory: advisory(base.report, next.report),
  };
}

try {
  assert.equal(process.argv.length, 4);
  const result = compare(load(process.argv[2]), load(process.argv[3]));
  process.exitCode =
    result.status === "regressed" ? 1 : result.status === "clean" ? 0 : 3;
  console.log(JSON.stringify({ version: 1, ...result }));
} catch {
  process.exitCode = 2;
  console.log(JSON.stringify({ version: 1, status: "invalid" }));
}
