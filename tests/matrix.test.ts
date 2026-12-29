import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { providerMatrix } from "../src/matrix.ts";
import { loadSuite } from "../src/suite.ts";
import { addPlans, models, smoke } from "./cancellation.ts";
import { writeSuite } from "./suite.ts";

const revision = "a".repeat(64);
const initial = { target: "pending", other: "pending" };
const report = {
  initial,
  steps: [],
  stop: "blocked",
  usage: { input: 60, output: 4 },
};

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "matrix-"));
  t.after(() => rmSync(root, { recursive: true }));
  writeSuite(root);
  addPlans(root);
  for (const id of ["novice-shopper", "experienced-shopper"])
    writeFileSync(
      join(root, `personas/${id}.md`),
      `---\nversion: 1\nid: ${id}\n---\n# Shopper\n## Experience\nSome\n## Expectations\nFast\n## Behavior\nBrowse\n`,
    );
  writeFileSync(
    join(root, "scenarios/cancel-order.md"),
    `---\nversion: 1\nid: cancel-order\n---\n# Shop\n## Objective\nCANARY\n## Starting point\nHome\n## Preconditions\nNone\n## Constraints\nNone\n`,
  );
  writeFileSync(
    join(root, "assertions/cancel-order.yaml"),
    `version: 1\nscenario_id: cancel-order\nchecks: [{id: checked, expected: Private}]\nfailure: [No match]\nblocked: [Unavailable]\nevidence: [Screenshot]\n`,
  );
  const plan = loadSuite(root).plan(models);
  const batch = () => mkdtempSync(join(root, "batch-"));
  const a = batch();
  const b = batch();
  function save(dir: string, position: number, changes = {}) {
    const file = join(mkdtempSync(join(dir, "run-")), "run.json");
    const record = {
      experiment_id: models,
      suite_revision: plan.suite_revision,
      position,
      planned: plan.runs[position - 1],
      attempt_id: randomUUID(),
      model_revision: revision,
      configuration: "llama-v1-t0",
      temperature: 0,
      cost: null,
      duration_ms: 100,
      report,
      outcome: "pass",
      prompt: "CANARY",
      ...changes,
    };
    writeFileSync(file, JSON.stringify(record));
    return { file, record };
  }
  return { root, batch, a, b, save, args: [root, models, a, b] };
}

test("groups evaluated attempts and absent slots by provider, revision, slot and setting", (t) => {
  const { root, batch, a, b, save, args } = fixture(t);
  const { record } = save(a, 1);
  save(a, 3, { configuration: "llama-v1-t1", temperature: 1 });
  save(b, 1, { configuration: "ollama-v1-t0" });
  const c = batch();
  save(c, 2, { duration_ms: 300 });
  const d = batch();
  save(d, 1, { model_revision: "b".repeat(40) });
  const matrix = providerMatrix([...args, c, d]);
  assert.deepEqual(matrix, providerMatrix([root, models, d, c, b, a]));
  const group = matrix.groups.find(
    (g) =>
      g.provider === "llama" &&
      g.configuration === "llama-v1-t0" &&
      g.model_revision === revision,
  )!;
  assert.equal(group.model, "baseline");
  assert.equal(group.planned, 4);
  assert.equal(group.outcomes.absent, 2);
  assert.equal(group.outcomes.pass, 0);
  assert.equal(group.outcomes.unverified, 2);
  assert.equal(group.friction, 2);
  assert.deepEqual(group.attempt_duration_ms, {
    count: 2,
    total: 400,
    mean: 200,
  });
  assert.equal(
    matrix.groups.reduce((n, g) => n + g.planned, 0),
    16,
  );
  assert.equal(matrix.groups.filter((g) => g.configuration === null).length, 3);
  assert.ok(matrix.groups.some((g) => g.provider === "ollama"));
  const json = JSON.stringify(matrix);
  for (const secret of [record.attempt_id, root, "CANARY", "pending"])
    assert.ok(!json.includes(secret));
});

test("separates complete tokens from missing, interrupted and synthetic readings", (t) => {
  const { a, b, batch, args, save } = fixture(t);
  save(a, 1);
  save(a, 2, { report: { ...report, usage: undefined } });
  save(b, 1, { report: { ...report, usage: { input: 10 } } });
  save(b, 2, {
    report: {
      ...report,
      steps: [{ action: "reload", state: initial }],
      stop: "provider-error",
    },
  });
  const c = batch();
  save(c, 1, {
    model_revision: "mock-v1",
    configuration: "mock-v1",
    temperature: null,
    report: {
      initial,
      steps: [
        { action: "cancel-target", state: { ...initial, target: "cancelled" } },
        { action: "reload", state: { ...initial, target: "cancelled" } },
      ],
      stop: "finish",
      usage: { input: 3, output: 3 },
    },
  });
  const matrix = providerMatrix([...args, c]);
  const group = matrix.groups.find((g) => g.configuration === "llama-v1-t0")!;
  assert.equal(group.attempt_duration_ms.count, 4);
  assert.deepEqual(group.tokens.complete.input, {
    count: 1,
    total: 60,
    mean: 60,
  });
  assert.deepEqual(group.tokens.complete.output, {
    count: 1,
    total: 4,
    mean: 4,
  });
  assert.deepEqual(group.tokens.partial.input, {
    count: 2,
    total: 70,
    mean: 35,
  });
  assert.equal(group.tokens.partial.output.count, 1);
  assert.equal(group.tokens.missing, 1);
  assert.equal(group.tokens.source, "provider");
  assert.equal(group.cost, null);
  const mock = matrix.groups.find(
    (g) => g.provider === "mock" && g.model === "baseline",
  )!;
  assert.equal(mock.tokens.source, "synthetic");
  assert.equal(mock.tokens.complete.input.total, 3);
});

test("instruction revisions stay separate even with identical model digests and temperatures", (t) => {
  const { a, b, batch, save, args } = fixture(t);
  save(a, 1);
  save(b, 1, { configuration: "llama-v2-t0", provider: "llama-v2" });
  const c = batch();
  save(c, 1, { configuration: "ollama-v1-t0" });
  const d = batch();
  save(d, 1, { configuration: "ollama-v2-t0" });
  const groups = providerMatrix([...args, c, d]).groups;
  assert.deepEqual(
    groups.map(
      ({ provider, configuration, model, planned, attempt_duration_ms }) => [
        provider,
        configuration,
        model,
        planned,
        attempt_duration_ms.count,
      ],
    ),
    [
      ["llama", "llama-v1-t0", "baseline", 2, 1],
      ["llama", null, "comparison", 2, 0],
      ["llama-v2", "llama-v2-t0", "baseline", 2, 1],
      ["llama-v2", null, "comparison", 2, 0],
      ["ollama", "ollama-v1-t0", "baseline", 2, 1],
      ["ollama", null, "comparison", 2, 0],
      ["ollama-v2", "ollama-v2-t0", "baseline", 2, 1],
      ["ollama-v2", null, "comparison", 2, 0],
    ],
  );
});

test("rejects counters outside cumulative pilot and adapter limits", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 1);
  for (const usage of [
    false,
    [],
    { input: -1 },
    { input: "4" },
    { output: 1.5 },
    { input: 0, output: 1 },
    { input: 0, output: 0 },
    { input: 4095, output: 1 },
    { input: 4096, output: 1 },
    { output: 33 },
    { ...report.usage, unit: "bytes" },
  ]) {
    writeFileSync(
      file,
      JSON.stringify({ ...record, report: { ...report, usage } }),
    );
    assert.throws(() => providerMatrix(args));
  }
  const steps = Array(7).fill({ action: "reload", state: initial });
  for (const usage of [
    { input: 7993, output: 8 },
    { input: 7, output: 8 },
    { input: 30, output: 7 },
  ]) {
    writeFileSync(
      file,
      JSON.stringify({ ...record, report: { ...report, steps, usage } }),
    );
    assert.throws(() => providerMatrix(args));
  }
  writeFileSync(
    file,
    JSON.stringify({
      ...record,
      report: { ...report, stop: "provider-error" },
    }),
  );
  assert.throws(() => providerMatrix(args));
  writeFileSync(
    file,
    JSON.stringify({
      ...record,
      report: {
        ...report,
        stop: "provider-error",
        usage: { input: 0, output: 0 },
      },
    }),
  );
  const [group] = providerMatrix(args).groups;
  assert.equal(group.stops["provider-error"], 1);
  assert.equal(group.tokens.partial.input.total, 0);
  assert.equal(group.tokens.complete.count, 1);
});

test("bounds ordinary input by each visible state and four-step history", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const state = { ...initial, target: "cancelled" };
  const steps = [
    { action: "cancel-target", state },
    ...Array(4).fill({ action: "reload", state }),
  ];
  const { file, record } = save(b, 2, {
    report: { ...report, steps, usage: { input: 6681, output: 32 } },
  });
  assert.equal(providerMatrix(args).groups[0].tokens.complete.count, 2);
  for (const usage of [{ input: 6682, output: 32 }, { input: 6682 }]) {
    writeFileSync(
      file,
      JSON.stringify({ ...record, report: { ...report, steps, usage } }),
    );
    assert.throws(() => providerMatrix(args));
  }
});

test("unrelated step fields cannot inflate the serialized request allowance", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const step = { action: "reload", state: initial };
  const { file, record } = save(b, 1);
  for (const entry of [step, { ...step, padding: "x".repeat(2000) }]) {
    writeFileSync(
      file,
      JSON.stringify({
        ...record,
        report: {
          initial,
          steps: [entry],
          stop: "finish",
          usage: { input: 3500, output: 12 },
        },
      }),
    );
    assert.throws(() => providerMatrix(args), /^Error: Matrix failed$/);
  }
});

test("tracks the last charged call crossing the token budget as partial usage", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const steps = Array(9).fill({ action: "reload", state: initial });
  const interrupted = { ...report, steps, stop: "token-limit" };
  const { file, record } = save(b, 2, {
    report: { ...interrupted, usage: { input: 8150, output: 50 } },
  });
  const [group] = providerMatrix(args).groups;
  assert.equal(group.tokens.partial.input.total, 8150);
  assert.equal(group.tokens.partial.output.total, 50);
  assert.equal(group.tokens.complete.count, 1);
  for (const [stop, input] of [
    ["token-limit", 8719],
    ["blocked", 8150],
  ]) {
    writeFileSync(
      file,
      JSON.stringify({
        ...record,
        report: { ...interrupted, stop, usage: { input, output: 50 } },
      }),
    );
    assert.throws(() => providerMatrix(args));
  }
});

test("requires a possible budget overrun for a charged token-limit decision", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2);
  const write = (usage: object, steps: object[] = []) =>
    writeFileSync(
      file,
      JSON.stringify({
        ...record,
        report: { ...report, usage, steps, stop: "token-limit" },
      }),
    );
  for (const usage of [report.usage, { input: 60 }, { output: 4 }]) {
    write(usage);
    assert.throws(() => providerMatrix(args));
  }
  const steps = [{ action: "reload", state: initial }];
  const reloaded = [...steps, ...steps];
  write({ input: 200, output: 12 }, reloaded);
  assert.throws(() => providerMatrix(args));
  write({ input: 200 }, reloaded);
  assert.throws(() => providerMatrix(args));
  write({ output: 2 }, reloaded);
  assert.throws(() => providerMatrix(args));
  write({ input: 7950 }, steps);
  assert.throws(() => providerMatrix(args));
  const long = Array(8).fill(steps[0]);
  write({ input: 7743, output: 257 }, long);
  assert.throws(() => providerMatrix(args));
  for (const usage of [
    { input: 7950 },
    { output: 50 },
    { input: 7951, output: 50 },
  ]) {
    write(usage, long);
    assert.equal(providerMatrix(args).groups[0].tokens.partial.count, 1);
  }
});

test("a browser action fault following a capture requires a charged decision", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2);
  const write = (usage: object) =>
    writeFileSync(
      file,
      JSON.stringify({
        ...record,
        report: { ...report, usage, stop: "browser-error" },
      }),
    );
  write({ input: 0, output: 0 });
  assert.throws(() => providerMatrix(args));
  write({ output: 1 });
  assert.equal(providerMatrix(args).groups[0].tokens.partial.output.total, 1);
});

test("retains interrupted counters without crediting calls before initial observation or after a lost capture", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2);
  for (const interrupted of [
    { steps: [], stop: "browser-error", usage: report.usage },
    {
      initial,
      steps: [{ action: "reload", state: null }],
      stop: "time-limit",
      usage: { input: 8, output: 33 },
    },
  ]) {
    writeFileSync(file, JSON.stringify({ ...record, report: interrupted }));
    assert.throws(() => providerMatrix(args));
  }
  writeFileSync(
    file,
    JSON.stringify({
      ...record,
      report: {
        initial,
        steps: [],
        stop: "time-limit",
        usage: { input: 4, output: 1 },
      },
    }),
  );
  const [group] = providerMatrix(args).groups;
  assert.equal(group.tokens.partial.input.total, 4);
  assert.equal(group.tokens.complete.count, 1);
});

test("provider faults require room for the next request", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2);
  const steps = Array(8).fill({ action: "reload", state: initial });
  for (const stop of ["provider-error", "invalid-usage"]) {
    for (const usage of [
      { input: 7992, output: 8 },
      { input: 7992 },
      { input: 7991 },
    ]) {
      writeFileSync(
        file,
        JSON.stringify({
          ...record,
          report: { ...report, steps, stop, usage },
        }),
      );
      assert.throws(() => providerMatrix(args));
    }
  }
});

test("mock finish cannot cause a browser action fault or a charged timeout", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2, {
    model_revision: "mock-v1",
    configuration: "mock-v1",
    temperature: null,
  });
  const state = { ...initial, target: "cancelled" };
  const steps = [
    { action: "cancel-target", state },
    { action: "reload", state },
  ];
  for (const stop of ["browser-error", "time-limit", "invalid-response"]) {
    writeFileSync(
      file,
      JSON.stringify({
        ...record,
        report: { ...report, steps, stop, usage: { input: 3, output: 3 } },
      }),
    );
    assert.throws(() => providerMatrix(args));
  }
});

test("checks decisions behind invalid responses, mock readings and missing observations", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file, record } = save(b, 2);
  for (const changes of [
    {
      report: {
        ...report,
        stop: "invalid-response",
        usage: { input: 0, output: 0 },
      },
    },
    {
      model_revision: "mock-v1",
      configuration: "mock-v1",
      temperature: null,
      report: { ...report, usage: { input: 1, output: 1 } },
    },
    {
      model_revision: "mock-v1",
      configuration: "mock-v1",
      temperature: null,
      report: { ...report, stop: "finish", usage: { input: 1, output: 1 } },
    },
  ]) {
    writeFileSync(file, JSON.stringify({ ...record, ...changes }));
    assert.throws(() => providerMatrix(args));
  }
  writeFileSync(
    file,
    JSON.stringify({
      ...record,
      report: {
        steps: [],
        stop: "browser-error",
        usage: { input: 0, output: 0 },
      },
    }),
  );
  const [group] = providerMatrix(args).groups;
  assert.equal(group.missing_observations, 3);
  assert.equal(group.stops["browser-error"], 1);
});

test("requires distinct bounded batches with consistent identities, settings and plans", (t) => {
  const { root, a, b, batch, args, save } = fixture(t);
  save(a, 1);
  cpSync(a, b, { recursive: true });
  assert.throws(() => providerMatrix(args), /^Error: Matrix failed$/);
  rmSync(b, { recursive: true });
  const c = batch();
  const valid = [root, models, a, c];
  assert.throws(() => providerMatrix(valid));
  const { file, record } = save(c, 2);
  for (const invalid of [
    valid.slice(0, 3),
    [...valid, ...Array(32).fill(a)],
    [root, smoke, a, c],
  ])
    assert.throws(() => providerMatrix(invalid));
  for (const changes of [
    { provider: "ollama" },
    { temperature: 0.0001, configuration: "llama-v1-t0.0001" },
    { cost: 1 },
    { duration_ms: Number.MAX_SAFE_INTEGER },
    { duration_ms: 0.5 },
    { suite_revision: "c".repeat(64) },
    { experiment_id: smoke },
    { position: 3 },
    {
      planned: {
        ...record.planned,
        budget: { max_steps: 20, timeout_seconds: 181 },
      },
    },
    { model_revision: "mock-v1", configuration: "mock-v1", temperature: null },
  ]) {
    writeFileSync(file, JSON.stringify({ ...record, ...changes }));
    assert.throws(() => providerMatrix(valid), /^Error: Matrix failed$/);
  }
  save(c, 1);
  for (const changes of [
    { model_revision: "c".repeat(64) },
    { configuration: "ollama-v1-t0" },
    { temperature: 1, configuration: "llama-v1-t1" },
  ]) {
    writeFileSync(file, JSON.stringify({ ...record, ...changes }));
    assert.throws(() => providerMatrix(valid));
  }
  writeFileSync(file, JSON.stringify(record));
  const experiment = join(root, `experiments/${models}.yaml`);
  const yaml = readFileSync(experiment, "utf8");
  writeFileSync(
    experiment,
    yaml.replace("baseline, comparison", "comparison, baseline"),
  );
  assert.throws(() => providerMatrix(valid));
  writeFileSync(experiment, yaml);
  const link = join(root, "link");
  symlinkSync(a, link);
  assert.throws(() => providerMatrix([root, models, link, c]));
  writeFileSync(join(root, "scenarios/lookup.md"), "x".repeat(65537));
  assert.throws(() => providerMatrix(valid));
});

test("command prints only the matrix or one scrubbed error", (t) => {
  const { a, b, args, save } = fixture(t);
  save(a, 1);
  const { file } = save(b, 2);
  const run = () =>
    spawnSync(process.execPath, ["src/matrix.ts", ...args], {
      encoding: "utf8",
    });
  const result = run();
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), providerMatrix(args));
  writeFileSync(file, "CANARY");
  const failure = run();
  assert.equal(failure.status, 1);
  assert.equal(failure.stdout, "");
  assert.equal(failure.stderr, "Matrix failed\n");
});
