import { boundedSuite, readBatch } from "./report.ts";

type ReplaySlot = ReturnType<
  typeof readBatch
>["data"]["report"]["slots"][number];

function record(value: unknown) {
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  )
    return value as Record<string, unknown>;
}

function projectState(value: unknown) {
  const data = record(value);
  if (!data) return null;
  const keys = Object.keys(data);
  if (keys.length === 1 && keys[0] === "blocker") {
    const blocker = data.blocker;
    if (
      blocker === "sign-in-required" ||
      blocker === "ambiguous-orders" ||
      blocker === "unrecognized-ui"
    )
      return blocker;
    return null;
  }
  if (
    keys.length !== 2 ||
    !Object.hasOwn(data, "target") ||
    !Object.hasOwn(data, "other")
  )
    return null;
  const { target, other } = data;
  if (target === "pending" && other === "pending") return "neither";
  if (target === "cancelled" && other === "pending") return "target-only";
  if (target === "pending" && other === "cancelled") return "other-only";
  if (target === "cancelled" && other === "cancelled") return "both";
  return null;
}

type Step = {
  action: "cancel-target" | "reload";
  state: ReturnType<typeof projectState>;
};

function projectSlot(
  slot: ReplaySlot,
  entry: Record<string, unknown> | undefined,
) {
  const { stop, outcome } = slot;
  const trace = record(entry?.report);
  const initial = projectState(trace?.initial);
  const steps: Step[] = [];
  if (Array.isArray(trace?.steps)) {
    for (const value of trace.steps) {
      const step = record(value);
      const action = step?.action;
      if (action === "cancel-target" || action === "reload")
        steps.push({ action, state: projectState(step?.state) });
    }
  }
  const projected = { stop, outcome, initial, steps };
  if (!("confirmation" in slot)) return projected;
  const confirmation = slot.confirmation;
  return {
    ...projected,
    confirmation: confirmation && {
      source: confirmation.source,
      state: projectState(confirmation.state),
    },
  };
}

function matchingFinalReload(steps: Step[]) {
  const final = steps.at(-1);
  return (
    final?.action === "reload" &&
    final.state === "target-only" &&
    steps.findLast((step) => step.action === "cancel-target")?.state ===
      final.state
  );
}

function summarize(
  slots: ReturnType<typeof projectSlot>[],
  replayed: ReplaySlot[],
) {
  const count = (outcome: string) =>
    slots.filter((slot) => slot.outcome === outcome).length;
  return {
    planned: slots.length,
    pass: count("pass"),
    failure: count("failure"),
    blocked: count("blocked"),
    infrastructure_failure: count("infrastructure_failure"),
    unverified: count("unverified"),
    absent: count("absent"),
    observed_sign_in: slots.filter(
      (s) =>
        s.initial === "sign-in-required" ||
        ("confirmation" in s && s.confirmation?.state === "sign-in-required") ||
        s.steps.some((step) => step.state === "sign-in-required"),
    ).length,
    blocked_after_pass: slots.filter(
      (s) => s.stop === "blocked" && s.outcome === "pass",
    ).length,
    finish_without_success: slots.filter(
      (s) =>
        s.stop === "finish" &&
        (s.outcome === "failure" || s.outcome === "blocked"),
    ).length,
    pass_after_reload: slots.filter(
      (s) => s.outcome === "pass" && matchingFinalReload(s.steps),
    ).length,
    missing_observations: slots.filter(
      (s, i) =>
        s.initial === null ||
        ("confirmation" in s && s.confirmation?.state === null) ||
        s.steps.length !== replayed[i].step_count ||
        s.steps.some((step) => step.state === null),
    ).length,
  };
}

const failure = "Diagnosis failed";

export function diagnose(args: string[]) {
  try {
    if (
      !Array.isArray(args) ||
      args.length !== 3 ||
      args.some((arg) => typeof arg !== "string" || !arg || arg.length > 4096)
    )
      throw Error();
    const [root, experiment, batch] = args;
    if (!root || !experiment || !batch) throw Error();
    const {
      verified,
      data: { report, attempts },
    } = readBatch(boundedSuite(root), batch, experiment);
    const slots = report.slots.map((slot) =>
      projectSlot(
        slot,
        slot.attempt_id ? attempts.get(slot.attempt_id) : undefined,
      ),
    );
    return {
      version: verified ? (2 as const) : (1 as const),
      experiment_id: report.experiment_id,
      suite_revision: report.suite_revision,
      summary: summarize(slots, report.slots),
      slots,
    };
  } catch {
    throw Error(failure);
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(diagnose(process.argv.slice(2))));
  } catch {
    console.error(failure);
    process.exitCode = 1;
  }
}
