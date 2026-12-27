import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { example } from "./comparison-example.ts";

const engine = join(import.meta.dirname, "..");

function freshProject(t: TestContext, name: string) {
  const root = mkdtempSync(join(tmpdir(), "execution skills-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skill = join(root, "skills", name);
  cpSync(join(engine, "skills", name), skill, { recursive: true });
  return { root, skill };
}

function command(root: string, entry: string, args: string[], status = 0) {
  const result = spawnSync(
    process.execPath,
    [join(engine, "src", `${entry}.ts`), ...args],
    {
      cwd: root,
      env: {
        HOME: process.env.HOME,
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
      },
      encoding: "utf8",
      timeout: 60000,
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr || result.stdout);
  return result.stdout;
}

test("the installed runner plans and records a bounded offline mock batch", (t) => {
  const { root, skill } = freshProject(t, "agentic-ux-run");
  const suite = join(skill, "examples", "cancel-order");
  assert.deepEqual(JSON.parse(command(root, "cli", ["validate", suite])), {
    valid: true,
  });
  const plan = JSON.parse(
    command(root, "cli", ["plan", suite, "order-cancellation"]),
  );
  assert.equal(plan.runs.length, 12);
  for (const [index, slot] of plan.runs.entries()) {
    assert.equal(slot.scenario_id, "cancel-order");
    assert.equal(
      slot.persona_id,
      ["novice-shopper", "experienced-shopper", "exploratory-shopper"][
        Math.floor(index / 4)
      ],
    );
    assert.equal(slot.model, index % 4 < 2 ? "baseline" : "comparison");
    assert.equal(slot.repetition, (index % 2) + 1);
    assert.deepEqual(slot.budget, { max_steps: 20, timeout_seconds: 180 });
  }
  command(root, "pilot", ["mock", suite, "mock"]);
  command(root, "report", [suite, "mock", "report"]);
  const reportPath = join(root, "report", "report.json");
  assert.equal(statSync(reportPath).mode & 0o077, 0);
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  assert.equal(report.suite_revision, plan.suite_revision);
  assert.deepEqual(report.overall.success, { numerator: 0, denominator: 12 });
  assert.deepEqual(report.overall.missing_observations, {
    numerator: 0,
    denominator: 12,
  });
  assert.equal(report.slots.length, 12);
  const records = readdirSync(join(root, "mock")).map((dir) =>
    JSON.parse(readFileSync(join(root, "mock", dir, "run.json"), "utf8")),
  );
  assert.equal(new Set(records.map((entry) => entry.attempt_id)).size, 12);
  for (const slot of report.slots) {
    assert.equal(slot.stop, "finish");
    assert.equal(slot.outcome, "unverified");
    const record = records.find(
      (entry) => entry.attempt_id === slot.attempt_id,
    );
    assert.equal(record.planned.run_id, slot.run_id);
    const final = record.report.steps.at(-1);
    assert.equal(final.action, "reload");
    assert.deepEqual(final.state, { target: "cancelled", other: "pending" });
    assert.equal(slot.evidence_refs.at(-1), `${slot.run_id}-step-2`);
  }
});

function checkLinks(file: string, boundary: string) {
  const text = readFileSync(file, "utf8");
  for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (link.startsWith("https://")) continue;
    const [path] = link.split("#");
    if (!path) continue;
    assert(!isAbsolute(path), link);
    const target = resolve(dirname(file), path);
    assert(!relative(boundary, target).startsWith(".."), link);
    assert(!lstatSync(target).isSymbolicLink(), link);
  }
}

test("installed links resolve inside reviewed text-only packages", (t) => {
  for (const name of ["agentic-ux-run", "agentic-ux-review"]) {
    const { skill } = freshProject(t, name);
    for (const entry of readdirSync(skill, {
      encoding: "utf8",
      recursive: true,
    })) {
      const path = join(skill, entry);
      const stat = lstatSync(path);
      if (stat.isDirectory()) continue;
      assert(stat.isFile(), entry);
      assert.equal(stat.mode & 0o111, 0, entry);
      assert.match(entry, /\.(md|yaml)$/);
      if (entry.endsWith(".md")) checkLinks(path, skill);
    }
  }
  checkLinks(join(engine, "docs/execution-skills.md"), engine);
});

test("the installed review skill verifies a fix using the final observed state", (t) => {
  const { root } = freshProject(t, "agentic-ux-review");
  for (const [variant, outcome, target] of [
    ["non-persistent", "failure", "pending"],
    ["correct", "pass", "cancelled"],
  ]) {
    const run = JSON.parse(command(root, "scripted", [variant]));
    const result = JSON.parse(
      command(root, "evaluation", [run.run_id, `${run.artifactDir}/run.json`]),
    );
    assert.equal(result.stop, "completed");
    assert.equal(result.result.outcome, outcome);
    const final = result.result.observations.at(-1);
    assert.equal(final.action, "reload");
    assert.deepEqual(result.evidence[final.evidence_ref].state, {
      target,
      other: "pending",
    });
  }
});

test("the installed review skill distinguishes gate decisions from pilot deltas", (t) => {
  const { root } = freshProject(t, "agentic-ux-review");
  const baseline = example();
  const candidate = example("b", "failure");
  const [base, next] = ["baseline.json", "candidate.json"];
  writeFileSync(join(root, base), JSON.stringify(baseline), { mode: 0o600 });
  function compare(status: number) {
    writeFileSync(join(root, next), JSON.stringify(candidate), { mode: 0o600 });
    const output = command(root, "compare", [base, next], status);
    assert(Buffer.byteLength(output) < 4096);
    assert(!output.includes(candidate.targetRevision));
    return JSON.parse(output);
  }
  const clean = compare(0);
  assert.equal(clean.status, "clean");
  assert.equal(clean.advisory.successDelta, -12);
  for (const { layout } of candidate.captures) {
    layout.measurements[0].after.overflow = 2;
    layout.measurements[0].findings.push("horizontal-overflow");
  }
  assert.deepEqual(compare(1).regressions, ["390/clean/horizontal-overflow"]);
  candidate.captures[1] = baseline.captures[1];
  assert.equal(compare(3).status, "unavailable");
  candidate.conditions = "f".repeat(64);
  assert.deepEqual(compare(2), { version: 1, status: "invalid" });
});
