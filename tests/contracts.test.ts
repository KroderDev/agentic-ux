import assert from "node:assert/strict";
import test from "node:test";
import { parseInput } from "../src/contracts.ts";

const scenario = `---
version: 1
id: cancel-order
---
# Cancel an order
## Objective
Cancel one order.
## Starting point
History
## Preconditions
- Two pending orders
## Constraints
Keep the other order.`;
const persona = `---
version: 1
id: novice-shopper
---
# New shopper
## Experience
First visit
## Expectations
Visible status
## Behavior
Reads dialogs`;

test("Markdown needs matching front matter, one title and each nonblank section exactly once", () => {
  for (const [kind, filename, source, section] of [
    ["scenario", "cancel-order.md", scenario, "Objective"],
    ["persona", "novice-shopper.md", persona, "Experience"],
  ] as const) {
    assert.equal(
      parseInput(kind, filename, source.replaceAll("\n", "\r\n")).title,
      source.split("\n")[4].slice(2),
    );
    assert.throws(() => parseInput(kind, "wrong.md", source));
    for (const invalid of [
      source.slice(4),
      source.replace("version: 1", "version: 2"),
      source.replace("id:", "extra: false\nid:"),
      source.replace(/# .+\n/, ""),
      source.replace(/# .+/, "# "),
      `${source}\n# Extra`,
      source.replace(`## ${section}\n`, ""),
      source.replace(/## .+\n.+/, `## ${section}\n `),
      `${source}\n## ${section}\nAgain`,
      `${source}\n## Extra\nText`,
    ])
      assert.throws(() => parseInput(kind, filename, invalid));
  }
});

const assertions = `version: 1
scenario_id: cancel-order
checks:
  - id: canceled
    expected: Canceled
failure: [Pending]
blocked: [Signed out]
evidence: [History]`;

test("assertions match the scenario and require distinct check IDs and unambiguous YAML", () => {
  const parse = (source: string) =>
    parseInput("assertions", "cancel-order.yaml", source);
  assert.equal(parse(assertions).scenario_id, "cancel-order");
  assert.throws(() => parseInput("assertions", "wrong.yaml", assertions));
  for (const source of [
    assertions.replace(
      "failure:",
      "  - {id: canceled, expected: Other}\nfailure:",
    ),
    assertions.replace("Canceled", "' '"),
    assertions.replace("[History]", "[]"),
    assertions.replace("[History]", "[History, History]"),
    assertions.replace("[Pending]", "[Pending, Pending]"),
    assertions.replace("[Signed out]", "[Signed out, Signed out]"),
    assertions.replace("[Pending]", "&a [Pending]").replace("[History]", "*a"),
    assertions.replace("version: 1", "version: 3"),
    `${assertions}\nversion: 1`,
    `${assertions}\n---\nextra`,
    `${assertions}\nother: false`,
  ])
    assert.throws(() => parse(source));
});

const experiment = {
  version: 1,
  id: "order-cancellation",
  scenario_ids: ["cancel-order"],
  persona_ids: ["novice-shopper", "experienced-shopper", "exploratory-shopper"],
  models: ["baseline", "comparison"],
  repetitions: 2,
  budget: { max_steps: 20, timeout_seconds: 180 },
};

test("experiment slots are unique and budgets and repetitions are positive safe integers", () => {
  const parse = (changes: object) =>
    parseInput(
      "experiment",
      "order-cancellation.yaml",
      JSON.stringify({ ...experiment, ...changes }),
    );
  assert.deepEqual(parse({}), experiment);
  for (const n of [0, -1, 1.5, 2 ** 53, "2"]) {
    assert.throws(() => parse({ repetitions: n }));
    for (const field of ["max_steps", "timeout_seconds"])
      assert.throws(() =>
        parse({ budget: { ...experiment.budget, [field]: n } }),
      );
  }
  for (const field of ["scenario_ids", "persona_ids", "models"]) {
    for (const items of [[], ["a", "a"], ["a--b"], ["A"], ["a/b"]])
      assert.throws(() => parse({ [field]: items }));
  }
  for (const changes of [
    { version: 2 },
    { version: "1" },
    { extra: true },
    { id: "other" },
  ])
    assert.throws(() => parse(changes));
});
