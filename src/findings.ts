import { diagnose } from "./diagnose.ts";

const failure = "Findings failed";

const rules = {
  wrong_order: [
    "critical",
    "The other order changed to cancelled. Check which order the action updates.",
  ],
  reversion: [
    "high",
    "The target showed cancelled and later pending. Check persistence across actions and reloads.",
  ],
  failure: [
    "high",
    "Replay did not establish the required cancellation. Review the last order view and available actions.",
  ],
  sign_in: [
    "medium",
    "A sign-in screen appeared. Check the prepared session and access requirements.",
  ],
  blocked_after_pass: [
    "medium",
    "The tester stopped as blocked despite a replay pass. Check whether success feedback was visible before stopping.",
  ],
  finish_without_success: [
    "medium",
    "The tester finished but replay found failure or a blocker. Compare the stopping cue with the recorded result.",
  ],
  budget_after_pass: [
    "medium",
    "Replay confirmed success but a budget ended the run. Review the stopping rule and repeated actions.",
  ],
  infrastructure_failure: [
    "low",
    "The run encountered an infrastructure fault. Check the runner before repeating the attempt.",
  ],
  unverified: [
    "low",
    "Replay was inconclusive. Check the observations, reviewed assertions and reload evidence.",
  ],
  absent: [
    "low",
    "No attempt was recorded. Check batch completeness against the plan.",
  ],
} as const;

type Category = keyof typeof rules;
type Slot = ReturnType<typeof diagnose>["slots"][number];
type Evidence = {
  position: number;
  outcome: Slot["outcome"];
  observations: string[];
};

function witnesses(slot: Slot) {
  const observations = [
    { ref: "initial", state: slot.initial },
    ...slot.steps.map(({ state }, i) => ({ ref: `action ${i + 1}`, state })),
  ];
  if ("confirmation" in slot && slot.confirmation?.source === "coordinator")
    observations.push({
      ref: "coordinator confirmation",
      state: slot.confirmation.state,
    });

  const found: Partial<Record<Category, string[]>> = {};
  let otherPending, targetCancelled;
  for (const { ref, state } of observations) {
    if (state === "sign-in-required") found.sign_in ??= [ref];
    if (state === "neither" || state === "target-only") otherPending = ref;
    if (state === "target-only" || state === "both") targetCancelled = ref;
    if (otherPending && (state === "other-only" || state === "both"))
      found.wrong_order ??= [otherPending, ref];
    if (targetCancelled && (state === "neither" || state === "other-only"))
      found.reversion ??= [targetCancelled, ref];
  }
  const last = [observations.at(-1)!.ref];
  if (slot.outcome === "absent") found.absent = [];
  if (slot.outcome === "unverified") found.unverified = last;
  if (slot.outcome === "infrastructure_failure")
    found.infrastructure_failure = last;
  if (slot.outcome === "failure" && !found.wrong_order && !found.reversion)
    found.failure = last;
  if (slot.stop === "blocked" && slot.outcome === "pass")
    found.blocked_after_pass = last;
  if (slot.stop === "finish" && slot.outcome === "blocked")
    found.finish_without_success = found.sign_in;
  if (slot.stop === "finish" && slot.outcome === "failure")
    found.finish_without_success = found.wrong_order ?? found.reversion ?? last;
  if (
    slot.outcome === "pass" &&
    (slot.stop === "step-limit" ||
      slot.stop === "time-limit" ||
      slot.stop === "token-limit")
  )
    found.budget_after_pass = last;
  return found;
}

function rank(slots: Slot[]) {
  const matches = slots.map(witnesses);
  const findings = [];
  for (const category of Object.keys(rules) as Category[]) {
    const evidence: Evidence[] = [];
    for (const [i, match] of matches.entries()) {
      const observations = match[category];
      if (observations)
        evidence.push({
          position: i + 1,
          outcome: slots[i].outcome,
          observations,
        });
    }
    const count = evidence.length;
    if (!count) continue;
    const [severity, explanation] = rules[category];
    const confidence =
      category === "absent" || category === "unverified"
        ? "low"
        : count > 1
          ? "high"
          : "medium";
    findings.push({
      category,
      severity,
      confidence,
      explanation,
      count,
      denominator: slots.length,
      evidence,
    } as const);
  }
  const priority = { critical: 4, high: 3, medium: 2, low: 1 };
  return findings.sort(
    (a, b) =>
      priority[b.severity] - priority[a.severity] ||
      priority[b.confidence] - priority[a.confidence] ||
      b.count - a.count,
  );
}

export function rankedFindings(args: string[]) {
  try {
    const { version, experiment_id, suite_revision, slots } = diagnose(args);
    if (version !== 2) throw Error();
    return {
      version: 1,
      experiment_id,
      suite_revision,
      planned: slots.length,
      findings: rank(slots),
    };
  } catch {
    throw Error(failure);
  }
}

export function findingsMarkdown(result: ReturnType<typeof rankedFindings>) {
  const lines = [
    `# Ranked findings: ${result.experiment_id}`,
    "",
    `Suite revision: ${result.suite_revision} · Planned slots: ${result.planned}`,
  ];
  if (!result.findings.length) lines.push("", "No findings.");
  for (const finding of result.findings) {
    lines.push(
      "",
      `## ${finding.category.replaceAll("_", " ")}`,
      "",
      `Severity: ${finding.severity} · Confidence: ${finding.confidence} · Slots: ${finding.count}/${finding.denominator}`,
      "",
      finding.explanation,
      "",
    );
    for (const { position, outcome, observations } of finding.evidence)
      lines.push(
        `- Slot ${position}: ${observations.join(" → ") || "no attempt"} · Outcome: ${outcome}`,
      );
  }
  return lines.join("\n");
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const markdown = args.at(-1) === "--markdown";
    if (markdown) args.pop();
    const result = rankedFindings(args);
    console.log(markdown ? findingsMarkdown(result) : JSON.stringify(result));
  } catch {
    console.error(failure);
    process.exitCode = 1;
  }
}
