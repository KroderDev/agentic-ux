import { randomUUID } from "node:crypto";
import { readFile, lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createBrowserAdapter } from "./browser.ts";
import { validateResult } from "./contracts.ts";
import { evaluateScripted } from "./evaluation.ts";
import { probe, type Step } from "./probes.ts";
import {
  checks,
  evaluateProbe,
  reviewed,
  type Scenario,
} from "./reference-evaluation.ts";
import { runScripted } from "./scripted.ts";
import { startShop } from "./shop.ts";
import { loadSuite } from "./suite.ts";

const controls = {
  "search-catalog": ["search-clean", "search-target-omitted"],
  "recover-cart-quantity": ["quantity-clean", "quantity-drops-other-line"],
  "find-return-policy": [
    "return-policy-clean",
    "return-policy-wrong-destination",
  ],
  "update-email-preferences": [
    "email-preferences-clean",
    "email-preferences-disables-order-updates",
  ],
} as const;

function summarize(
  variant: string,
  id: Scenario,
  result: ReturnType<typeof validateResult>,
  evidence: Record<string, unknown>,
) {
  const gaps = checks[id]
    .filter((check) => !result.findings.some((f) => f.check_id === check))
    .map((check_id) => ({
      check_id,
      reason: result.evidence_gap ?? "No product view after empty results",
    }));
  return { variant, result, evidence, gaps };
}

export async function runMatrix(
  artifactRoot: string,
  suite_revision: string,
  cancelDigest: string | undefined,
) {
  const root = await lstat(artifactRoot);
  if (!root.isDirectory() || root.mode & 0o077) throw Error("Invalid root");
  const shop = await startShop();
  const cases = [];
  try {
    const browser = createBrowserAdapter({ origin: shop.origin, artifactRoot });
    for (const variant of ["correct", "wrong-order"] as const) {
      const run = await runScripted({ shop, browser, variant, artifactRoot });
      const artifact = JSON.parse(
        await readFile(join(run.artifactDir, "run.json"), "utf8"),
      );
      const { result, evidence } = evaluateScripted(
        run.run_id,
        artifact,
        suite_revision === reviewed ? cancelDigest : undefined,
      );
      cases.push(
        summarize(
          variant,
          "cancel-order",
          validateResult({ ...result, suite_revision }),
          evidence,
        ),
      );
    }
    for (const id of Object.keys(controls) as (keyof typeof controls)[]) {
      for (const variant of controls[id]) {
        const start = performance.now();
        const run_id = randomUUID();
        let steps: Step[] = [];
        let fault = false;
        try {
          steps = await shop.withSession(variant, (session) =>
            browser({ ...session, timeoutMs: 15000 }, ({ ui, fields }) =>
              probe(id, ui, fields),
            ),
          );
        } catch {
          fault = true;
        }
        const evidence: Record<string, unknown> = {};
        const observations = steps.map(({ action, state }, i) => {
          const id = `step-${i + 1}`;
          const evidence_ref = `${run_id}-${id}`;
          evidence[evidence_ref] = { state };
          return { id, action, run_id, evidence_ref };
        });
        const findings = evaluateProbe(id, steps, suite_revision);
        const result = validateResult({
          version: 1,
          run_id,
          scenario_id: id,
          persona_id: "synthetic-customer",
          model: "scripted",
          suite_revision,
          repetition: 1,
          duration_ms: Math.floor(performance.now() - start),
          observations,
          findings,
          ...(findings.length
            ? {
                outcome: findings.some((f) => f.verdict === "failure")
                  ? "failure"
                  : "pass",
              }
            : {
                outcome: fault ? "infrastructure_failure" : "unverified",
                evidence_gap: fault
                  ? "Browser error"
                  : suite_revision !== reviewed
                    ? "Suite requires review"
                    : "Missing or unrecognized evidence",
              }),
        });
        cases.push(summarize(variant, id, result, evidence));
      }
    }
    return { version: 1, kind: "scripted-controls", suite_revision, cases };
  } finally {
    await shop.close();
  }
}

async function main() {
  const root = process.argv[2];
  if (!root || process.argv.length !== 3) throw Error("Expected suite root");
  const suite = loadSuite(root);
  const revision = suite.caseRevision(Object.keys(checks));
  await mkdir(".runs", { recursive: true, mode: 0o700 });
  const report = await runMatrix(
    ".runs",
    revision,
    suite.assertionDigest("cancel-order"),
  );
  await writeFile(
    join(".runs", `${randomUUID()}.json`),
    JSON.stringify(report),
    { mode: 0o600, flag: "wx" },
  );
  console.log(JSON.stringify(report));
  if (
    report.cases.some(
      ({ result }, i) => result.outcome !== (i % 2 ? "failure" : "pass"),
    )
  )
    process.exitCode = 1;
}
if (import.meta.main)
  main().catch(() => {
    console.error("Reference matrix failed");
    process.exitCode = 1;
  });
