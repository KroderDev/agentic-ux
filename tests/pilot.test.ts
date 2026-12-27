import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runPilot } from "../src/pilot.ts";
import { loadSuite } from "../src/suite.ts";

const experiment = `version: 1
id: order-cancellation
scenario_ids: [cancel-order]
persona_ids: [novice-shopper, experienced-shopper, exploratory-shopper]
models: [baseline, comparison]
repetitions: 2
budget: {max_steps: 20, timeout_seconds: 180}
`;

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "pilot-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const dir of ["scenarios", "personas", "assertions", "experiments"])
    mkdirSync(join(root, dir));
  const plan = join(root, "experiments/order-cancellation.yaml");
  writeFileSync(plan, experiment);
  writeFileSync(
    join(root, "scenarios/cancel-order.md"),
    `---
version: 1
id: cancel-order
---
# Shop
## Objective
Cancel synthetic order
## Starting point
History
## Preconditions
Private fixture
## Constraints
Private constraints
`,
  );
  for (const persona of ["novice", "experienced", "exploratory"])
    writeFileSync(
      join(root, `personas/${persona}-shopper.md`),
      `---
version: 1
id: ${persona}-shopper
---
# Shopper
## Experience
${persona}
## Expectations
Fast
## Behavior
Browse
`,
    );
  writeFileSync(
    join(root, "assertions/cancel-order.yaml"),
    `version: 1
scenario_id: cancel-order
checks: [{id: checked, expected: Private check}]
failure: [Private failure]
blocked: [Unavailable]
evidence: [Private evidence]
`,
  );
  return { root, plan, output: join(root, "output") };
}

test("unsupported matrices, settings and budgets fail before creating artifacts", async (t) => {
  const { root, plan, output } = fixture(t);
  loadSuite(root);
  for (const args of [
    ["real", root, output],
    ["mock", root],
    ["llama", root, output],
  ])
    await assert.rejects(runPilot(args, {}));
  for (const invalid of [
    experiment.replace("baseline", "alternative"),
    experiment.replace("20", "21"),
    experiment.replace("180", "181"),
    experiment.replace("repetitions: 2", "repetitions: 1"),
    experiment.replace("novice-shopper, ", ""),
  ]) {
    writeFileSync(plan, invalid);
    await assert.rejects(runPilot(["mock", root, output], {}));
  }
  assert(!readdirSync(root).includes("output"));
  const result = spawnSync(
    process.execPath,
    ["src/pilot.ts", "llama", root, output],
    { env: { PILOT_MODEL: "secret" }, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), "Pilot failed");
  assert.equal(result.stdout, "");
});

test("all twelve mock attempts start fresh and retain only private projected traces", async (t) => {
  const { root, output } = fixture(t);
  const plan = loadSuite(root).plan("order-cancellation");
  await runPilot(["mock", root, output], {});
  const ids = new Set();
  const directories = readdirSync(output);
  assert.equal(directories.length, 12);
  for (const directory of directories) {
    const dir = join(output, directory);
    assert.equal(statSync(dir).mode & 0o077, 0);
    const path = join(dir, "run.json");
    assert.equal(statSync(path).mode & 0o077, 0);
    const raw = readFileSync(path, "utf8");
    assert.doesNotMatch(
      raw,
      /Private|Browse|synthetic order|http:|Bearer|verdict/,
    );
    const entry = JSON.parse(raw);
    assert.deepEqual(entry.planned, plan.runs[entry.position - 1]);
    assert.equal(entry.suite_revision, plan.suite_revision);
    assert.equal(entry.cost, null);
    assert(entry.duration_ms > 0);
    assert.equal(entry.configuration, "mock-v1");
    ids.add(entry.attempt_id);
    const state = { target: "cancelled", other: "pending" };
    assert.deepEqual(entry.report, {
      initial: { target: "pending", other: "pending" },
      steps: [
        { action: "cancel-target", state },
        { action: "reload", state },
      ],
      stop: "finish",
      usage: { input: 3, output: 3 },
    });
  }
  assert.equal(ids.size, 12);
  await assert.rejects(runPilot(["mock", root, output], {}));
});
