import { boundedSuite, replayVerifiedBatch } from "./report.ts";
import { smoke } from "./cancellation.ts";
import { reading } from "./matrix.ts";

type Batch = ReturnType<typeof replayVerifiedBatch>;

function project(batch: Batch, suite: ReturnType<typeof boundedSuite>) {
  return batch.report.slots.map((slot) => {
    if (!slot.attempt_id) return null;
    const { input, output, complete } = reading(
      slot,
      batch.attempts.get(slot.attempt_id)!,
      suite,
      batch.report.provider!,
    );
    if (input == null || output == null) throw Error();
    return {
      outcome: slot.outcome,
      stop: slot.stop,
      confirmation: slot.confirmation?.source ?? null,
      confirmation_fault: slot.confirmation?.state === null,
      missing_observation:
        slot.evidence_refs.length <= slot.step_count! ||
        slot.confirmation?.state === null,
      duration_ms: slot.duration_ms!,
      tokens: { input, output, complete },
    };
  });
}

type Attempt = NonNullable<ReturnType<typeof project>[number]>;

function totals(rows: Attempt[]) {
  return {
    input: rows.reduce((sum, s) => sum + s.tokens.input, 0),
    output: rows.reduce((sum, s) => sum + s.tokens.output, 0),
  };
}

function elapsed(rows: Attempt[]) {
  return rows.reduce((sum, s) => sum + s.duration_ms, 0);
}

function summarize(rows: ReturnType<typeof project>) {
  const attempts = rows.filter((s) => s !== null);
  function tokens(complete: boolean) {
    const group = attempts.filter((s) => s.tokens.complete === complete);
    return { count: group.length, ...totals(group) };
  }
  const count = (name: string) =>
    rows.filter((s) => s?.outcome === name).length;
  return {
    attempted: attempts.length,
    outcomes: {
      pass: count("pass"),
      failure: count("failure"),
      blocked: count("blocked"),
      unverified: count("unverified"),
      infrastructure_failure: count("infrastructure_failure"),
      absent: rows.length - attempts.length,
    },
    confirmations: {
      tester: attempts.filter((s) => s.confirmation === "tester").length,
      coordinator: attempts.filter((s) => s.confirmation === "coordinator")
        .length,
      none: attempts.filter((s) => !s.confirmation).length,
      fault: attempts.filter((s) => s.confirmation_fault).length,
    },
    missing_observations: rows.filter((s) => !s || s.missing_observation)
      .length,
    duration_ms: elapsed(attempts),
    tokens: { complete: tokens(true), partial: tokens(false) },
    finish_without_pass: rows.filter(
      (s) => s?.stop === "finish" && s.outcome !== "pass",
    ).length,
    blocked_on_pass: rows.filter(
      (s) => s?.stop === "blocked" && s.outcome === "pass",
    ).length,
  };
}

function compare([root, experiment, leftPath, rightPath]: string[]) {
  if (experiment === smoke) throw Error();
  const suite = boundedSuite(root);
  const left = replayVerifiedBatch(suite, leftPath, experiment);
  const right = replayVerifiedBatch(suite, rightPath, experiment);
  const { provider, experiment_id, suite_revision, policy } = left.report;
  if (
    !provider ||
    provider === "mock" ||
    provider !== right.report.provider ||
    !left.revision ||
    !right.revision ||
    left.revision === right.revision ||
    left.revision.length !== right.revision.length
  )
    throw Error();
  for (const id of left.attempts.keys())
    if (right.attempts.has(id)) throw Error();
  const leftRows = project(left, suite);
  const rightRows = project(right, suite);
  const slots = left.report.slots.map(
    ({ persona_id, model, repetition }, i) => {
      const temperature = left.temperatures.get(model);
      if (
        temperature === undefined ||
        temperature !== right.temperatures.get(model)
      )
        throw Error();
      return {
        persona_id,
        model,
        repetition,
        temperature,
        left: leftRows[i],
        right: rightRows[i],
      };
    },
  );
  const pairs = slots.flatMap(({ left, right }) =>
    left && right ? [{ left, right }] : [],
  );
  const complete = pairs.filter(
    ({ left, right }) => left.tokens.complete && right.tokens.complete,
  );
  const passes = (a: boolean, b: boolean) =>
    pairs.filter(
      ({ left, right }) =>
        (left.outcome === "pass") === a && (right.outcome === "pass") === b,
    ).length;
  return {
    version: 1,
    experiment_id,
    suite_revision,
    policy,
    provider,
    planned: slots.length,
    matched: pairs.length,
    left: { model_revision: left.revision, ...summarize(leftRows) },
    right: { model_revision: right.revision, ...summarize(rightRows) },
    paired: {
      duration_ms: {
        left: elapsed(pairs.map((p) => p.left)),
        right: elapsed(pairs.map((p) => p.right)),
      },
      tokens: {
        count: complete.length,
        left: totals(complete.map((p) => p.left)),
        right: totals(complete.map((p) => p.right)),
      },
      both_pass: passes(true, true),
      left_only_pass: passes(true, false),
      right_only_pass: passes(false, true),
      neither_pass: passes(false, false),
      outcome_changes: pairs.filter(
        ({ left, right }) => left.outcome !== right.outcome,
      ).length,
      stop_changes: pairs.filter(({ left, right }) => left.stop !== right.stop)
        .length,
    },
    slots,
  };
}

export function compareCapacities(args: string[]) {
  try {
    if (
      !Array.isArray(args) ||
      args.length !== 4 ||
      Array.from(args).some(
        (arg) => typeof arg !== "string" || !arg || arg.length > 4096,
      )
    )
      throw Error();
    return compare(args);
  } catch {
    throw Error("Capacity comparison failed");
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(compareCapacities(process.argv.slice(2))));
  } catch {
    console.error("Capacity comparison failed");
    process.exitCode = 1;
  }
}
