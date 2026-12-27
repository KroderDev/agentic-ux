import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const smoke = "order-cancellation-smoke";
export const models = "order-cancellation-model-comparison";
export const personas = "order-cancellation-persona-comparison";

export function cancellationSuite(root: string) {
  for (const [before, after] of [
    ["scenarios/lookup.md", "scenarios/cancel-order.md"],
    ["assertions/lookup.yaml", "assertions/cancel-order.yaml"],
    ["personas/new.md", "personas/novice-shopper.md"],
  ]) {
    const path = join(root, after);
    renameSync(join(root, before), path);
    writeFileSync(
      path,
      readFileSync(path, "utf8")
        .replace("lookup", "cancel-order")
        .replace("id: new", "id: novice-shopper"),
    );
  }
  rmSync(join(root, "experiments/search.yaml"));
  addPlans(root);
  rmSync(join(root, `experiments/${personas}.yaml`));
  return root;
}

export function addPlans(root: string) {
  for (const [id, shoppers, slots, repetitions, steps, seconds] of [
    [smoke, "novice-shopper", "baseline", 1, 10, 90],
    [models, "novice-shopper", "baseline, comparison", 2, 20, 180],
    [personas, "novice-shopper, experienced-shopper", "baseline", 2, 20, 180],
  ])
    writeFileSync(
      join(root, `experiments/${id}.yaml`),
      `version: 1
id: ${id}
scenario_ids: [cancel-order]
persona_ids: [${shoppers}]
models: [${slots}]
repetitions: ${repetitions}
budget: {max_steps: ${steps}, timeout_seconds: ${seconds}}
`,
    );
}
