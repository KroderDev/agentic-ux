import {
  lstatSync,
  mkdirSync,
  opendirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { expectedPlan, reviewedPlan, smoke } from "./cancellation.ts";
import { evaluateTester, verifyPersistence } from "./evaluation.ts";
import { loadSuite } from "./suite.ts";

type Suite = ReturnType<typeof loadSuite>;

const localProviders = ["llama", "ollama", "llama-v2", "ollama-v2"] as const;
type LocalProvider = (typeof localProviders)[number];
type ProviderLabel = "mock" | LocalProvider;

export function localConfiguration(
  provider: LocalProvider,
  temperature: number,
) {
  const prefix = provider.endsWith("-v2") ? provider : `${provider}-v1`;
  return `${prefix}-t${temperature}`;
}

function directory(path: string) {
  let current = parse(resolve(path)).root;
  for (const part of resolve(path).slice(current.length).split(sep)) {
    current = join(current, part);
    if (!lstatSync(current).isDirectory()) throw Error("Unsafe directory");
  }
  return current;
}

function entries(path: string, limit: number) {
  const dir = opendirSync(directory(path));
  const names: string[] = [];
  try {
    for (let item = dir.readSync(); item; item = dir.readSync()) {
      if (names.length === limit) throw Error("Too many entries");
      names.push(item.name);
    }
  } finally {
    dir.closeSync();
  }
  return names;
}

function checkSize(path: string) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 65536) throw Error("Unsafe file");
}

type Slot = {
  run_id: string;
  suite_revision: string;
  scenario_id: string;
  persona_id: string;
  model: string;
  repetition: number;
  attempt_id: string | null;
  duration_ms: number | null;
  step_count: number | null;
  outcome: string;
  stop: string | null;
  evidence_refs: string[];
};

function metrics(
  slots: (Slot & { confirmation?: { state: unknown } | null })[],
) {
  function count(matches: (slot: (typeof slots)[number]) => boolean) {
    return {
      numerator: slots.filter(matches).length,
      denominator: slots.length,
    };
  }
  return {
    success: count((s) => s.outcome === "pass"),
    friction: count((s) => s.stop === "blocked"),
    blockers: count((s) => s.outcome === "blocked"),
    infrastructure_failures: count(
      (s) => s.outcome === "infrastructure_failure",
    ),
    missing_observations: count(
      (s) =>
        s.step_count === null ||
        s.evidence_refs.length <= s.step_count ||
        s.confirmation?.state === null,
    ),
  };
}

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

export function replay(suite: Suite, batch: string, experimentId?: string) {
  return replayBatch(suite, batch, experimentId).report;
}

export function replayBatch(
  suite: Suite,
  batch: string,
  experimentId?: string,
) {
  const batchData = readBatch(suite, batch, experimentId);
  if (batchData.verified) throw Error("Expected immediate attempts");
  return batchData.data;
}

export function replayVerifiedBatch(
  suite: Suite,
  batch: string,
  experimentId?: string,
) {
  const batchData = readBatch(suite, batch, experimentId);
  if (!batchData.verified) throw Error("Expected verified attempts");
  return batchData.data;
}

export function readBatch(suite: Suite, batch: string, experimentId?: string) {
  const plan = reviewedPlan(suite, experimentId);
  let verified: boolean | undefined;
  const attempts = new Map<string, Record<string, unknown>>();
  const slots: Slot[] = plan.runs.map(({ budget, ...run }) => ({
    ...run,
    suite_revision: plan.suite_revision,
    attempt_id: null,
    duration_ms: null,
    step_count: null,
    outcome: "absent",
    stop: null,
    evidence_refs: [],
  }));
  let revision: string | undefined;
  let provider: ProviderLabel | undefined;
  const temperatures = new Map<string, number>();
  for (const name of entries(batch, slots.length)) {
    if (!/^run-[a-zA-Z0-9_-]+$/.test(name)) throw Error("Unexpected entry");
    const file = join(directory(join(batch, name)), "run.json");
    checkSize(file);
    const entry = JSON.parse(
      new TextDecoder("utf8", { fatal: true }).decode(readFileSync(file)),
    );
    const slot = slots[entry.position - 1];
    const strict = entry.policy === "required-reload";
    verified ??= strict;
    if (
      verified !== strict ||
      (!strict && ("policy" in entry || "confirmation" in entry))
    )
      throw Error("Invalid policy");
    const {
      attempt_id,
      duration_ms,
      report,
      model_revision,
      configuration,
      temperature,
    } = entry;
    if (
      !Number.isInteger(entry.position) ||
      !slot ||
      slot.attempt_id ||
      entry.experiment_id !== plan.experiment_id ||
      entry.suite_revision !== plan.suite_revision ||
      !isDeepStrictEqual(entry.planned, plan.runs[entry.position - 1]) ||
      typeof attempt_id !== "string" ||
      !uuid.test(attempt_id) ||
      !Number.isSafeInteger(duration_ms) ||
      duration_ms < 0 ||
      !Array.isArray(report?.steps) ||
      report.steps.length > plan.runs[entry.position - 1].budget.max_steps
    )
      throw Error("Invalid attempt");
    revision ??= model_revision;
    if (typeof model_revision !== "string" || revision !== model_revision)
      throw Error("Mixed models");
    if (revision === "mock-v1") {
      provider = "mock";
      if (temperature !== null || configuration !== revision)
        throw Error("Invalid mock settings");
    } else {
      if (
        !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision) ||
        !Number.isFinite(temperature) ||
        temperature < 0 ||
        temperature > 2 ||
        (temperatures.has(slot.model) &&
          temperatures.get(slot.model) !== temperature)
      )
        throw Error("Invalid settings");
      const label = localProviders.find(
        (candidate) =>
          configuration === localConfiguration(candidate, temperature),
      );
      if (!label || (provider !== undefined && provider !== label))
        throw Error("Invalid settings");
      provider = label;
      temperatures.set(slot.model, temperature);
      if (new Set(temperatures.values()).size !== temperatures.size)
        throw Error("Identical settings");
    }
    const { result, stop } = evaluateTester(
      { ...slot, duration_ms },
      { run_id: entry.planned.run_id, report },
      suite.assertionDigest(slot.scenario_id),
    );
    if (stop === "unknown") throw Error("Invalid tester stop");
    attempts.set(attempt_id, entry);
    Object.assign(slot, {
      attempt_id,
      duration_ms,
      stop,
      outcome: result.outcome,
      step_count: report.steps.length,
      evidence_refs: result.observations.map((o) => o.evidence_ref),
    });
  }
  const report = validateReport(summarize(plan, slots, provider));
  const data = { attempts, revision, temperatures };
  if (!verified) return { verified: false as const, data: { ...data, report } };
  const checked = slots.map((slot, i) => {
    if (!slot.attempt_id) return { ...slot, confirmation: null };
    const entry = attempts.get(slot.attempt_id)!;
    return {
      ...slot,
      ...verifyPersistence(entry, slot.outcome, plan.runs[i].budget),
    };
  });
  return {
    verified: true as const,
    data: {
      ...data,
      report: {
        ...summarize(plan, checked, provider),
        version: 2 as const,
        policy: "required-reload" as const,
        slots: checked,
      },
    },
  };
}

function summarize(
  { experiment_id, suite_revision }: ReturnType<typeof expectedPlan>,
  slots: Slot[],
  provider?: ProviderLabel,
) {
  const groups = [];
  for (const members of Map.groupBy(
    slots,
    (s) => `${s.scenario_id}/${s.persona_id}/${s.model}`,
  ).values()) {
    const { scenario_id, persona_id, model } = members[0];
    groups.push({ scenario_id, persona_id, model, metrics: metrics(members) });
  }
  return {
    version: 1,
    experiment_id,
    ...(provider === undefined ? {} : { provider }),
    suite_revision,
    overall: metrics(slots),
    groups,
    slots,
  };
}

const errors = [
  "provider-error",
  "invalid-response",
  "invalid-usage",
  "browser-error",
];
const stops = [
  "blocked",
  "finish",
  "step-limit",
  "token-limit",
  "time-limit",
  ...errors,
];

function consistent(
  outcome: string,
  stop: string,
  steps: number,
  references: number,
  limit: number,
) {
  const interrupted = stop === "browser-error" || stop === "time-limit";
  if (steps === limit && stop !== "step-limit" && !interrupted) return false;
  if (steps === limit && interrupted && references > steps) return false;
  if (outcome === "unverified")
    return (
      references === 0 ||
      references === steps + 1 ||
      (interrupted && references === steps)
    );
  if (errors.includes(stop))
    return (
      outcome === "infrastructure_failure" &&
      (references === steps + 1 ||
        (stop === "browser-error" && references === steps))
    );
  if (stop === "time-limit" || references !== steps + 1) return false;
  return (
    outcome === "blocked" ||
    outcome === "failure" ||
    (outcome === "pass" && steps > 0)
  );
}

export function validateReport(value: unknown) {
  const { experiment_id, suite_revision, slots, provider } =
    value as ReturnType<typeof summarize>;
  const plan = expectedPlan(experiment_id, suite_revision);
  if (
    (provider !== undefined &&
      provider !== "mock" &&
      !localProviders.includes(provider)) ||
    (experiment_id === smoke &&
      provider !== undefined &&
      provider !== "mock") ||
    typeof suite_revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(suite_revision) ||
    !Array.isArray(slots) ||
    slots.length !== plan.runs.length
  )
    throw Error("Invalid report");
  const ids = new Set<string>();
  const checked = slots.map(
    (
      { attempt_id, duration_ms, step_count, outcome, stop, evidence_refs },
      i,
    ) => {
      const { budget, ...run } = plan.runs[i];
      if (
        !Array.isArray(evidence_refs) ||
        evidence_refs.length > budget.max_steps + 1 ||
        evidence_refs.some(
          (ref, n) =>
            ref !== `${run.run_id}-${n === 0 ? "initial" : `step-${n}`}`,
        )
      )
        throw Error("Invalid references");
      if (outcome === "absent") {
        if (
          attempt_id !== null ||
          duration_ms !== null ||
          step_count !== null ||
          stop !== null ||
          evidence_refs.length
        )
          throw Error("Invalid absence");
      } else {
        if (
          typeof attempt_id !== "string" ||
          !uuid.test(attempt_id) ||
          ids.has(attempt_id) ||
          duration_ms === null ||
          !Number.isSafeInteger(duration_ms) ||
          duration_ms < 0 ||
          step_count === null ||
          !Number.isInteger(step_count) ||
          step_count < 0 ||
          step_count > budget.max_steps ||
          evidence_refs.length > step_count + 1 ||
          !stop ||
          !stops.includes(stop) ||
          (stop === "step-limit" && step_count !== budget.max_steps) ||
          !consistent(
            outcome,
            stop,
            step_count,
            evidence_refs.length,
            budget.max_steps,
          )
        )
          throw Error("Invalid slot");
        ids.add(attempt_id);
      }
      return {
        ...run,
        suite_revision,
        attempt_id,
        duration_ms,
        step_count,
        outcome,
        stop,
        evidence_refs,
      };
    },
  );
  if (
    experiment_id !== "order-cancellation" &&
    ids.size > 0 !== (provider !== undefined)
  )
    throw Error("Invalid provider label");
  const expected = summarize(plan, checked, provider);
  if (!isDeepStrictEqual(value, expected)) throw Error("Inconsistent report");
  return expected;
}

function markdown(report: ReturnType<typeof replay>) {
  function row(label: string, counts: ReturnType<typeof metrics>) {
    const ratios = Object.values(counts).map(
      ({ numerator, denominator }) => `${numerator}/${denominator}`,
    );
    return `| ${label} | ${ratios.join(" | ")} |`;
  }
  return [
    "# Order cancellation",
    "",
    `Experiment: \`${report.experiment_id}\``,
    "",
    `Suite revision: \`${report.suite_revision}\``,
    "",
    `Provider: ${report.provider ?? "unknown"}`,
    "",
    "Each denominator counts planned slots. Tester blocks can overlap success. Missing means at least one expected observation is absent.",
    "",
    "| Group | Success | Tester friction | Observed blockers | Infrastructure failures | Missing observations |",
    "| --- | --- | --- | --- | --- | --- |",
    row("Overall", report.overall),
    ...report.groups.map((g) =>
      row(`${g.scenario_id} / ${g.persona_id} / ${g.model}`, g.metrics),
    ),
    "",
    "## Planned slots",
    "",
    "| Slot | Scenario | Persona | Model | Repetition | Outcome | Stop | Duration (ms) | Attempt | Evidence |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...report.slots.map(
      (s, i) =>
        `| ${i + 1} | ${s.scenario_id} | ${s.persona_id} | ${s.model} | ${s.repetition} | ${s.outcome} | ${s.stop ?? "—"} | ${s.duration_ms ?? "—"} | ${s.attempt_id ?? "—"} | ${s.evidence_refs.join(", ") || "—"} |`,
    ),
    "",
  ].join("\n");
}

export function boundedSuite(root: string, output?: string) {
  const suiteRoot = directory(root);
  for (const dir of ["scenarios", "personas", "experiments", "assertions"]) {
    const path = join(suiteRoot, dir);
    if (output?.startsWith(path + sep))
      throw Error("Output inside suite inputs");
    for (const name of entries(path, 128)) checkSize(join(path, name));
  }
  return loadSuite(suiteRoot);
}

export function writeReport([
  root,
  batch,
  target,
  experimentId,
  extra,
]: string[]) {
  if (!root || !batch || !target || extra !== undefined)
    throw Error("Invalid arguments");
  const output = resolve(target);
  const report = replay(boundedSuite(root, output), batch, experimentId);
  directory(dirname(output));
  if (output.startsWith(resolve(batch) + sep))
    throw Error("Output inside batch");
  mkdirSync(output, { mode: 0o700 });
  const options = { mode: 0o600, flag: "wx" };
  writeFileSync(
    join(output, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
    options,
  );
  writeFileSync(join(output, "report.md"), markdown(report), options);
}

if (import.meta.main) {
  try {
    writeReport(process.argv.slice(2));
  } catch {
    console.error("Report failed");
    process.exitCode = 1;
  }
}
