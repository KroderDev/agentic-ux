import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test, type TestContext } from "node:test";
import { runPilot } from "../src/pilot.ts";
import { loadSuite } from "../src/suite.ts";
import { addPlans, models, personas, smoke } from "./cancellation.ts";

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

test("smoke is mock only and smaller plans reject drift before setup", async (t) => {
  const { root, output } = fixture(t);
  addPlans(root);
  const env = {
    PILOT_MODEL: "local-test",
    PILOT_ORIGIN: "http://127.0.0.1:11434",
    PILOT_REVISION: "b".repeat(64),
    PILOT_BASELINE: "0",
    PILOT_COMPARISON: "0.6",
  };
  for (const mode of ["ollama", "llama"])
    await assert.rejects(runPilot([mode, root, output, smoke], env));
  for (const [id, from, to] of [
    [smoke, "10", "11"],
    [smoke, "90", "91"],
    [smoke, "baseline", "comparison"],
    [models, "baseline, comparison", "comparison, baseline"],
    [
      personas,
      "novice-shopper, experienced-shopper",
      "experienced-shopper, novice-shopper",
    ],
    [personas, "repetitions: 2", "repetitions: 1"],
  ]) {
    addPlans(root);
    const file = join(root, `experiments/${id}.yaml`);
    writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
    loadSuite(root).plan(id);
    await assert.rejects(runPilot(["mock", root, output, id], {}));
  }
  assert(!readdirSync(root).includes("output"));
});

test("Ollama uses fresh native chat requests and records the selected slot", async (t) => {
  const { root, output } = fixture(t);
  const requests: string[] = [];
  await using server = createServer(async (req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/api/chat");
    assert.equal(req.headers.authorization, undefined);
    requests.push(await text(req));
    const action = requests.length % 2 ? "cancel-target" : "finish";
    res.end(
      JSON.stringify({
        message: { role: "assistant", content: JSON.stringify({ action }) },
        done: true,
        done_reason: "stop",
        prompt_eval_count: 100,
        eval_count: 8,
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  await runPilot(["ollama", root, output], {
    PILOT_ORIGIN: `http://127.0.0.1:${address.port}`,
    PILOT_MODEL: "local-test",
    PILOT_REVISION: "b".repeat(64),
    PILOT_BASELINE: "0",
    PILOT_COMPARISON: "0.6",
  });
  assert.equal(requests.length, 24);
  for (const [i, raw] of requests.entries()) {
    assert.doesNotMatch(raw, /Private|http:|Bearer|baseline|comparison/);
    const body = JSON.parse(raw);
    assert.equal(body.model, "local-test");
    assert.equal(body.stream, false);
    assert.equal(body.tools, undefined);
    assert.equal(body.keep_alive, 0);
    assert.deepEqual(body.options, {
      temperature: i % 8 < 4 ? 0 : 0.6,
      num_ctx: 4096,
      num_predict: 32,
    });
    assert.equal(body.messages.length, 2);
    assert.equal(body.messages[0].role, "system");
    assert.equal(body.messages[1].role, "user");
    assert.equal(JSON.parse(body.messages[1].content).history.length, i % 2);
    const actions = ["reload", "blocked", "finish"];
    if (i % 2 === 0) actions.unshift("cancel-target");
    assert.deepEqual(body.format.properties.action.enum, actions);
    assert.equal(body.format.additionalProperties, false);
  }
  for (const dir of readdirSync(output)) {
    const raw = readFileSync(join(output, dir, "run.json"), "utf8");
    assert.doesNotMatch(raw, /Private|local-test|Bearer|http:|Browse/);
    const entry = JSON.parse(raw);
    assert.equal(entry.configuration, `ollama-v1-t${entry.temperature}`);
    assert.equal(entry.model_revision, "b".repeat(64));
    assert.equal(entry.report.stop, "finish");
    assert.deepEqual(entry.report.usage, { input: 200, output: 16 });
  }
});

for (const [id, count] of [
  ["order-cancellation", 12],
  [smoke, 1],
  [models, 4],
  [personas, 4],
] as const)
  test(`${id} mock attempts start fresh and retain only private projected traces`, async (t) => {
    const { root, output } = fixture(t);
    addPlans(root);
    const plan = loadSuite(root).plan(id);
    const args = ["mock", root, output];
    if (count !== 12) args.push(id);
    await runPilot(args, {});
    const ids = new Set();
    const directories = readdirSync(output);
    assert.equal(directories.length, count);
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
      assert.equal(entry.experiment_id, id);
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
    assert.equal(ids.size, count);
    await assert.rejects(runPilot(args, {}));
  });
