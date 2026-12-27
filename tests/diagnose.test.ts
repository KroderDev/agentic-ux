import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { diagnose } from "../src/diagnose.ts";
import { loadSuite } from "../src/suite.ts";
import { addPlans, models, personas, smoke } from "./cancellation.ts";
import { writeSuite } from "./suite.ts";

const full = "order-cancellation";
const canary = "PRIVATE-CANARY https://example.invalid Authorization";
const initial = { target: "pending", other: "pending" };
const cancelled = { target: "cancelled", other: "pending" };
const signIn = { blocker: "sign-in-required" };
const cancel = { action: "cancel-target", state: cancelled };
const reload = { action: "reload", state: cancelled };
const absent = { stop: null, outcome: "absent", initial: null, steps: [] };

const reviewedAssertions = `version: 1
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
`;

function fixture(t: TestContext, id = full, assertions = reviewedAssertions) {
  const root = mkdtempSync(join(tmpdir(), "diagnose-canary-"));
  t.after(() => rmSync(root, { recursive: true }));
  writeSuite(root);
  writeFileSync(join(root, "assertions/cancel-order.yaml"), assertions);
  writeFileSync(
    join(root, "scenarios/cancel-order.md"),
    `---\nversion: 1\nid: cancel-order\n---\n# Shop\n## Objective\n${canary}\n## Starting point\nHome\n## Preconditions\nGuest\n## Constraints\nNone\n`,
  );
  for (const persona of [
    "novice-shopper",
    "experienced-shopper",
    "exploratory-shopper",
  ])
    writeFileSync(
      join(root, `personas/${persona}.md`),
      `---\nversion: 1\nid: ${persona}\n---\n# Shopper\n## Experience\nSome\n## Expectations\nFast\n## Behavior\nBrowse\n`,
    );
  writeFileSync(
    join(root, `experiments/${full}.yaml`),
    `version: 1
id: ${full}
scenario_ids: [cancel-order]
persona_ids: [novice-shopper, experienced-shopper, exploratory-shopper]
models: [baseline, comparison]
repetitions: 2
budget: {max_steps: 20, timeout_seconds: 180}
`,
  );
  addPlans(root);
  const plan = loadSuite(root).plan(id);
  const batch = join(root, "batch");
  mkdirSync(batch);
  function save(position: number, report: unknown, change = {}) {
    const dir = mkdtempSync(join(batch, "run-"));
    const file = join(dir, "run.json");
    writeFileSync(
      file,
      JSON.stringify({
        position,
        attempt_id: randomUUID(),
        experiment_id: id,
        suite_revision: plan.suite_revision,
        planned: plan.runs[position - 1],
        duration_ms: 123,
        model_revision: "mock-v1",
        configuration: "mock-v1",
        temperature: null,
        outcome: "pass",
        report,
        prompt: canary,
        ...change,
      }),
    );
    return { dir, file };
  }
  return { args: [root, id, batch], root, batch, plan, save };
}

test("diagnosis separates declared stops from replayed outcomes in plan order", (t) => {
  const { args, plan, save } = fixture(t);
  save(4, { initial: signIn, steps: [], stop: "blocked" });
  save(3, { initial: signIn, steps: [], stop: "finish" });
  save(2, { initial, steps: [], stop: "finish", outcome: "pass" });
  save(1, {
    initial,
    steps: [cancel, { ...reload, debug: canary }],
    stop: "blocked",
    outcome: "failure",
    text: canary,
  });

  assert.deepEqual(diagnose(args), {
    version: 1,
    experiment_id: full,
    suite_revision: plan.suite_revision,
    summary: {
      planned: 12,
      pass: 1,
      failure: 1,
      blocked: 2,
      infrastructure_failure: 0,
      unverified: 0,
      absent: 8,
      observed_sign_in: 2,
      blocked_after_pass: 1,
      finish_without_success: 2,
      pass_after_reload: 1,
      missing_observations: 8,
    },
    slots: [
      {
        stop: "blocked",
        outcome: "pass",
        initial: "neither",
        steps: [
          { action: "cancel-target", state: "target-only" },
          { action: "reload", state: "target-only" },
        ],
      },
      { stop: "finish", outcome: "failure", initial: "neither", steps: [] },
      {
        stop: "finish",
        outcome: "blocked",
        initial: "sign-in-required",
        steps: [],
      },
      {
        stop: "blocked",
        outcome: "blocked",
        initial: "sign-in-required",
        steps: [],
      },
      ...Array(8).fill(absent),
    ],
  });
});

function command(args: string[]) {
  return spawnSync(
    process.execPath,
    [join(import.meta.dirname, "../src/diagnose.ts"), ...args],
    { encoding: "utf8" },
  );
}

test("the command preserves observations without authorizing an unreviewed verdict", (t) => {
  const { args, save, plan } = fixture(t, full, reviewedAssertions + "\n");
  save(1, { initial, steps: [cancel, reload], stop: "finish" });
  save(2, { initial: signIn, steps: [], stop: "finish" });
  save(3, {
    initial: { ...initial, private: canary },
    steps: [{ action: "reload", state: { blocker: canary } }],
    stop: "finish",
  });
  const output = command(args);
  assert.equal(output.status, 0);
  assert.equal(output.stderr, "");
  const expected = {
    version: 1,
    experiment_id: full,
    suite_revision: plan.suite_revision,
    summary: {
      planned: 12,
      pass: 0,
      failure: 0,
      blocked: 0,
      infrastructure_failure: 0,
      unverified: 3,
      absent: 9,
      observed_sign_in: 1,
      blocked_after_pass: 0,
      finish_without_success: 0,
      pass_after_reload: 0,
      missing_observations: 10,
    },
    slots: [
      {
        stop: "finish",
        outcome: "unverified",
        initial: "neither",
        steps: [
          { action: "cancel-target", state: "target-only" },
          { action: "reload", state: "target-only" },
        ],
      },
      {
        stop: "finish",
        outcome: "unverified",
        initial: "sign-in-required",
        steps: [],
      },
      {
        stop: "finish",
        outcome: "unverified",
        initial: null,
        steps: [{ action: "reload", state: null }],
      },
      ...Array(9).fill(absent),
    ],
  };
  assert.deepEqual(JSON.parse(output.stdout), expected);
  assert.equal(output.stdout, command(args).stdout);
  const invalid = command([...args, canary]);
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, "Diagnosis failed\n");
  assert.equal(invalid.stdout, "");
});

test("only a matching final reload confirms an observed cancellation", (t) => {
  const { args, save } = fixture(t);
  save(1, { initial, steps: [cancel, reload], stop: "finish" });
  save(2, {
    initial,
    steps: [cancel, reload, { action: "reload", state: initial }, cancel],
    stop: "finish",
  });
  save(3, {
    initial,
    steps: [{ action: "cancel-target", state: initial }, reload],
    stop: "finish",
  });
  save(4, {
    initial,
    steps: [{ action: "reload", state: initial }, cancel],
    stop: "finish",
  });
  save(5, {
    initial,
    steps: [
      cancel,
      { action: "reload", state: initial },
      { action: "cancel-target", state: initial },
      reload,
    ],
    stop: "finish",
  });
  const { summary } = diagnose(args);
  assert.equal(summary.pass, 5);
  assert.equal(summary.pass_after_reload, 1);
});

test("partial reads preserve validated preceding observations on browser errors and deadlines", (t) => {
  const { args, save } = fixture(t);
  const interruptedReload = { action: "reload", state: null };
  save(1, {
    initial,
    steps: [cancel, reload, interruptedReload],
    stop: "browser-error",
  });
  save(2, { initial, steps: [interruptedReload], stop: "time-limit" });
  save(3, { steps: [], stop: "browser-error" });
  save(4, { initial, steps: [], stop: "provider-error" });
  save(5, {
    initial,
    steps: [{ action: canary, state: cancelled }],
    stop: "finish",
  });
  save(6, {
    initial,
    steps: [
      cancel,
      { action: "reload", state: { ...cancelled, private: canary } },
    ],
    stop: "finish",
  });
  const { summary, slots } = diagnose(args);
  assert.deepEqual(slots, [
    {
      stop: "browser-error",
      outcome: "infrastructure_failure",
      initial: "neither",
      steps: [
        { action: "cancel-target", state: "target-only" },
        { action: "reload", state: "target-only" },
        interruptedReload,
      ],
    },
    {
      stop: "time-limit",
      outcome: "unverified",
      initial: "neither",
      steps: [interruptedReload],
    },
    {
      stop: "browser-error",
      outcome: "infrastructure_failure",
      initial: null,
      steps: [],
    },
    {
      stop: "provider-error",
      outcome: "infrastructure_failure",
      initial: "neither",
      steps: [],
    },
    { stop: "finish", outcome: "unverified", initial: "neither", steps: [] },
    {
      stop: "finish",
      outcome: "unverified",
      initial: "neither",
      steps: [
        { action: "cancel-target", state: "target-only" },
        interruptedReload,
      ],
    },
    ...Array(6).fill(absent),
  ]);
  assert.equal(summary.missing_observations, 11);
  assert.equal(summary.infrastructure_failure, 3);
  assert.equal(summary.unverified, 3);
  assert.equal(summary.pass_after_reload, 0);
  assert.equal(summary.finish_without_success, 0);
});

test("comparison batches retain the remaining order and blocker labels", (t) => {
  for (const id of [models, personas]) {
    const { args, save } = fixture(t, id);
    save(1, {
      initial,
      steps: [
        { action: "reload", state: { target: "pending", other: "cancelled" } },
      ],
      stop: "finish",
    });
    save(3, {
      initial,
      steps: [
        {
          action: "cancel-target",
          state: { target: "cancelled", other: "cancelled" },
        },
      ],
      stop: "finish",
    });
    save(4, {
      initial: { blocker: "ambiguous-orders" },
      steps: [{ action: "reload", state: { blocker: "unrecognized-ui" } }],
      stop: "blocked",
    });
    const result = diagnose(args);
    assert.equal(result.experiment_id, id);
    assert.deepEqual(result.slots, [
      {
        stop: "finish",
        outcome: "failure",
        initial: "neither",
        steps: [{ action: "reload", state: "other-only" }],
      },
      absent,
      {
        stop: "finish",
        outcome: "failure",
        initial: "neither",
        steps: [{ action: "cancel-target", state: "both" }],
      },
      {
        stop: "blocked",
        outcome: "unverified",
        initial: "ambiguous-orders",
        steps: [{ action: "reload", state: "unrecognized-ui" }],
      },
    ]);
    assert.equal(result.summary.planned, 4);
    assert.equal(result.summary.finish_without_success, 2);
    assert.equal(result.summary.blocked_after_pass, 0);
    assert.equal(result.summary.missing_observations, 1);
  }
});

test("a smoke batch can be empty, but mismatched, oversize or unsafe inputs fail generically", (t) => {
  const { args, batch, root, save } = fixture(t, smoke);
  const result = diagnose(args);
  assert.equal(result.summary.planned, 1);
  assert.equal(result.summary.missing_observations, 1);
  assert.deepEqual(result.slots, [absent]);

  const trace = { initial, steps: [cancel], stop: "finish" };
  const run = save(1, trace);
  assert.equal(diagnose(args).summary.pass, 1);
  const link = join(root, "linked-batch");
  symlinkSync(batch, link);
  for (const invalid of [
    [],
    [root, smoke],
    [...args, canary],
    [root, canary, batch],
    [root, models, batch],
    [root, smoke, link],
    [root, smoke, "x".repeat(4097)],
  ])
    assert.throws(() => diagnose(invalid), { message: "Diagnosis failed" });

  const extra = save(1, trace);
  assert.throws(() => diagnose(args), { message: "Diagnosis failed" });
  rmSync(extra.dir, { recursive: true });

  writeFileSync(run.file, " ".repeat(65537));
  assert.throws(() => diagnose(args), { message: "Diagnosis failed" });
  writeFileSync(run.file, canary);
  const invalid = command(args);
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr, "Diagnosis failed\n");
  assert.equal(invalid.stdout, "");
});
