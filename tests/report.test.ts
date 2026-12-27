import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { replay, validateReport, writeReport } from "../src/report.ts";
import { loadSuite } from "../src/suite.ts";
import { experiment, writeSuite } from "./suite.ts";
import { addPlans, models, personas, smoke } from "./cancellation.ts";
import { example } from "./comparison-example.ts";

const initial = { target: "pending", other: "pending" };
const cancelled = { target: "cancelled", other: "pending" };
const secret = "[CANARY](https://example.org)";

function fixture(t: TestContext, id = "order-cancellation") {
  const root = mkdtempSync(join(tmpdir(), "reports-"));
  t.after(() => rmSync(root, { recursive: true }));
  const batch = join(root, "batch");
  mkdirSync(batch);
  writeSuite(root);
  writeFileSync(
    join(root, "experiments/order-cancellation.yaml"),
    experiment
      .replace("search", "order-cancellation")
      .replace("lookup", "cancel-order")
      .replace(
        "new, expert, casual",
        "novice-shopper, experienced-shopper, exploratory-shopper",
      )
      .replace("standard, alternate", "baseline, comparison"),
  );
  for (const id of [
    "novice-shopper",
    "experienced-shopper",
    "exploratory-shopper",
  ])
    writeFileSync(
      join(root, `personas/${id}.md`),
      `---\nversion: 1\nid: ${id}\n---\n# Shopper\n## Experience\nSome\n## Expectations\nFast\n## Behavior\nBrowse\n`,
    );
  writeFileSync(
    join(root, "scenarios/cancel-order.md"),
    `---\nversion: 1\nid: cancel-order\n---\n# Shop\n## Objective\n${secret}\n## Starting point\nHome\n## Preconditions\nNone\n## Constraints\nNone\n`,
  );
  writeFileSync(
    join(root, "assertions/cancel-order.yaml"),
    `version: 1\nscenario_id: cancel-order\nchecks: [{id: checked, expected: Private}]\nfailure: [No match]\nblocked: [Unavailable]\nevidence: [Screenshot]\n`,
  );
  addPlans(root);
  const suite = loadSuite(root);
  const plan = suite.plan(id);
  const reviewed = {
    ...suite,
    assertionDigest: () =>
      "f26b390c410da5733470290d1a3f7d5360599b31cda0d1df47a355fde9ebc05f",
  };
  function save(position: number, report: unknown, overrides = {}) {
    const dir = mkdtempSync(join(batch, "run-"));
    const record = {
      position,
      attempt_id: randomUUID(),
      suite_revision: plan.suite_revision,
      experiment_id: plan.experiment_id,
      planned: plan.runs[position - 1],
      duration_ms: 123,
      model_revision: "mock-v1",
      configuration: "mock-v1",
      temperature: null,
      report,
      outcome: "pass",
      prompt: secret,
      ...overrides,
    };
    writeFileSync(join(dir, "run.json"), JSON.stringify(record));
    return { ...record, dir };
  }
  return { root, batch, reviewed, save, plan };
}

test("report output names the experiment and rejects drift before writing", (t) => {
  const { root, batch } = fixture(t, models);
  const target = join(root, "result");
  writeReport([root, batch, target, models]);
  assert.match(
    readFileSync(join(target, "report.md"), "utf8"),
    /order-cancellation-model-comparison/,
  );
  assert.deepEqual(
    JSON.parse(readFileSync(join(target, "report.json"), "utf8")),
    replay(loadSuite(root), batch, models),
  );
  const file = join(root, `experiments/${models}.yaml`);
  writeFileSync(
    file,
    readFileSync(file, "utf8").replace(
      "baseline, comparison",
      "comparison, baseline",
    ),
  );
  assert.throws(() => writeReport([root, batch, target + "2", models]));
  assert.throws(() => statSync(target + "2"), { code: "ENOENT" });
});

test("standalone success requires consistent evidence and a possible stop", (t) => {
  const { batch, reviewed, save } = fixture(t, smoke);
  save(1, {
    initial,
    steps: [{ action: "cancel-target", state: cancelled }],
    stop: "finish",
  });
  const report = replay(reviewed, batch, smoke);
  const slot = report.slots[0];
  for (const change of [
    ...[
      "provider-error",
      "time-limit",
      "browser-error",
      "invalid-response",
      "invalid-usage",
      "step-limit",
    ].map((stop) => ({ stop })),
    { step_count: 0, evidence_refs: slot.evidence_refs.slice(0, 1) },
    {
      step_count: 11,
      evidence_refs: Array.from({ length: 12 }, (_, i) =>
        i ? `${slot.run_id}-step-${i}` : `${slot.run_id}-initial`,
      ),
    },
  ])
    assert.throws(() =>
      validateReport({ ...report, slots: [{ ...slot, ...change }] }),
    );
  assert.throws(() => validateReport({ ...report, provider: "ollama" }));
  const { provider, ...unlabeled } = report;
  assert.equal(provider, "mock");
  assert.throws(() => validateReport(unlabeled));
});

test("a completed last step consumes the budget before a finish decision", () => {
  const { report } = example();
  const slot = report.slots[0];
  slot.step_count = 20;
  slot.evidence_refs.push(
    ...Array.from({ length: 19 }, (_, i) => `${slot.run_id}-step-${i + 2}`),
  );
  assert.throws(() => validateReport(report));
  slot.stop = "step-limit";
  validateReport(report);
});

test("provider faults require complete observations; browser reads can be interrupted", () => {
  const { report } = example("a", "infrastructure_failure");
  const slot = report.slots[0];
  slot.evidence_refs = [];
  report.overall.missing_observations.numerator = 1;
  report.groups[0].metrics.missing_observations.numerator = 1;
  assert.throws(() => validateReport(report));
  slot.stop = "browser-error";
  assert.throws(() => validateReport(report));
  slot.evidence_refs.push(`${slot.run_id}-initial`);
  validateReport(report);
  slot.stop = "provider-error";
  assert.throws(() => validateReport(report));
});

test("an unverified trace can lack all references but only interrupted reads can be partial", () => {
  const { report } = example("a", "unverified");
  const slot = report.slots[0];
  slot.evidence_refs.pop();
  report.overall.missing_observations.numerator = 1;
  report.groups[0].metrics.missing_observations.numerator = 1;
  for (const stop of ["provider-error", "finish", "invalid-usage", "blocked"]) {
    slot.stop = stop;
    assert.throws(() => validateReport(report));
  }
  slot.stop = "time-limit";
  validateReport(report);
  slot.evidence_refs = [];
  slot.stop = "finish";
  validateReport(report);
});

test("selected plans retain every slot and reject cross-plan replay", (t) => {
  for (const [id, count] of [
    [smoke, 1],
    [models, 4],
    [personas, 4],
  ] as const) {
    const { batch, reviewed, save } = fixture(t, id);
    save(count, {
      initial,
      steps: [{ action: "cancel-target", state: cancelled }],
      stop: "blocked",
    });
    const report = replay(reviewed, batch, id);
    assert.equal(report.experiment_id, id);
    assert.deepEqual(report.overall.success, {
      numerator: 1,
      denominator: count,
    });
    assert.equal(report.overall.missing_observations.numerator, count - 1);
    assert.equal(report.slots[count - 1].outcome, "pass");
    assert.equal(report.groups.length, count === 1 ? 1 : 2);
    assert.deepEqual(
      validateReport(JSON.parse(JSON.stringify(report))),
      report,
    );
    assert.throws(() => replay(reviewed, batch));
    assert.throws(() =>
      replay(reviewed, batch, id === models ? personas : models),
    );
    assert.throws(() =>
      validateReport({
        ...report,
        experiment_id: id === models ? personas : models,
      }),
    );
  }
});

test("saved replay counts task success independently of tester friction and retains missing slots", (t) => {
  const { batch, reviewed, save, plan } = fixture(t);
  save(5, { steps: [], stop: "browser-error" });
  save(4, { initial, steps: [{ action: "reload" }], stop: "finish" });
  save(3, {
    initial: { blocker: "sign-in-required" },
    steps: [],
    stop: "blocked",
  });
  save(2, { initial, steps: [], stop: "finish", outcome: "pass" });
  const first = save(1, {
    initial,
    steps: [{ action: "cancel-target", state: cancelled }],
    stop: "blocked",
    text: secret,
  });
  const report = replay(reviewed, batch);
  assert.equal(report.version, 1);
  assert.equal(report.provider, "mock");
  assert.equal(report.slots.length, 12);
  assert.deepEqual(
    report.slots.map((s) => s.outcome),
    [
      "pass",
      "failure",
      "blocked",
      "unverified",
      "infrastructure_failure",
      ...Array(7).fill("absent"),
    ],
  );
  assert.equal(report.slots[0].attempt_id, first.attempt_id);
  assert.equal(report.slots[0].duration_ms, 123);
  assert.equal(report.slots[0].stop, "blocked");
  assert.deepEqual(report.slots[0].evidence_refs, [
    `${plan.suite_revision}-1-initial`,
    `${plan.suite_revision}-1-step-1`,
  ]);
  assert.deepEqual(report.overall, {
    success: { numerator: 1, denominator: 12 },
    friction: { numerator: 2, denominator: 12 },
    blockers: { numerator: 1, denominator: 12 },
    infrastructure_failures: { numerator: 1, denominator: 12 },
    missing_observations: { numerator: 9, denominator: 12 },
  });
  assert.equal(report.groups.length, 6);
  assert.deepEqual(report.groups[0].metrics.success, {
    numerator: 1,
    denominator: 2,
  });
  assert.equal(report.groups[0].metrics.friction.numerator, 1);
  assert.doesNotMatch(JSON.stringify(report), /CANARY|prompt|https/);
  validateReport(JSON.parse(JSON.stringify(report)));
  for (const change of [
    { version: 2 },
    { prompt: secret },
    { groups: [] },
    { slots: report.slots.slice(1) },
  ])
    assert.throws(() => validateReport({ ...report, ...change }));
  for (const change of [
    { outcome: secret },
    { stop: secret },
    { evidence_refs: [secret] },
    { duration_ms: -1 },
    { attempt_id: secret },
    { model: secret },
  ])
    assert.throws(() =>
      validateReport({
        ...report,
        slots: [{ ...report.slots[0], ...change }, ...report.slots.slice(1)],
      }),
    );
  report.overall.success.numerator = 2;
  assert.throws(() => validateReport(report));
});

test("rejects stale, duplicate, malformed or mixed attempts", (t) => {
  const { batch, reviewed, save, plan } = fixture(t);
  const first = save(1, { initial, steps: [], stop: "finish" });
  for (const change of [
    { position: 1, planned: first.planned },
    { attempt_id: first.attempt_id },
    { position: "2" },
    { suite_revision: "old" },
    { experiment_id: "search" },
    { planned: { ...plan.runs[1], run_id: first.planned.run_id } },
    { planned: { ...plan.runs[1], model: "comparison" } },
    { attempt_id: secret },
    { duration_ms: -1 },
    {
      model_revision: "a".repeat(40),
      temperature: 0,
      configuration: "llama-v1-t0",
    },
    { report: null },
    { report: { stop: secret, steps: [] } },
    { report: { stop: "finish", steps: Array(21).fill(null) } },
  ]) {
    const attempt = save(2, { initial, steps: [], stop: "finish" }, change);
    assert.throws(() => replay(reviewed, batch));
    rmSync(attempt.dir, { recursive: true });
  }
});

test("replay binds both temperature slots to one provider even at the same revision", (t) => {
  const { batch, reviewed, save } = fixture(t);
  const trace = { initial, steps: [], stop: "finish" };
  const model_revision = "a".repeat(64);
  save(1, trace, {
    model_revision,
    temperature: 0,
    configuration: "ollama-v1-t0",
  });
  assert.equal(replay(reviewed, batch).provider, "ollama");
  for (const configuration of [
    "llama-v1-t0.6",
    "ollama-v1-t0",
    "other-v1-t0.6",
  ]) {
    const { dir } = save(3, trace, {
      model_revision,
      temperature: 0.6,
      configuration,
    });
    assert.throws(() => replay(reviewed, batch));
    rmSync(dir, { recursive: true });
  }
  save(3, trace, {
    model_revision,
    temperature: 0.6,
    configuration: "ollama-v1-t0.6",
  });
  const report = replay(reviewed, batch);
  assert.throws(() => validateReport({ ...report, provider: secret }));
});

test("replay labels both revised providers and rejects mixed instruction revisions or malformed identities", (t) => {
  for (const provider of ["llama", "ollama"]) {
    const { batch, reviewed, save } = fixture(t, models);
    const trace = { initial, steps: [], stop: "finish" };
    const model_revision = "a".repeat(64);
    save(1, trace, {
      model_revision,
      temperature: 0,
      configuration: `${provider}-v2-t0`,
    });
    const report = replay(reviewed, batch, models);
    assert.equal(report.provider, `${provider}-v2`);
    assert.deepEqual(
      validateReport(JSON.parse(JSON.stringify(report))),
      report,
    );
    for (const label of [
      `${provider}-v1`,
      `${provider}-v3`,
      "mock-v2",
      `${provider}-v2-t0`,
    ])
      assert.throws(() => validateReport({ ...report, provider: label }));
    for (const configuration of [
      `${provider}-v1-t0.6`,
      `${provider === "llama" ? "ollama" : "llama"}-v2-t0.6`,
      `${provider}-v3-t0.6`,
      `${provider}-v02-t0.6`,
      `${provider}-v2-t0.60`,
      `${provider}-v2-t0.7`,
      `${provider}-v2-t0.6\n`,
    ]) {
      const { dir } = save(3, trace, {
        model_revision,
        temperature: 0.6,
        configuration,
      });
      assert.throws(() => replay(reviewed, batch, models));
      rmSync(dir, { recursive: true });
    }
    save(3, trace, {
      model_revision,
      temperature: 0.6,
      configuration: `${provider}-v2-t0.6`,
    });
    const complete = replay(reviewed, batch, models);
    assert.equal(complete.provider, report.provider);
    assert.equal(complete.slots.filter((slot) => slot.attempt_id).length, 2);
  }
});

test("command binds the selected assertion digest, writes deterministic private reports and refuses overwrite", (t) => {
  const { root, batch, save } = fixture(t);
  save(
    1,
    {
      initial,
      steps: [{ action: "cancel-target", state: cancelled }],
      stop: "blocked",
    },
    {
      model_revision: "b".repeat(64),
      configuration: "llama-v1-t0.2",
      temperature: 0.2,
    },
  );
  const run = (name: string) =>
    spawnSync(
      process.execPath,
      ["src/report.ts", root, batch, join(root, name)],
      { encoding: "utf8" },
    );
  const first = run("first");
  assert.equal(first.status, 0);
  assert.equal(first.stdout + first.stderr, "");
  assert.equal(run("second").status, 0);
  const duplicate = run("first");
  assert.equal(duplicate.status, 1);
  assert.equal(duplicate.stdout + duplicate.stderr, "Report failed\n");
  for (const name of ["", "report.json", "report.md"]) {
    const path = join(root, "first", name);
    assert.equal(statSync(path).mode & 0o077, 0);
    if (!name) continue;
    const text = readFileSync(path, "utf8");
    assert.equal(text, readFileSync(join(root, "second", name), "utf8"));
    assert.match(text, /llama/);
    assert.doesNotMatch(text, /CANARY|https|llama-v1|Private|tmp/);
    if (name.endsWith("json"))
      assert.equal(JSON.parse(text).slots[0].outcome, "unverified");
    else {
      assert.match(
        text,
        /Overall \| 0\/12 \| 1\/12 \| 0\/12 \| 0\/12 \| 11\/12/,
      );
      assert.match(text, /novice-shopper.*baseline.*unverified.*blocked/);
    }
  }
});

test("interrupted final captures count as missing despite earlier evidence", (t) => {
  const { reviewed, batch, save } = fixture(t);
  const empty = replay(reviewed, batch);
  assert.equal(empty.overall.missing_observations.numerator, 12);
  save(1, {
    initial,
    steps: [{ action: "reload", state: null }],
    stop: "time-limit",
  });
  const report = replay(reviewed, batch);
  assert.equal(report.slots[0].evidence_refs.length, 1);
  assert.equal(report.overall.missing_observations.numerator, 12);
});

test("rejects links and oversized traces", (t) => {
  const { root, reviewed, batch, save } = fixture(t);
  const { dir } = save(1, { steps: [], stop: "browser-error" });
  symlinkSync(batch, join(root, "link"));
  assert.throws(() => replay(reviewed, join(root, "link")));
  const file = join(dir, "run.json");
  const payload = readFileSync(file);
  writeFileSync(file, Buffer.concat([payload, Buffer.alloc(65536, 32)]));
  assert.throws(() => replay(reviewed, batch));
  rmSync(file);
  writeFileSync(join(root, "original"), payload);
  symlinkSync(join(root, "original"), file);
  assert.throws(() => replay(reviewed, batch));
});
