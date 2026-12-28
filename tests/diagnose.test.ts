import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { diagnose } from "../src/diagnose.ts";
import { confirmCancellation, runVerifiedPilot } from "../src/pilot.ts";
import { createBrowserAdapter } from "../src/browser.ts";
import { startShop, type ShopVariant } from "../src/shop.ts";
import { runTester } from "../src/tester.ts";
import { replay, replayVerifiedBatch, validateReport } from "../src/report.ts";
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

const verified = {
  policy: "required-reload",
  confirmation: { source: "coordinator", state: cancelled },
};
const finished = {
  initial,
  steps: [cancel],
  stop: "finish",
  usage: { input: 4, output: 4 },
};

test("strict replay requires fresh persistence and keeps all observed regressions", (t) => {
  const { root, batch, save } = fixture(t);
  save(1, finished, verified);
  save(2, finished, { ...verified, confirmation: null });
  save(3, finished, {
    ...verified,
    confirmation: { source: "coordinator", state: initial },
  });
  save(4, finished, {
    ...verified,
    confirmation: { source: "coordinator", state: signIn },
  });
  save(5, finished, {
    ...verified,
    confirmation: { source: "coordinator", state: null },
  });
  save(
    6,
    { ...finished, steps: [cancel, { ...reload, state: initial }, cancel] },
    verified,
  );
  save(
    7,
    {
      ...finished,
      steps: [
        { ...reload, state: { target: "pending", other: "cancelled" } },
        { ...reload, state: initial },
        cancel,
      ],
    },
    verified,
  );
  save(
    8,
    { ...finished, stop: "provider-error" },
    { ...verified, confirmation: null },
  );
  save(
    9,
    { ...finished, steps: [cancel, reload] },
    { ...verified, confirmation: { source: "tester", step: 2 } },
  );
  save(
    10,
    {
      ...finished,
      steps: [...Array(19).fill({ ...reload, state: initial }), cancel],
      stop: "step-limit",
      usage: { input: 20, output: 20 },
    },
    { ...verified, confirmation: null },
  );
  const suite = loadSuite(root);
  const { report } = replayVerifiedBatch(suite, batch);
  assert.equal(report.version, 2);
  assert.equal(report.policy, "required-reload");
  assert.deepEqual(
    report.slots.map((s) => s.outcome),
    [
      "pass",
      "unverified",
      "failure",
      "blocked",
      "infrastructure_failure",
      "failure",
      "failure",
      "infrastructure_failure",
      "pass",
      "unverified",
      "absent",
      "absent",
    ],
  );
  assert.deepEqual(report.overall.success, { numerator: 2, denominator: 12 });
  assert.deepEqual(report.overall.missing_observations, {
    numerator: 3,
    denominator: 12,
  });
  assert.throws(() => validateReport(report));
  assert.throws(() => replay(suite, batch));
});

test("a later good reload cannot hide blocked or unavailable evidence", (t) => {
  const { root, batch, save } = fixture(t);
  for (const [i, state] of [signIn, { blocker: "unrecognized-ui" }].entries()) {
    save(
      i + 1,
      { ...finished, steps: [cancel, { ...reload, state }, reload] },
      { ...verified, confirmation: { source: "tester", step: 3 } },
    );
  }
  save(
    3,
    {
      ...finished,
      steps: [cancel, { ...reload, state: null }],
      stop: "browser-error",
    },
    { ...verified, confirmation: null },
  );
  save(4, finished, { ...verified, duration_ms: 180000 });
  const { report } = replayVerifiedBatch(loadSuite(root), batch);
  assert.deepEqual(
    report.slots.slice(0, 4).map((s) => s.outcome),
    ["blocked", "unverified", "infrastructure_failure", "unverified"],
  );
});

test("strict replay rejects partial, mixed and impossible confirmation evidence", (t) => {
  const { root, batch, save } = fixture(t);
  const suite = loadSuite(root);
  save(1, finished, verified);
  const attempt = save(2, finished, verified);
  const original = JSON.parse(readFileSync(attempt.file, "utf8"));
  const tester = { source: "tester", step: 2 };
  const reloaded = { ...finished, steps: [cancel, reload] };
  for (const change of [
    { confirmation: undefined },
    { policy: undefined },
    { policy: undefined, confirmation: undefined },
    { confirmation: tester },
    { confirmation: {} },
    { confirmation: { source: "coordinator" } },
    { confirmation: { ...verified.confirmation, secret: canary } },
    {
      confirmation: {
        source: "coordinator",
        state: { ...cancelled, secret: canary },
      },
    },
    { confirmation: { source: "unknown", state: cancelled } },
    { report: reloaded },
    { report: reloaded, confirmation: null },
    { report: reloaded, confirmation: { ...tester, step: 1 } },
    { report: { ...finished, usage: undefined } },
    { report: { ...finished, steps: [] } },
    { report: { ...finished, stop: "browser-error" } },
    { report: { ...finished, stop: "token-limit" } },
    {
      report: {
        ...finished,
        steps: [...Array(19).fill({ ...reload, state: initial }), cancel],
        stop: "step-limit",
        usage: { input: 20, output: 20 },
      },
    },
  ]) {
    writeFileSync(attempt.file, JSON.stringify({ ...original, ...change }));
    assert.throws(() => replayVerifiedBatch(suite, batch));
  }
});

test("strict replay bounds completed decisions without counting a coordinator reload", (t) => {
  const { root, batch, save } = fixture(t);
  const suite = loadSuite(root);
  const exhausted = [...Array(19).fill({ ...reload, state: initial }), cancel];
  for (const stop of ["finish", "blocked", "step-limit"]) {
    const steps = stop === "step-limit" ? exhausted : [cancel];
    const calls = stop === "step-limit" ? 20 : 2;
    const usage = { input: 40, output: calls * 256 };
    const report = { initial, steps, stop, usage };
    const { dir, file } = save(
      1,
      report,
      stop === "step-limit" ? { ...verified, confirmation: null } : verified,
    );
    const entry = JSON.parse(readFileSync(file, "utf8"));
    assert.doesNotThrow(() => replayVerifiedBatch(suite, batch));
    entry.report.usage.output++;
    writeFileSync(file, JSON.stringify(entry));
    assert.throws(() => replayVerifiedBatch(suite, batch));
    rmSync(dir, { recursive: true });
  }
  save(
    1,
    { ...finished, stop: "token-limit", usage: { input: 7900, output: 513 } },
    { ...verified, confirmation: null },
  );
  assert.equal(
    replayVerifiedBatch(suite, batch).report.slots[0].outcome,
    "unverified",
  );
});

test("an uncharged provider fault cannot inflate output from earlier decisions", (t) => {
  const { root, batch, save } = fixture(t);
  const suite = loadSuite(root);
  for (const stop of ["provider-error", "invalid-usage"]) {
    const { file, dir } = save(
      1,
      { ...finished, stop, usage: { input: 1, output: 256 } },
      { ...verified, confirmation: null },
    );
    assert.equal(
      replayVerifiedBatch(suite, batch).report.slots[0].outcome,
      "infrastructure_failure",
    );
    const entry = JSON.parse(readFileSync(file, "utf8"));
    entry.report.usage.output++;
    writeFileSync(file, JSON.stringify(entry));
    assert.throws(() => replayVerifiedBatch(suite, batch));
    rmSync(dir, { recursive: true });
  }
});

test("strict replay requires a possible extra charge for token-limit overruns", (t) => {
  const { root, batch, save } = fixture(t);
  const suite = loadSuite(root);
  const { file } = save(
    1,
    { ...finished, steps: [cancel, reload], stop: "token-limit" },
    { ...verified, confirmation: { source: "tester", step: 2 } },
  );
  const entry = JSON.parse(readFileSync(file, "utf8"));
  function replay(input: number, output: number) {
    entry.report.usage = { input, output };
    writeFileSync(file, JSON.stringify(entry));
    return replayVerifiedBatch(suite, batch).report.slots[0].outcome;
  }
  assert.throws(() => replay(2, 513));
  assert.throws(() => replay(7999, 2));
  assert.equal(replay(2, 512), "pass");
  assert.equal(replay(7998, 2), "pass");
  assert.equal(replay(3, 513), "pass");
  assert.equal(replay(7998, 3), "pass");
});

test("v2 diagnosis projects confirmation separately in all four plans", (t) => {
  for (const id of [smoke, models, personas, full]) {
    const { args, save, plan } = fixture(t, id);
    save(1, { ...finished, stop: "blocked" }, verified);
    if (id !== smoke)
      save(
        2,
        { ...finished, steps: [cancel, reload] },
        { ...verified, confirmation: { source: "tester", step: 2 } },
      );
    const result = diagnose(args);
    assert.equal(result.version, 2);
    assert.equal(result.summary.planned, plan.runs.length);
    assert.equal(result.summary.blocked_after_pass, 1);
    assert.equal(result.summary.pass_after_reload, id === smoke ? 0 : 1);
    assert.deepEqual(result.slots[0], {
      stop: "blocked",
      outcome: "pass",
      initial: "neither",
      steps: [{ action: "cancel-target", state: "target-only" }],
      confirmation: { source: "coordinator", state: "target-only" },
    });
    if (id !== smoke) {
      assert.deepEqual(result.slots[1], {
        stop: "finish",
        outcome: "pass",
        initial: "neither",
        steps: [
          { action: "cancel-target", state: "target-only" },
          { action: "reload", state: "target-only" },
        ],
        confirmation: { source: "tester", state: "target-only" },
      });
      assert.deepEqual(result.slots[2], { ...absent, confirmation: null });
    }
    assert.ok(!JSON.stringify(result).includes(canary));
  }
});

test("confirmation respects budgets, faults and unavailable browser reads", async () => {
  let calls = 0;
  const ui = {
    click: async () => {},
    reload: async () => {
      calls++;
    },
    read: async (): Promise<string> => {
      throw Error(canary);
    },
  };
  const report = {
    initial: { target: "pending", other: "pending" },
    steps: [
      {
        action: "cancel-target",
        state: { target: "cancelled", other: "pending" },
      },
    ],
    usage: { input: 2, output: 2 },
    stop: "finish",
  } as const;
  const trace = { ...report, steps: [...report.steps] };
  const end = performance.now() + 5000;
  for (const stop of [
    "time-limit",
    "token-limit",
    "step-limit",
    "provider-error",
    "browser-error",
    "invalid-response",
    "invalid-usage",
  ])
    assert.equal(
      await confirmCancellation(ui, { ...trace, stop }, 10, end),
      null,
    );
  assert.equal(await confirmCancellation(ui, trace, 1, end), null);
  assert.equal(await confirmCancellation(ui, trace, 10, 0), null);
  assert.equal(calls, 0);
  const fault = { source: "coordinator", state: null };
  assert.deepEqual(await confirmCancellation(ui, trace, 10, end), fault);
  const hang = () => new Promise<never>(() => {});
  for (const override of [{ reload: hang }, { read: hang }])
    assert.deepEqual(
      await confirmCancellation(
        { ...ui, ...override },
        trace,
        10,
        performance.now() + 50,
      ),
      fault,
    );
});

test("coordinator checks persistence in overlapping isolated shop sessions", async (t) => {
  const { root, save, args } = fixture(t);
  const brief = loadSuite(root).brief("cancel-order", "novice-shopper");
  const shop = await startShop();
  t.after(() => shop.close());
  const browser = createBrowserAdapter({
    origin: shop.origin,
    artifactRoot: root,
    concurrency: 2,
  });
  const run = (variant: ShopVariant) =>
    shop.withSession(variant, (session) =>
      browser(session, async ({ ui }) => {
        const report = await runTester(
          ui,
          brief,
          async ({ history }) => ({
            decision: { action: history.length ? "finish" : "cancel-target" },
            usage: { input: 1, output: 1 },
          }),
          { maxSteps: 10, maxTokens: 8000, timeoutMs: 15000 },
        );
        const confirmation = await confirmCancellation(
          ui,
          report,
          10,
          performance.now() + 5000,
        );
        assert.equal(report.steps.length, 1);
        assert.deepEqual(report.usage, { input: 2, output: 2 });
        return { report, confirmation };
      }),
    );
  const [good, reverted] = await Promise.all([
    run("correct"),
    run("non-persistent"),
  ]);
  assert.deepEqual(good.confirmation, {
    source: "coordinator",
    state: cancelled,
  });
  assert.deepEqual(reverted.confirmation, {
    source: "coordinator",
    state: initial,
  });
  const wrong = await run("wrong-order");
  assert.equal(wrong.confirmation, null);
  assert.equal(wrong.report.steps[0].state?.other, "cancelled");
  for (const [index, { report, confirmation }] of [
    good,
    reverted,
    wrong,
  ].entries())
    save(index + 1, report, { policy: "required-reload", confirmation });
  assert.deepEqual(
    diagnose(args)
      .slots.slice(0, 3)
      .map((s) => s.outcome),
    ["pass", "failure", "failure"],
  );
});

test("verified pilot references the tester reload without extending its trace", async (t) => {
  const { root } = fixture(t, smoke);
  const output = join(root, "verified");
  await runVerifiedPilot(["mock", root, output, smoke], {});
  const raw = readFileSync(
    join(output, readdirSync(output)[0], "run.json"),
    "utf8",
  );
  assert.ok(!raw.includes(canary));
  const entry = JSON.parse(raw);
  assert.equal(diagnose([root, smoke, output]).summary.pass, 1);
  assert.equal(entry.policy, "required-reload");
  assert.deepEqual(entry.confirmation, { source: "tester", step: 2 });
  assert.deepEqual(entry.report, {
    initial,
    steps: [cancel, reload],
    stop: "finish",
    usage: { input: 3, output: 3 },
  });
});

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
