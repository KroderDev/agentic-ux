import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createBrowserAdapter, type BrowserUI } from "./browser.ts";
import {
  confirmationSource,
  reviewedPlan,
  smoke,
  tokenBudget,
  type TesterReport,
} from "./cancellation.ts";
import { observe } from "./scripted.ts";
import { localSlots } from "./llama.ts";
import { startShop } from "./shop.ts";
import { loadSuite } from "./suite.ts";
import { type Provider, runTester } from "./tester.ts";

function mock(): Provider {
  return async ({ history }) => ({
    decision: { action: ["cancel-target", "reload", "finish"][history.length] },
    usage: { input: 1, output: 1 },
  });
}

export async function confirmCancellation(
  ui: BrowserUI,
  report: TesterReport,
  limit: number,
  deadline: number,
) {
  const source = confirmationSource(report, limit);
  if (!source) return null;
  if (source === "tester") return { source, step: report.steps.length };
  const remaining = Math.floor(deadline - performance.now());
  if (remaining < 1) return null;
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(), remaining);
  try {
    await Promise.race([ui.reload(), timeout.promise]);
    if (performance.now() >= deadline) throw Error();
    const state = observe(await Promise.race([ui.read(), timeout.promise]));
    return { source, state: performance.now() < deadline ? state : null };
  } catch {
    return { source, state: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function runPilot(args: string[], env: NodeJS.ProcessEnv) {
  return pilot(args, env, false);
}

export async function runVerifiedPilot(args: string[], env: NodeJS.ProcessEnv) {
  return pilot(args, env, true);
}

async function pilot(
  args: string[],
  env: NodeJS.ProcessEnv,
  verified: boolean,
) {
  const [mode, root, output, id] = args;
  if (
    args.length > 4 ||
    (id === smoke && mode !== "mock") ||
    !root ||
    !output ||
    (mode !== "llama" && mode !== "ollama" && mode !== "mock")
  )
    throw Error("Invalid arguments");
  const slots = mode === "mock" ? undefined : localSlots(env, mode);
  const suite = loadSuite(root);
  const plan = reviewedPlan(suite, id);
  const schedule = plan.runs.map((run) => {
    const brief = suite.brief(run.scenario_id, run.persona_id);
    const slot = slots?.[run.model] ?? {
      revision: "mock-v1",
      configuration: "mock-v1",
      temperature: null,
      provider: mock,
    };
    return { run, brief, slot };
  });
  await mkdir(output, { mode: 0o700 });
  const shop = await startShop();
  try {
    const browser = createBrowserAdapter({
      origin: shop.origin,
      artifactRoot: output,
      concurrency: 1,
    });
    for (const [index, { run, brief, slot }] of schedule.entries()) {
      const attempt_id = randomUUID();
      const start = performance.now();
      const timeoutMs = run.budget.timeout_seconds * 1000;
      const deadline = start + timeoutMs - 2000;
      const signal = AbortSignal.timeout(timeoutMs);
      let artifactDir: string | undefined;
      let report;
      let confirmation: Awaited<ReturnType<typeof confirmCancellation>> = null;
      try {
        report = await shop.withSession("correct", (session) =>
          browser({ ...session, timeoutMs, signal }, async (context) => {
            artifactDir = context.artifactDir;
            const remaining = Math.floor(deadline - performance.now());
            if (remaining < 1) throw Error();
            const result = await runTester(context.ui, brief, slot.provider(), {
              maxSteps: run.budget.max_steps,
              maxTokens: tokenBudget,
              timeoutMs: remaining,
            });
            if (verified)
              confirmation = await confirmCancellation(
                context.ui,
                result,
                run.budget.max_steps,
                deadline,
              );
            return result;
          }),
        );
      } catch {
        confirmation = null;
        report = {
          steps: [],
          usage: { input: 0, output: 0 },
          stop: signal.aborted ? "time-limit" : "browser-error",
        };
      }
      artifactDir ??= await mkdtemp(join(output, "run-"));
      const record = {
        attempt_id,
        position: index + 1,
        experiment_id: plan.experiment_id,
        suite_revision: plan.suite_revision,
        planned: run,
        model_revision: slot.revision,
        configuration: slot.configuration,
        temperature: slot.temperature,
        cost: null,
        duration_ms: Math.floor(performance.now() - start),
        report,
        ...(verified ? { policy: "required-reload", confirmation } : {}),
      };
      await writeFile(
        join(artifactDir, "run.json"),
        JSON.stringify(record, null, 2),
        { mode: 0o600, flag: "wx" },
      );
    }
  } finally {
    await shop.close();
  }
}

if (import.meta.main)
  runPilot(process.argv.slice(2), process.env).catch(() => {
    console.error("Pilot failed");
    process.exitCode = 1;
  });
