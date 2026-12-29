import { isDeepStrictEqual } from "node:util";
import type { loadSuite } from "./suite.ts";
import type { runTester } from "./tester.ts";

export type TesterReport = Awaited<ReturnType<typeof runTester>>;
export const tokenBudget = 8000;

export function confirmationSource(
  { steps, stop }: TesterReport,
  limit: number,
) {
  const cancellation = steps.findLast(
    (s) => s.action === "cancel-target",
  )?.state;
  if (cancellation?.target !== "cancelled" || cancellation.other !== "pending")
    return null;
  const last = steps.at(-1);
  if (last?.action === "reload") return last.state ? "tester" : null;
  if (steps.length < limit && (stop === "finish" || stop === "blocked"))
    return "coordinator";
  return null;
}

export const smoke = "order-cancellation-smoke";
const novice = "novice-shopper";
const experienced = "experienced-shopper";
const both = ["baseline", "comparison"] as const;

function members(id: string) {
  switch (id) {
    case "order-cancellation":
      return {
        personas: [novice, experienced, "exploratory-shopper"],
        models: both,
      };
    case smoke:
      return { personas: [novice], models: ["baseline"] as const };
    case "order-cancellation-model-comparison":
      return { personas: [novice], models: both };
    case "order-cancellation-persona-comparison":
      return { personas: [novice, experienced], models: ["baseline"] as const };
    default:
      throw Error("Unsupported experiment");
  }
}

export function expectedPlan(experiment_id: string, suite_revision: string) {
  const { personas, models } = members(experiment_id);
  const budget =
    experiment_id === smoke
      ? { max_steps: 10, timeout_seconds: 90 }
      : { max_steps: 20, timeout_seconds: 180 };
  const runs = [];
  for (const persona_id of personas)
    for (const model of models)
      for (const repetition of experiment_id === smoke ? [1] : [1, 2])
        runs.push({
          run_id: `${suite_revision}-${runs.length + 1}`,
          scenario_id: "cancel-order",
          persona_id,
          model,
          repetition,
          budget,
        });
  return { version: 1, experiment_id, suite_revision, runs };
}

export function reviewedPlan(
  suite: ReturnType<typeof loadSuite>,
  id = "order-cancellation",
) {
  const plan = suite.plan(id);
  const expected = expectedPlan(id, plan.suite_revision);
  if (!isDeepStrictEqual(plan, expected)) throw Error("Unsupported matrix");
  return expected;
}
