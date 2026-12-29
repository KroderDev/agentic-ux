import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { compareCapacities } from "../src/capacities.ts";
import { loadSuite } from "../src/suite.ts";
import { cancellationSuite, models, smoke } from "./cancellation.ts";
import { writeSuite } from "./suite.ts";

const initial = { target: "pending", other: "pending" };
const state = { target: "cancelled", other: "pending" };
const cancel = { action: "cancel-target", state };
const report = {
  initial,
  steps: [cancel],
  stop: "finish",
  usage: { input: 200, output: 12 },
};

function fixture(t: TestContext, experiment = models) {
  const root = mkdtempSync(join(tmpdir(), "private-capacities-"));
  t.after(() => rmSync(root, { recursive: true }));
  writeSuite(root);
  cancellationSuite(root);
  writeFileSync(
    join(root, "assertions/cancel-order.yaml"),
    `version: 1
scenario_id: cancel-order
checks:
  - id: target-order-canceled
    expected: The order UI shows UX-1042 with a canceled status after the final action.
  - id: other-order-unchanged
    expected: The order UI still shows UX-1043 as Pending.
failure:
  - The target remains uncanceled when the session ends after the order UI loaded.
  - The order UI shows UX-1043 with a status other than Pending.
blocked:
  - The application loads but shows a sign-in or access-denied screen for the prepared test session.
  - A required synthetic order is absent from the starting fixture.
evidence:
  - Post-action order history or order detail captures showing both order IDs and their final statuses.
  - If blocked, a capture of the visible blocker or a runner record that explains the missing fixture.
`,
  );
  const plan = loadSuite(root).plan(experiment);
  const args = [root, experiment, join(root, "left"), join(root, "right")];
  mkdirSync(args[2]);
  mkdirSync(args[3]);
  function save(side: number, position: number, changes = {}) {
    const dir = join(args[side], `run-${position}`);
    mkdirSync(dir, { recursive: true });
    const planned = plan.runs[position - 1];
    const temperature = planned.model === "baseline" ? 0 : 0.5;
    const attempt_id = randomUUID();
    writeFileSync(
      join(dir, "run.json"),
      JSON.stringify({
        position,
        planned,
        attempt_id,
        experiment_id: experiment,
        suite_revision: plan.suite_revision,
        policy: "required-reload",
        model_revision: String(side).repeat(64),
        temperature,
        configuration: `llama-v2-t${temperature}`,
        duration_ms: 100,
        report,
        confirmation: { source: "coordinator", state },
        prompt: "private-canary",
        ...changes,
      }),
    );
    return attempt_id;
  }
  return { args, left: save.bind(null, 2), right: save.bind(null, 3) };
}

test("pairs planned slots and compares replayed persistence, not claimed passes", (t) => {
  const { args, left, right } = fixture(t);
  left(3);
  left(1, {
    outcome: "pass",
    confirmation: { source: "coordinator", state: initial },
  });
  right(1, {
    report: {
      ...report,
      steps: [cancel, { action: "reload", state }],
      stop: "blocked",
    },
    confirmation: { source: "tester", step: 2 },
  });
  right(3);
  const result = compareCapacities(args);
  assert.equal(result.planned, 4);
  assert.equal(result.matched, 2);
  assert.equal(result.left.outcomes.failure, 1);
  assert.equal(result.right.outcomes.pass, 2);
  assert.equal(result.right.blocked_on_pass, 1);
  assert.equal(result.left.finish_without_pass, 1);
  assert.equal(result.slots[0].right?.confirmation, "tester");
  assert.equal(result.slots[2].model, "comparison");
  assert.partialDeepStrictEqual(result.paired, {
    both_pass: 1,
    left_only_pass: 0,
    right_only_pass: 1,
    neither_pass: 0,
    outcome_changes: 1,
    stop_changes: 1,
  });
});

test("rejects a confirmed token-limit pass when another decision fits", (t) => {
  const { args, left, right } = fixture(t);
  left(3);
  right(1);
  right(3);
  const steps = [cancel, { action: "reload", state }];
  const save = (usage: typeof report.usage) =>
    left(1, {
      report: { initial, steps, stop: "token-limit", usage },
      confirmation: { source: "tester", step: steps.length },
    });
  save(report.usage);
  assert.throws(() => compareCapacities(args), {
    message: "Capacity comparison failed",
  });
  for (const input of [7658, 7989]) {
    save({ input, output: 12 });
    assert.throws(() => compareCapacities(args));
  }
  steps.push(...Array(6).fill({ action: "reload", state }));
  const request = {
    ...loadSuite(args[0]).brief("cancel-order", "novice-shopper"),
    state,
    history: steps.slice(-4),
  };
  const input = 8000 - Buffer.byteLength(JSON.stringify(request)) - 50;
  save({ input: input - 1, output: 50 });
  assert.throws(() => compareCapacities(args));
  save({ input, output: 50 });
  assert.equal(compareCapacities(args).paired.both_pass, 2);
  save({ input: 7951, output: 50 });
  assert.equal(compareCapacities(args).left.tokens.partial.count, 1);
});

test("rejects incompatible or unknown settings and invalid evidence even off-pair", (t) => {
  const { args, left, right } = fixture(t);
  const attempt_id = left(1);
  left(3);
  right(2);
  const fails = (input = args) =>
    assert.throws(() => compareCapacities(input), {
      message: "Capacity comparison failed",
    });
  fails();
  right(3);
  assert.equal(compareCapacities(args).matched, 1);
  fails([...args, "private"]);
  fails([args[0], smoke, ...args.slice(2)]);
  for (const change of [
    { attempt_id },
    { configuration: "llama-t0" },
    { provider: "ollama" },
    { temperature: 0.1, configuration: "llama-v2-t0.1" },
    { duration_ms: 360001 },
    { cost: 1 },
    { report: { ...report, usage: { input: 100, output: 65 } } },
    { report: { ...report, usage: { input: 100 } } },
    { confirmation: { source: "tester", step: 1 } },
    { suite_revision: "c".repeat(64) },
    { policy: undefined, confirmation: undefined },
  ]) {
    right(2, change);
    fails();
  }
  for (const change of [
    { model_revision: "2".repeat(64) },
    { model_revision: "d".repeat(40) },
    { model_revision: "mock-v1", configuration: "mock-v1", temperature: null },
    { policy: undefined, confirmation: undefined },
    { attempt_id: randomUUID() },
  ]) {
    right(2, change);
    right(3, change);
    fails();
  }
  const short = fixture(t, smoke);
  short.left(1);
  short.right(1);
  fails(short.args);
});

test("keeps unmatched attempts, faults and partial counters out of paired resource totals", (t) => {
  const { args, left, right } = fixture(t);
  left(1, {
    report: { ...report, stop: "provider-error" },
    confirmation: null,
  });
  right(1, { confirmation: { source: "coordinator", state: null } });
  left(2);
  right(4, { confirmation: null });
  left(3);
  right(3, {
    duration_ms: 70,
    report: { ...report, usage: { input: 190, output: 14 } },
  });
  const result = compareCapacities(args);
  assert.equal(result.matched, 2);
  assert.equal(result.left.outcomes.absent, 1);
  assert.equal(result.left.outcomes.infrastructure_failure, 1);
  assert.equal(result.right.outcomes.unverified, 1);
  assert.equal(result.right.confirmations.fault, 1);
  assert.equal(result.slots[1].right, null);
  assert.equal(result.slots[0].left?.tokens.complete, false);
  assert.deepEqual(result.left.tokens.partial, {
    count: 1,
    input: 200,
    output: 12,
  });
  assert.deepEqual(result.left.tokens.complete, {
    count: 2,
    input: 400,
    output: 24,
  });
  assert.deepEqual(result.paired.duration_ms, { left: 200, right: 170 });
  assert.deepEqual(result.paired.tokens, {
    count: 1,
    left: { input: 200, output: 12 },
    right: { input: 190, output: 14 },
  });
});

test("capacities compares matched positions for both settings offline", (t) => {
  const { args, left, right } = fixture(t);
  const ids = [left(1), left(3), right(1), right(3)];
  const command = ["src/cli.ts", "capacities", ...args];
  const result = spawnSync(process.execPath, command, {
    encoding: "utf8",
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(args[0], "missing") },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const comparison = JSON.parse(result.stdout);
  assert.equal(comparison.matched, 2);
  assert.equal(comparison.paired.both_pass, 2);
  assert.doesNotMatch(result.stdout, /private|attempt_id|prompt/);
  for (const id of ids) assert.ok(!result.stdout.includes(id));
});

test("checkout command emits deterministic allowlisted JSON or a fixed failure", (t) => {
  const { args, left, right } = fixture(t);
  const id = left(1);
  left(3);
  right(2);
  right(4);
  const expected = compareCapacities(args);
  assert.equal(expected.matched, 0);
  const run = () =>
    spawnSync(process.execPath, ["src/capacities.ts", ...args], {
      encoding: "utf8",
    });
  const ok = run();
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout, JSON.stringify(expected) + "\n");
  assert.doesNotMatch(ok.stdout, /private|attempt_id|prompt/);
  assert.ok(!ok.stdout.includes(id));
  args[0] = "private-invalid";
  const failed = run();
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, "");
  assert.equal(failed.stderr, "Capacity comparison failed\n");
});
