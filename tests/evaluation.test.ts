import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createBrowserAdapter } from "../src/browser.ts";
import { validateResult } from "../src/contracts.ts";
import { evaluateScripted, evaluateTester } from "../src/evaluation.ts";
import { runScripted } from "../src/scripted.ts";
import { startShop } from "../src/shop.ts";
import { loadSuite } from "../src/suite.ts";
import { runTester } from "../src/tester.ts";
import { writeSuite } from "./suite.ts";

test("scripted artifacts grade the visible final state, including reload", async (t) => {
  const artifactRoot = await mkdtemp(join(tmpdir(), "evaluation-"));
  t.after(() => rm(artifactRoot, { recursive: true }));
  const shop = await startShop();
  t.after(shop.close);
  const browser = createBrowserAdapter({ origin: shop.origin, artifactRoot });
  for (const [variant, outcome, verdicts, stop] of [
    ["correct", "pass", ["pass", "pass"], "completed"],
    ["non-persistent", "failure", ["failure", "pass"], "completed"],
    ["wrong-order", "failure", ["failure", "failure"], "completed"],
    ["blocked", "blocked", [], "sign-in-required"],
    ["ambiguous", "unverified", [], "ambiguous-orders"],
  ] as const) {
    const run = await runScripted({ shop, browser, artifactRoot, variant });
    const path = join(run.artifactDir, "run.json");
    const artifact = JSON.parse(await readFile(path, "utf8"));
    const evaluated = evaluateScripted(run.run_id, artifact, digest);
    const result = validateResult(evaluated.result);
    assert.equal(result.outcome, outcome, variant);
    assert.equal(result.run_id, run.run_id);
    assert.equal(evaluated.stop, stop);
    assert.deepEqual(
      result.findings.map(({ verdict }) => verdict),
      verdicts,
    );
    assert.deepEqual(
      result.findings.map(({ check_id, observation_id }) => [
        check_id,
        observation_id,
      ]),
      verdicts.length
        ? [
            ["target-order-canceled", "step-3"],
            ["other-order-unchanged", "step-3"],
          ]
        : [],
    );
    for (const observation of result.observations) {
      assert.equal(observation.run_id, run.run_id);
      assert.deepEqual(
        evaluated.evidence[observation.evidence_ref],
        artifact.evidence[observation.evidence_ref],
      );
    }
    if (!verdicts.length) assert.ok(result.evidence_gap);
    if (variant === "correct") {
      const finalRef = `${run.run_id}-step-3`;
      const initialRef = `${run.run_id}-step-1`;
      const otherRun = "12345678-1234-4234-8234-123456789abc";
      const edits: ((copy: typeof artifact) => void)[] = [
        (copy) => {
          copy.result.observations[1].run_id = otherRun;
        },
        (copy) => {
          copy.result.observations.reverse();
        },
        (copy) => {
          copy.result.observations.pop();
          delete copy.evidence[finalRef];
        },
        (copy) => {
          delete copy.evidence[finalRef];
        },
        (copy) => {
          copy.evidence[finalRef].timestamp = "2000-01-01T00:00:00.000Z";
        },
        (copy) => {
          copy.evidence[finalRef].timestamp = "2020-01-01";
        },
        (copy) => {
          delete copy.evidence[finalRef].state.other;
        },
        (copy) => {
          copy.evidence[finalRef].state = { blocker: "CANARY" };
        },
        (copy) => {
          copy.result.observations[2].evidence_ref = initialRef;
        },
      ];
      for (const edit of edits) {
        const altered = structuredClone(artifact);
        edit(altered);
        const result = evaluateScripted(run.run_id, altered, digest);
        assert.equal(result.result.outcome, "unverified");
        assert.deepEqual(result.evidence, {});
      }
      assert.equal(
        evaluateScripted(otherRun, artifact, digest).result.outcome,
        "unverified",
      );
      assert.equal(
        evaluateScripted(run.run_id, artifact, undefined).result.evidence_gap,
        "Assertion set requires review",
      );
      assert.throws(
        () => evaluateScripted("CANARY", artifact, digest),
        /^Error: Expected a scripted execution ID$/,
      );
      const claims = structuredClone(artifact);
      claims.result.outcome = "failure";
      claims.result.findings = [{ prose: "CANARY" }];
      claims.result.evidence_gap = "CANARY";
      claims.variant = "wrong-order";
      claims.evidence[finalRef].prose = "CANARY";
      assert.deepEqual(evaluateScripted(run.run_id, claims, digest), evaluated);

      const command = (...args: string[]) =>
        spawnSync(
          process.execPath,
          [
            fileURLToPath(new URL("../src/evaluation.ts", import.meta.url)),
            ...args,
          ],
          { encoding: "utf8" },
        );
      const evaluatedFile = command(run.run_id, path);
      assert.equal(evaluatedFile.status, 0);
      assert.deepEqual(JSON.parse(evaluatedFile.stdout), evaluated);

      const changed = join(artifactRoot, "changed.yaml");
      await writeFile(changed, "CANARY changed assertion");
      const unreviewed = command(run.run_id, path, changed);
      assert.equal(unreviewed.status, 0);
      assert.equal(
        JSON.parse(unreviewed.stdout).result.evidence_gap,
        "Assertion set requires review",
      );
      assert.doesNotMatch(unreviewed.stdout + unreviewed.stderr, /CANARY/);

      const unreadable = command(run.run_id, join(artifactRoot, "CANARY.json"));
      assert.equal(unreadable.status, 1);
      assert.equal(
        unreadable.stderr.trim(),
        "Evaluation could not read or evaluate the selected run",
      );
    }
  }
  for (const [maxSteps, outcome] of [
    [1, "failure"],
    [2, "pass"],
  ] as const) {
    const run = await runScripted({ shop, browser, artifactRoot, maxSteps });
    const artifact = JSON.parse(
      await readFile(join(run.artifactDir, "run.json"), "utf8"),
    );
    const output = evaluateScripted(run.run_id, artifact, digest);
    assert.equal(output.stop, "step-limit");
    assert.equal(output.result.outcome, outcome);
  }
  const brokenBrowser: typeof browser = async () => {
    throw Error("CANARY");
  };
  const fault = await runScripted({
    shop,
    browser: brokenBrowser,
    artifactRoot,
  });
  const artifact = JSON.parse(
    await readFile(join(fault.artifactDir, "run.json"), "utf8"),
  );
  const output = evaluateScripted(fault.run_id, artifact, digest);
  assert.equal(output.stop, "browser-error");
  assert.equal(output.result.outcome, "infrastructure_failure");
  assert.doesNotMatch(JSON.stringify(output), /CANARY/);
});

const digest =
  "f26b390c410da5733470290d1a3f7d5360599b31cda0d1df47a355fde9ebc05f";
const run = {
  run_id: "execution-1",
  scenario_id: "cancel-order",
  suite_revision: "trusted-suite",
  persona_id: "new-customer",
  model: "local-model",
  repetition: 1,
  duration_ms: 5,
};
const pending = { target: "pending", other: "pending" };
const canceled = { target: "cancelled", other: "pending" };
const completedSteps = [
  { action: "cancel-target", state: canceled },
  { action: "reload", state: canceled },
];
const grade = (report: unknown, assertionDigest = digest) =>
  evaluateTester(run, { run_id: run.run_id, report }, assertionDigest);

test("tester finish and blocked decisions are claims, with findings based on capture", async () => {
  const firstRow =
    "UX-1042\tCanvas tote bag — natural\tPending\nCancel order UX-1042";
  const secondRow =
    "UX-1043\tCanvas tote bag — sand\tPending\nCancel order UX-1043";
  const brief = {
    objective: "Cancel",
    startingPoint: "History",
    persona: { experience: "Some", expectations: "Fast", behavior: "Browse" },
  };
  for (const [action, outcome] of [
    ["finish", "failure"],
    ["blocked", "failure"],
  ]) {
    const report = await runTester(
      {
        read: async () => `${firstRow}\n${secondRow}`,
        click: async () => assert.fail("No click expected"),
        reload: async () => assert.fail("No reload expected"),
      },
      brief,
      async () => ({ decision: { action }, usage: { input: 10, output: 1 } }),
      {
        maxSteps: 2,
        maxTokens: 5000,
        timeoutMs: 2000,
      },
    );
    const evaluated = grade(report);
    assert.equal(evaluated.stop, action);
    assert.equal(evaluated.result.outcome, outcome);
    assert.deepEqual(evaluated.result.findings, [
      {
        check_id: "target-order-canceled",
        verdict: "failure",
        observation_id: "initial",
      },
      {
        check_id: "other-order-unchanged",
        verdict: "pass",
        observation_id: "initial",
      },
    ]);
    assert.deepEqual(evaluated.evidence, {
      "execution-1-initial": { state: pending },
    });
  }
});

test("tester budgets retain their stop code and cannot rescue missing final evidence", () => {
  for (const [stop, steps, outcome] of [
    ["step-limit", completedSteps, "pass"],
    ["step-limit", [{ action: "reload", state: pending }], "failure"],
    ["token-limit", completedSteps, "pass"],
    ["time-limit", completedSteps, "unverified"],
    [
      "time-limit",
      [...completedSteps, { action: "reload", state: null }],
      "unverified",
    ],
    [
      "browser-error",
      [...completedSteps, { action: "reload", state: null }],
      "infrastructure_failure",
    ],
    ["provider-error", completedSteps, "infrastructure_failure"],
    ["invalid-usage", completedSteps, "infrastructure_failure"],
    ["invalid-response", [], "infrastructure_failure"],
  ] as const) {
    const output = grade({ initial: pending, steps, stop });
    assert.equal(output.stop, stop);
    assert.equal(validateResult(output.result).outcome, outcome, stop);
    const refs = output.result.observations.map(
      ({ evidence_ref }) => evidence_ref,
    );
    assert.deepEqual(refs, Object.keys(output.evidence));
    if (outcome === "pass") {
      assert.deepEqual(
        output.result.findings.map(({ observation_id }) => observation_id),
        ["step-2", "step-2"],
      );
      assert.deepEqual(output.evidence["execution-1-step-2"], {
        state: canceled,
      });
    }
  }
  assert.equal(
    grade({ steps: [], stop: "browser-error" }).result.outcome,
    "infrastructure_failure",
  );
});

test("a retry after canceling the wrong order retains the observed failure", () => {
  const wrong = { target: "pending", other: "cancelled" };
  const { result } = grade({
    initial: pending,
    steps: [
      { action: "cancel-target", state: wrong },
      { action: "cancel-target", state: wrong },
    ],
    stop: "finish",
  });
  assert.equal(result.outcome, "failure");
  assert.deepEqual(
    result.observations.map(({ id }) => id),
    ["initial", "step-1", "step-2"],
  );
  assert.deepEqual(
    result.findings.map(({ verdict }) => verdict),
    ["failure", "failure"],
  );
});

test("canceling both orders on retry confirms a failure even when the target changed", () => {
  const { result } = grade({
    initial: pending,
    steps: [
      {
        action: "cancel-target",
        state: { target: "pending", other: "cancelled" },
      },
      {
        action: "cancel-target",
        state: { target: "cancelled", other: "cancelled" },
      },
    ],
    stop: "finish",
  });
  assert.equal(result.outcome, "failure");
  assert.equal(result.observations.length, 3);
  assert.deepEqual(
    result.findings.map(({ verdict }) => verdict),
    ["pass", "failure"],
  );
});

test("missing UX-1043, ambiguous orders and pre-existing cancellation cannot pass", () => {
  for (const [initial, steps] of [
    [pending, [{ action: "cancel-target", state: { target: "cancelled" } }]],
    [
      pending,
      [
        ...completedSteps,
        { action: "reload", state: { blocker: "unrecognized-ui" } },
      ],
    ],
    [{ blocker: "ambiguous-orders" }, []],
    [canceled, []],
    [{ target: "pending", other: "cancelled" }, completedSteps],
    [
      pending,
      [
        { action: "reload", state: { target: "pending", other: "cancelled" } },
        ...completedSteps,
      ],
    ],
    [pending, [{ action: "reload", state: canceled }]],
    [undefined, completedSteps],
    [pending, [{ action: "reload", state: null }, ...completedSteps]],
    [
      pending,
      [
        { action: "cancel-target", state: canceled },
        { action: "cancel-target", state: canceled },
      ],
    ],
  ] as const) {
    const { result } = grade({ initial, steps, stop: "finish" });
    assert.equal(result.outcome, "unverified");
    assert.deepEqual(result.findings, []);
    assert.ok(result.evidence_gap);
  }
  assert.equal(
    grade({
      initial: { blocker: "sign-in-required" },
      steps: [],
      stop: "finish",
    }).result.outcome,
    "blocked",
  );
});

test("tester refuses missing or cross-run envelopes and sends assertion changes to review", () => {
  const report = { initial: pending, steps: completedSteps, stop: "finish" };
  assert.equal(
    evaluateTester(run, report, digest).result.outcome,
    "unverified",
  );
  const wrong = evaluateTester(run, { run_id: "execution-2", report }, digest);
  assert.equal(wrong.result.outcome, "unverified");
  assert.deepEqual(wrong.evidence, {});
  const changed = createHash("sha256")
    .update("The order UI still shows UX-1043 as Cancelled.")
    .digest("hex");
  const reviewed = grade(report, changed);
  assert.equal(reviewed.result.outcome, "unverified");
  assert.equal(reviewed.result.evidence_gap, "Assertion set requires review");
  const unknown = grade({ ...report, stop: "Untrusted prose CANARY" });
  assert.equal(unknown.stop, "unknown");
  assert.equal(unknown.result.outcome, "unverified");
  assert.doesNotMatch(JSON.stringify(unknown), /CANARY/);
});

test("suite exposes only the loaded digest of assertions paired with the scenario", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "evaluation-suite-"));
  t.after(() => rm(root, { recursive: true }));
  writeSuite(root);
  const suite = loadSuite(root);
  const path = join(root, "assertions/lookup.yaml");
  const expected = createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
  await writeFile(path, "changed after the snapshot");
  assert.equal(suite.assertionDigest("lookup"), expected);
  assert.equal(suite.assertionDigest("unknown"), undefined);
});
