import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const experiment = `version: 1
id: search
scenario_ids: [lookup]
persona_ids: [new, expert, casual]
models: [standard, alternate]
repetitions: 2
budget: {max_steps: 20, timeout_seconds: 180}
`;

export function writeSuite(root: string) {
  for (const dir of ["scenarios", "personas", "assertions", "experiments"])
    mkdirSync(join(root, dir));
  writeFileSync(join(root, "experiments/search.yaml"), experiment);
  writeFileSync(
    join(root, "scenarios/lookup.md"),
    `---
version: 1
id: lookup
---
# Search
## Objective
Find a book
## Starting point
Home
## Preconditions
Guest
## Constraints
No purchases
`,
  );
  for (const id of ["new", "expert", "casual"])
    writeFileSync(
      join(root, `personas/${id}.md`),
      `---
version: 1
id: ${id}
---
# Reader
## Experience
Some
## Expectations
Fast
## Behavior
Browse
`,
    );
  writeFileSync(
    join(root, "assertions/lookup.yaml"),
    `version: 1
scenario_id: lookup
checks: [{id: found, expected: Withheld}]
failure: [No match]
blocked: [Unavailable]
evidence: [Screenshot]
`,
  );
}
