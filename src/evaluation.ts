import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { validateResult } from "./contracts.ts";
import { maxDecisionTokens } from "./tester.ts";
import {
  confirmationSource,
  tokenBudget,
  type TesterReport,
} from "./cancellation.ts";

const reviewedDigest =
  "f26b390c410da5733470290d1a3f7d5360599b31cda0d1df47a355fde9ebc05f";

type Result = ReturnType<typeof validateResult>;
type Run = Pick<
  Result,
  | "run_id"
  | "scenario_id"
  | "suite_revision"
  | "persona_id"
  | "model"
  | "repetition"
  | "duration_ms"
>;
type Status = "pending" | "cancelled";
type Blocker = "sign-in-required" | "ambiguous-orders" | "unrecognized-ui";
type Fault = "browser-error" | "time-limit";
type State = { target: Status; other: Status } | { blocker: Blocker | Fault };
type Action = "inspect" | "cancel-target" | "reload";
type Capture = {
  id: string;
  action: Action;
  state: State | null;
  timestamp?: string;
};
type Evidence = { state: State; timestamp?: string };

const faults = ["browser-error", "time-limit"] as const;
const blockers = [
  "sign-in-required",
  "ambiguous-orders",
  "unrecognized-ui",
] as const;
const scriptActions = ["inspect", "cancel-target", "reload"] as const;
const scriptedStops = [
  "completed",
  "step-limit",
  "target-unavailable",
  ...faults,
  ...blockers,
] as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
    ? (value as Record<string, unknown>)
    : undefined;
}

function oneOf<T extends string>(
  value: unknown,
  choices: readonly T[],
): T | undefined {
  return choices.find((choice) => value === choice);
}

function state(value: unknown, allowFault: boolean): State | undefined {
  const data = record(value);
  if (!data) return;
  const keys = Object.keys(data);
  if (keys.length === 1 && keys[0] === "blocker") {
    const blocker =
      oneOf(data.blocker, blockers) ??
      (allowFault ? oneOf(data.blocker, faults) : undefined);
    return blocker ? { blocker } : undefined;
  }
  if (
    keys.length !== 2 ||
    !Object.hasOwn(data, "target") ||
    !Object.hasOwn(data, "other")
  )
    return;
  const target = oneOf(data.target, ["pending", "cancelled"]);
  const other = oneOf(data.other, ["pending", "cancelled"]);
  if (target && other) return { target, other };
}

function orderState(value: State | null | undefined) {
  return value && "target" in value ? value : undefined;
}

function blockerOf(value: State | null | undefined) {
  return value && "blocker" in value ? value.blocker : undefined;
}

function bothPending(value: State | null | undefined) {
  const orders = orderState(value);
  return orders?.target === "pending" && orders.other === "pending";
}

function evaluate(
  run: Run,
  digest: string | undefined,
  stop: string | undefined,
  captures: Capture[] | undefined,
) {
  const evidence: Record<string, Evidence> = {};
  const observations: Result["observations"] = [];
  for (const { id, action, state, timestamp } of captures ?? []) {
    if (!state) continue;
    const evidence_ref = `${run.run_id}-${id}`;
    observations.push({ run_id: run.run_id, id, action, evidence_ref });
    evidence[evidence_ref] = timestamp ? { timestamp, state } : { state };
  }

  function result(
    outcome: Result["outcome"],
    findings: Result["findings"],
    evidence_gap?: string,
  ) {
    return {
      stop: stop ?? "unknown",
      evidence,
      result: validateResult({
        version: 1,
        run_id: run.run_id,
        scenario_id: run.scenario_id,
        suite_revision: run.suite_revision,
        persona_id: run.persona_id,
        model: run.model,
        repetition: run.repetition,
        duration_ms: run.duration_ms,
        observations,
        findings,
        outcome,
        ...(evidence_gap ? { evidence_gap } : {}),
      }),
    };
  }

  if (run.scenario_id !== "cancel-order" || digest !== reviewedDigest)
    return result("unverified", [], "Assertion set requires review");
  if (!captures || !stop)
    return result("unverified", [], "Invalid or mismatched run evidence");
  if (
    stop === "browser-error" ||
    stop === "provider-error" ||
    stop === "invalid-response" ||
    stop === "invalid-usage"
  )
    return result(
      "infrastructure_failure",
      [],
      "Execution did not produce a usable final state",
    );
  if (stop === "time-limit")
    return result(
      "unverified",
      [],
      "Deadline may have interrupted an observation",
    );

  const final = captures.at(-1);
  if (blockerOf(final?.state) === "sign-in-required")
    return result("blocked", [], "Observed sign-in requirement");
  const orders = orderState(final?.state);
  if (!final || !orders || !bothPending(captures[0]?.state))
    return result(
      "unverified",
      [],
      "Both orders must start pending and have visible final statuses",
    );
  if (
    orders.target === "cancelled" &&
    orders.other === "pending" &&
    (!captures.some(({ action }) => action === "cancel-target") ||
      captures.some(
        ({ action }, index) =>
          action === "cancel-target" &&
          !bothPending(captures[index - 1]?.state),
      ))
  )
    return result(
      "unverified",
      [],
      "Cancellation requires both orders to be pending before the action",
    );

  const observation_id = final.id;
  const findings: Result["findings"] = [
    {
      check_id: "target-order-canceled",
      verdict: orders.target === "cancelled" ? "pass" : "failure",
      observation_id,
    },
    {
      check_id: "other-order-unchanged",
      verdict: orders.other === "pending" ? "pass" : "failure",
      observation_id,
    },
  ];
  return result(
    findings.every(({ verdict }) => verdict === "pass") ? "pass" : "failure",
    findings,
  );
}

function scriptedCaptures(
  artifact: Record<string, unknown>,
  raw: Record<string, unknown>,
  expectedRunId: string,
  stop: string | undefined,
) {
  const observations = raw.observations;
  const evidence = record(artifact.evidence);
  if (
    !Array.isArray(observations) ||
    !evidence ||
    observations.length > scriptActions.length ||
    Object.keys(evidence).length !== observations.length
  )
    return;
  const captures: Capture[] = [];
  let lastTime = -Infinity;
  for (const [index, value] of observations.entries()) {
    const id = `step-${index + 1}`;
    const action = scriptActions[index];
    const evidenceRef = `${expectedRunId}-${id}`;
    const observation = record(value);
    if (
      !observation ||
      observation.run_id !== expectedRunId ||
      observation.id !== id ||
      observation.action !== action ||
      observation.evidence_ref !== evidenceRef ||
      !Object.hasOwn(evidence, evidenceRef)
    )
      return;
    const entry = record(evidence[evidenceRef]);
    if (!entry || typeof entry.timestamp !== "string") return;
    const time = Date.parse(entry.timestamp);
    if (
      !Number.isFinite(time) ||
      new Date(time).toISOString() !== entry.timestamp ||
      time < lastTime
    )
      return;
    const observed = state(entry.state, true);
    if (
      !observed ||
      (index > 0 && !orderState(captures[index - 1].state)) ||
      (index === 1 && orderState(captures[0].state)?.target !== "pending")
    )
      return;
    lastTime = time;
    captures.push({ id, action, state: observed, timestamp: entry.timestamp });
  }

  const final = captures.at(-1)?.state;
  if (oneOf(stop, faults))
    return !blockerOf(final) || blockerOf(final) === stop
      ? captures
      : undefined;
  if (blockerOf(final)) return blockerOf(final) === stop ? captures : undefined;
  if (stop === "completed" && captures.length === scriptActions.length)
    return captures;
  if (
    stop === "step-limit" &&
    (captures.length === 2 ||
      (captures.length === 1 && orderState(final)?.target === "pending"))
  )
    return captures;
  if (
    stop === "target-unavailable" &&
    captures.length === 1 &&
    orderState(final)?.target === "cancelled"
  )
    return captures;
}

export function evaluateScripted(
  expectedRunId: string,
  artifact: unknown,
  assertionDigest: string | undefined,
) {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
      expectedRunId,
    )
  )
    throw Error("Expected a scripted execution ID");
  const envelope = record(artifact);
  const raw = record(envelope?.result);
  const run: Run = {
    run_id: expectedRunId,
    scenario_id: "cancel-order",
    suite_revision: "reference-shop-v1",
    persona_id: "synthetic-customer",
    model: "scripted",
    repetition: 1,
    duration_ms: 0,
  };
  const stop = oneOf(envelope?.stop, scriptedStops);
  if (
    !envelope ||
    !raw ||
    raw.version !== 1 ||
    raw.run_id !== run.run_id ||
    raw.scenario_id !== run.scenario_id ||
    raw.suite_revision !== run.suite_revision ||
    raw.persona_id !== run.persona_id ||
    raw.model !== run.model ||
    raw.repetition !== run.repetition ||
    typeof raw.duration_ms !== "number" ||
    !Number.isSafeInteger(raw.duration_ms) ||
    raw.duration_ms < 0
  )
    return evaluate(run, assertionDigest, undefined, undefined);
  run.duration_ms = raw.duration_ms;
  return evaluate(
    run,
    assertionDigest,
    stop,
    scriptedCaptures(envelope, raw, expectedRunId, stop),
  );
}

const testerStops = [
  "finish",
  "blocked",
  "step-limit",
  "token-limit",
  "provider-error",
  "invalid-response",
  "invalid-usage",
  ...faults,
] as const;

function testerCaptures(
  report: Record<string, unknown>,
  stop: string | undefined,
) {
  const steps = report.steps;
  if (!Array.isArray(steps)) return;
  const interrupted = oneOf(stop, faults);
  if (report.initial === undefined && steps.length === 0 && interrupted)
    return [];
  const initial = state(report.initial, false);
  if (!initial) return;
  const captures: Capture[] = [
    { id: "initial", action: "inspect", state: initial },
  ];
  for (const [index, value] of steps.entries()) {
    const step = record(value);
    const action = oneOf(step?.action, ["cancel-target", "reload"]);
    if (!step || !action) return;
    if (
      action === "cancel-target" &&
      orderState(captures.at(-1)?.state)?.target !== "pending"
    )
      return;
    const observed = state(step.state, false);
    if (
      !observed &&
      !(step.state === null && interrupted && index === steps.length - 1)
    )
      return;
    captures.push({ id: `step-${index + 1}`, action, state: observed ?? null });
  }
  return captures;
}

function checkedConfirmation(
  value: unknown,
  report: TesterReport,
  limit: number,
) {
  const source = confirmationSource(report, limit);
  if (source === "tester") {
    if (!isDeepStrictEqual(value, { source, step: report.steps.length }))
      throw Error("Invalid tester reference");
    return {
      source,
      state: state(report.steps.at(-1)!.state, false) ?? null,
    } as const;
  }
  if (value === null) return null;
  const raw = record(value);
  if (
    source !== "coordinator" ||
    !raw ||
    raw.source !== source ||
    Object.keys(raw).length !== 2
  )
    throw Error("Unexpected confirmation");
  const observed = state(raw.state, false);
  if (!observed && raw.state !== null)
    throw Error("Invalid confirmation state");
  return { source, state: observed ?? null } as const;
}

export function verifyPersistence(
  entry: Record<string, unknown>,
  immediate: string,
  budget: { max_steps: number; timeout_seconds: number },
) {
  const report = entry.report as TesterReport;
  const captures = testerCaptures(record(report)!, report.stop);
  if (!captures) throw Error("Invalid captures");
  const usage = record(report.usage);
  const minimum =
    report.steps.length +
    Number(report.stop === "finish" || report.stop === "blocked");
  if (
    !usage ||
    Object.keys(usage).length !== 2 ||
    ![usage.input, usage.output].every(
      (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= minimum,
    ) ||
    report.steps.some((step) => Object.keys(step).length !== 2)
  )
    throw Error("Invalid trace");
  const { input, output } = report.usage;
  const chargedOverrunPossible =
    report.stop === "token-limit" && input > minimum && output > minimum;
  const capped = [
    "finish",
    "blocked",
    "step-limit",
    "token-limit",
    "provider-error",
    "invalid-usage",
  ].includes(report.stop);
  if (
    !chargedOverrunPossible &&
    (input + output > tokenBudget ||
      (capped && output > minimum * maxDecisionTokens))
  )
    throw Error("Invalid trace");
  const confirmation = checkedConfirmation(
    entry.confirmation,
    report,
    budget.max_steps,
  );
  function result(outcome: string) {
    return { outcome, confirmation };
  }
  if (immediate === "infrastructure_failure" || immediate === "unverified")
    return result(immediate);
  let cancelled = false;
  for (const capture of captures) {
    const blocker = blockerOf(capture.state);
    if (blocker)
      return result(blocker === "sign-in-required" ? "blocked" : "unverified");
    const orders = orderState(capture.state);
    if (
      orders?.other === "cancelled" ||
      (cancelled && orders?.target === "pending")
    )
      return result("failure");
    if (orders?.target === "cancelled") cancelled = true;
  }
  if (immediate !== "pass") return result(immediate);
  if (
    !confirmation ||
    Number(entry.duration_ms) >= budget.timeout_seconds * 1000
  )
    return result("unverified");
  if (!confirmation.state) return result("infrastructure_failure");
  const orders = orderState(confirmation.state);
  if (!orders)
    return result(
      blockerOf(confirmation.state) === "sign-in-required"
        ? "blocked"
        : "unverified",
    );
  return result(
    orders.target === "cancelled" && orders.other === "pending"
      ? "pass"
      : "failure",
  );
}

export function evaluateTester(
  run: Run,
  evidence: unknown,
  assertionDigest: string | undefined,
) {
  const envelope = record(evidence);
  const report =
    envelope?.run_id === run.run_id ? record(envelope.report) : undefined;
  const stop = oneOf(report?.stop, testerStops);
  return evaluate(
    run,
    assertionDigest,
    stop,
    report && testerCaptures(report, stop),
  );
}

async function main() {
  const [runId, artifactPath, assertionPath, extra] = process.argv.slice(2);
  if (!runId || !artifactPath || extra !== undefined)
    throw Error("Invalid arguments");
  const artifact: unknown = JSON.parse(await readFile(artifactPath, "utf8"));
  const digest =
    assertionPath === undefined
      ? reviewedDigest
      : createHash("sha256")
          .update(await readFile(assertionPath))
          .digest("hex");
  console.log(JSON.stringify(evaluateScripted(runId, artifact, digest)));
}

if (import.meta.main)
  main().catch(() => {
    console.error("Evaluation could not read or evaluate the selected run");
    process.exitCode = 1;
  });
