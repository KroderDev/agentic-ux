import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { findingsMarkdown, rankedFindings } from "../src/findings.ts";
import { loadSuite } from "../src/suite.ts";
import { addPlans, models, smoke } from "./cancellation.ts";

const initial = { target: "pending", other: "pending" };
const cancel = {
  action: "cancel-target",
  state: { ...initial, target: "cancelled" },
};
const reload = { ...cancel, action: "reload" };
const trace = {
  initial,
  steps: [cancel, reload],
  stop: "finish",
  usage: { input: 10, output: 10 },
};
const tester = { source: "tester", step: 2 };

function fixture(t: TestContext, id = models) {
  const root = mkdtempSync(join(tmpdir(), "private-findings-"));
  t.after(() => rmSync(root, { recursive: true }));
  cpSync(
    join(import.meta.dirname, "../skills/agentic-ux-run/examples/cancel-order"),
    root,
    { recursive: true },
  );
  addPlans(root);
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
  const plan = loadSuite(root).plan(id);
  const batch = join(root, "batch");
  mkdirSync(batch);
  function save(
    position: number,
    report = {},
    confirmation: unknown = null,
    extra = {},
  ) {
    const dir = mkdtempSync(join(batch, "run-"));
    const attempt_id = randomUUID();
    writeFileSync(
      join(dir, "run.json"),
      JSON.stringify({
        position,
        attempt_id,
        experiment_id: id,
        suite_revision: plan.suite_revision,
        planned: plan.runs[position - 1],
        duration_ms: 123,
        model_revision: "mock-v1",
        configuration: "mock-v1",
        temperature: null,
        policy: "required-reload",
        confirmation,
        report: { ...trace, ...report },
        ...extra,
      }),
    );
    return attempt_id;
  }
  return { args: [root, id, batch], plan, save };
}

test("a verified mock smoke pass has no findings", (t) => {
  const { args, plan, save } = fixture(t, smoke);
  save(1, {}, tester);
  assert.deepEqual(rankedFindings(args), {
    version: 1,
    experiment_id: smoke,
    suite_revision: plan.suite_revision,
    planned: 1,
    findings: [],
  });
});

test("empty, immediate and mixed policies fail without exposing input", (t) => {
  const { args, save } = fixture(t);
  const rejected = () =>
    assert.throws(() => rankedFindings(args), { message: "Findings failed" });
  rejected();
  save(1, {}, null, { policy: undefined, confirmation: undefined });
  rejected();
  save(2, {}, tester);
  rejected();
});

test("earlier damage survives retries and delayed cancellation, with one witness per slot", (t) => {
  const { args, save } = fixture(t);
  const pending = { ...reload, state: initial };
  const wrong = { ...reload, state: { ...initial, other: "cancelled" } };
  save(4, { steps: [cancel] }, { source: "coordinator", state: initial });
  save(
    3,
    { steps: [cancel, pending, cancel, reload] },
    { source: "tester", step: 4 },
  );
  save(2, { steps: [{ ...cancel, state: initial }, reload, pending] });
  save(
    1,
    { steps: [wrong, wrong, pending, cancel, reload] },
    { source: "tester", step: 5 },
  );
  const [first, second] = rankedFindings(args).findings;
  assert.equal(first.category, "wrong_order");
  assert.equal(first.severity, "critical");
  assert.equal(first.confidence, "medium");
  assert.deepEqual(first.evidence, [
    { position: 1, outcome: "failure", observations: ["initial", "action 1"] },
  ]);
  assert.equal(second.category, "reversion");
  assert.equal(second.count, 3);
  assert.equal(second.denominator, 4);
  assert.equal(second.confidence, "high");
  assert.deepEqual(second.evidence, [
    { position: 2, outcome: "failure", observations: ["action 2", "action 3"] },
    { position: 3, outcome: "failure", observations: ["action 1", "action 2"] },
    {
      position: 4,
      outcome: "failure",
      observations: ["action 1", "coordinator confirmation"],
    },
  ]);
});

test("a blocked finish cites sign-in even when a later reload shows wrong-order damage", (t) => {
  const { args, save } = fixture(t, smoke);
  save(1, {
    steps: [
      { ...reload, state: { blocker: "sign-in-required" } },
      { ...reload, state: { ...initial, other: "cancelled" } },
    ],
  });
  const { findings } = rankedFindings(args);
  assert.deepEqual(
    findings.find((f) => f.category === "finish_without_success")?.evidence,
    [{ position: 1, outcome: "blocked", observations: ["action 1"] }],
  );
  assert.deepEqual(findings[0].evidence, [
    { position: 1, outcome: "blocked", observations: ["initial", "action 2"] },
  ]);
});

test("sign-in evidence distinguishes blocked slots from faults and inconclusive reads", (t) => {
  const { args, save } = fixture(t);
  const signIn = { ...reload, state: { blocker: "sign-in-required" } };
  save(3, {
    steps: [signIn, { ...reload, state: { blocker: "ambiguous-orders" } }],
  });
  save(2, {
    steps: [signIn, { ...reload, state: null }],
    stop: "browser-error",
  });
  save(1, { steps: [signIn], stop: "blocked" });
  const result = rankedFindings(args);
  const finding = result.findings.find((f) => f.category === "sign_in")!;
  assert.equal(finding.count, 3);
  assert.equal(finding.denominator, 4);
  assert.deepEqual(
    finding.evidence.map((e) => e.outcome),
    ["blocked", "infrastructure_failure", "unverified"],
  );
  const markdown = findingsMarkdown(result);
  assert.match(markdown, /Slot 1: action 1 · Outcome: blocked/);
  assert.match(markdown, /Slot 2: action 1 · Outcome: infrastructure_failure/);
  assert.match(markdown, /Slot 3: action 1 · Outcome: unverified/);
});

test("rank distinguishes ordinary failures, sign-in views and tester stop discrepancies", (t) => {
  const { args, save } = fixture(t);
  const signIn = { blocker: "sign-in-required" };
  save(4, { steps: [cancel] }, { source: "coordinator", state: signIn });
  save(3, { initial: signIn, steps: [], stop: "blocked" });
  save(2, { stop: "blocked" }, tester);
  save(1, { steps: [] });
  const { findings } = rankedFindings(args);
  assert.deepEqual(
    findings.map(({ category, confidence, count }) => [
      category,
      confidence,
      count,
    ]),
    [
      ["failure", "medium", 1],
      ["sign_in", "high", 2],
      ["finish_without_success", "high", 2],
      ["blocked_after_pass", "medium", 1],
    ],
  );
  assert.deepEqual(findings[1].evidence, [
    { position: 3, outcome: "blocked", observations: ["initial"] },
    {
      position: 4,
      outcome: "blocked",
      observations: ["coordinator confirmation"],
    },
  ]);
});

test("absences, unverified results and read faults cannot corroborate a failure or imply premature finish", (t) => {
  const { args, save } = fixture(t, "order-cancellation");
  save(1, { steps: [] });
  save(2, { steps: [cancel] });
  save(3, { steps: [cancel] }, { source: "coordinator", state: null });
  save(4, {
    steps: [cancel, { ...reload, state: null }],
    stop: "browser-error",
  });
  const { findings } = rankedFindings(args);
  assert.deepEqual(
    findings.map(({ category, confidence, count }) => [
      category,
      confidence,
      count,
    ]),
    [
      ["failure", "medium", 1],
      ["finish_without_success", "medium", 1],
      ["infrastructure_failure", "high", 2],
      ["absent", "low", 8],
      ["unverified", "low", 1],
    ],
  );
  assert.deepEqual(findings[2].evidence, [
    {
      position: 3,
      outcome: "infrastructure_failure",
      observations: ["coordinator confirmation"],
    },
    {
      position: 4,
      outcome: "infrastructure_failure",
      observations: ["action 2"],
    },
  ]);
  assert.equal(findings[0].denominator, 12);
});

test("a confirmed cancellation at the step limit remains a pass with a stopping finding", (t) => {
  const { args, save } = fixture(t, smoke);
  save(
    1,
    { steps: [cancel, ...Array(9).fill(reload)], stop: "step-limit" },
    { source: "tester", step: 10 },
  );
  const result = rankedFindings(args);
  assert.equal(result.findings.length, 1);
  const [finding] = result.findings;
  assert.equal(finding.category, "budget_after_pass");
  assert.equal(finding.severity, "medium");
  assert.deepEqual(finding.evidence, [
    { position: 1, outcome: "pass", observations: ["action 10"] },
  ]);
  assert.match(findingsMarkdown(result), /budget after pass/);
});

test("checkout renders repeatable private JSON and Markdown with sanitized errors", (t) => {
  const { args, save } = fixture(t);
  const canary = "PRIVATE-CANARY";
  const id = save(
    2,
    { steps: [cancel] },
    {
      source: "coordinator",
      state: { target: "cancelled", other: "cancelled" },
    },
    { prompt: canary },
  );
  const command = (...flags: string[]) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "../src/findings.ts"), ...args, ...flags],
      { encoding: "utf8" },
    );
  const result = rankedFindings(args);
  const json = command();
  assert.equal(json.status, 0);
  assert.equal(json.stdout, JSON.stringify(result) + "\n");
  assert.equal(command().stdout, json.stdout);
  const markdown = command("--markdown");
  assert.equal(markdown.status, 0);
  assert.equal(markdown.stdout, findingsMarkdown(result) + "\n");
  assert.match(markdown.stdout, /wrong order/i);
  assert.match(markdown.stdout, /1\/4/);
  assert.match(markdown.stdout, /slot 2: action 1 → coordinator confirmation/i);
  for (const forbidden of [id, canary, args[0], "mock-v1"])
    assert.ok(!(json.stdout + markdown.stdout).includes(forbidden));
  const invalid = command(canary);
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.equal(invalid.stderr, "Findings failed\n");
});
