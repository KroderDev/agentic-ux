import { boundedSuite, localConfiguration, replayBatch } from "./report.ts";
import { smoke } from "./cancellation.ts";

type Slot = ReturnType<typeof replayBatch>["report"]["slots"][number];

function stats(values: number[]) {
  const count = values.length;
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    count,
    total: count ? total : null,
    mean: count ? total / count : null,
  };
}

export function reading(
  slot: Slot,
  entry: Record<string, unknown>,
  suite: ReturnType<typeof boundedSuite>,
  provider: string,
) {
  if (
    (slot.duration_ms !== null && slot.duration_ms > 360000) ||
    (entry.provider !== undefined && entry.provider !== provider) ||
    entry.cost != null ||
    (entry.temperature !== null &&
      !/^\d(?:\.\d{1,3})?$/.test(String(entry.temperature)))
  )
    throw Error();
  const {
    usage,
    initial,
    steps: actions,
  } = entry.report as {
    usage?: { input?: number; output?: number };
    initial?: unknown;
    steps: { action: string; state: unknown }[];
  };
  if (
    usage != null &&
    (typeof usage !== "object" ||
      Array.isArray(usage) ||
      Object.keys(usage).some((key) => key !== "input" && key !== "output"))
  )
    throw Error();
  const { input, output } = usage ?? {};
  for (const n of [input, output])
    if (n != null && (!Number.isSafeInteger(n) || n < 0)) throw Error();
  const steps = slot.step_count!;
  const brief = suite.brief(slot.scenario_id, slot.persona_id);
  function requestBytes(index: number) {
    const request = {
      ...brief,
      state: index === 0 ? initial : actions[index - 1].state,
      history: actions
        .slice(Math.max(0, index - 4), index)
        .map(({ action, state }) => ({ action, state })),
    };
    return Buffer.byteLength(JSON.stringify(request));
  }
  let budget = 8000;
  let minimumUsage = 0;
  if (
    slot.stop === "provider-error" ||
    slot.stop === "invalid-usage" ||
    slot.stop === "token-limit"
  ) {
    const bytes = requestBytes(steps);
    if (slot.stop === "token-limit") minimumUsage = budget - bytes;
    else budget -= bytes + 1;
  }
  if (entry.model_revision === "mock-v1") {
    if (
      actions.some(
        (step, i) => step.action !== ["cancel-target", "reload"][i],
      ) ||
      (slot.stop === "finish"
        ? steps !== 2
        : ![
            "time-limit",
            "browser-error",
            "token-limit",
            "invalid-response",
          ].includes(slot.stop!))
    )
      throw Error();
  }
  const chargedDecision =
    slot.stop === "finish" ||
    slot.stop === "blocked" ||
    slot.stop === "invalid-response" ||
    (slot.stop === "browser-error" && slot.evidence_refs.length > steps);
  const minimum = chargedDecision ? steps + 1 : steps;
  const extraPossible =
    slot.stop === "token-limit" ||
    (slot.stop === "time-limit" &&
      steps < 20 &&
      slot.evidence_refs.length > steps);
  const possible = (calls: number) => {
    const lastCharge = slot.stop === "token-limit" && calls === steps + 1;
    const mock = entry.model_revision === "mock-v1";
    let maxInput = 0;
    for (let i = 0; i < calls; i++)
      maxInput += Math.min(4064, requestBytes(i) + 768);
    const maxTotal = mock
      ? 2 * calls
      : (input ?? maxInput) + (output ?? 32 * calls);
    if (maxTotal < (lastCharge ? 8001 : minimumUsage)) return false;
    if (mock)
      return (
        !lastCharge &&
        (calls < 3 || slot.stop === "finish") &&
        (input ?? calls) === calls &&
        (output ?? calls) === calls
      );
    const prompt = input ?? calls;
    const completion = output ?? calls;
    return (
      prompt >= calls &&
      prompt <= maxInput &&
      completion >= calls &&
      completion <= 32 * calls &&
      prompt + completion <= (lastCharge ? 8768 : budget)
    );
  };
  if (!possible(minimum) && !(extraPossible && possible(steps + 1)))
    throw Error();
  const complete =
    input != null &&
    output != null &&
    ["finish", "blocked", "step-limit"].includes(slot.stop!);
  return { input, output, complete };
}

type Reading = ReturnType<typeof reading>;

function counters(readings: Reading[]) {
  return {
    count: readings.length,
    input: stats(readings.flatMap((r) => r.input ?? [])),
    output: stats(readings.flatMap((r) => r.output ?? [])),
  };
}

function summarize(slots: Slot[], readings: Reading[], mock: boolean) {
  const count = (outcome: string) =>
    slots.filter((s) => s.outcome === outcome).length;
  const known = readings.filter((r) => r.input != null || r.output != null);
  const stops: Record<string, number> = {};
  for (const stop of slots.flatMap((s) => s.stop ?? []).sort())
    stops[stop] = (stops[stop] ?? 0) + 1;
  return {
    planned: slots.length,
    outcomes: {
      pass: count("pass"),
      failure: count("failure"),
      blocked: count("blocked"),
      infrastructure_failure: count("infrastructure_failure"),
      unverified: count("unverified"),
      absent: count("absent"),
    },
    friction: slots.filter((s) => s.stop === "blocked").length,
    missing_observations: slots.filter(
      (s) => s.step_count === null || s.evidence_refs.length <= s.step_count,
    ).length,
    stops,
    attempt_duration_ms: stats(slots.flatMap((s) => s.duration_ms ?? [])),
    tokens: {
      source: mock ? "synthetic" : "provider",
      complete: counters(known.filter((r) => r.complete)),
      partial: counters(known.filter((r) => !r.complete)),
      missing: readings.length - known.length,
    },
    cost: null,
  };
}

function matrix([root, experiment_id, ...batches]: string[]) {
  if (experiment_id === smoke) throw Error();
  const suite = boundedSuite(root);
  const ids = new Set<string>();
  const rows = batches.flatMap((batch) => {
    const { report, revision, temperatures, attempts } = replayBatch(
      suite,
      batch,
      experiment_id,
    );
    const { provider } = report;
    if (!provider || !revision) throw Error();
    for (const id of attempts.keys()) {
      if (ids.has(id)) throw Error();
      ids.add(id);
    }
    return report.slots.map((slot) => {
      const temperature = temperatures.get(slot.model);
      const configuration =
        provider === "mock"
          ? "mock-v1"
          : temperature === undefined
            ? null
            : localConfiguration(provider, temperature);
      const identity = {
        provider,
        model_revision: revision,
        model: slot.model,
        configuration,
      };
      const usage = slot.attempt_id
        ? reading(slot, attempts.get(slot.attempt_id)!, suite, provider)
        : null;
      return { identity, slot, usage };
    });
  });
  const grouped = Map.groupBy(rows, (row) => JSON.stringify(row.identity));
  const groups = [...grouped.keys()].sort().map((key) => {
    const members = grouped.get(key)!;
    const { identity } = members[0];
    return {
      ...identity,
      ...summarize(
        members.map((m) => m.slot),
        members.flatMap((m) => m.usage ?? []),
        identity.provider === "mock",
      ),
    };
  });
  return {
    version: 1,
    experiment_id,
    suite_revision: rows[0].slot.suite_revision,
    groups,
  };
}

export function providerMatrix(args: string[]) {
  try {
    if (
      !Array.isArray(args) ||
      args.length < 4 ||
      args.length > 34 ||
      args.some((arg) => typeof arg !== "string" || !arg || arg.length > 4096)
    )
      throw Error();
    return matrix(args);
  } catch {
    throw Error("Matrix failed");
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(providerMatrix(process.argv.slice(2))));
  } catch {
    console.error("Matrix failed");
    process.exitCode = 1;
  }
}
