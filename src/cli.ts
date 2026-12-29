#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { reviewedPlan, smoke } from "./cancellation.ts";
import { writeHtml } from "./html.ts";
import { localSlots } from "./llama.ts";
import { providerMatrix } from "./matrix.ts";
import { boundedSuite, writeReport } from "./report.ts";
import { loadSuite } from "./suite.ts";

function report(root: string, id: string, batch: string, target: string) {
  writeReport([root, batch, target, id]);
  const json = resolve(target, "report.json");
  writeHtml(json, resolve(target, "report.html"));
  return json;
}

async function run([command, root, id, mode, target]: string[]) {
  if (mode !== "mock" && mode !== "llama" && mode !== "ollama") return usage();
  const output = resolve(target);
  const batch = join(output, "batch");
  if (realpathSync.native(dirname(output)) !== dirname(output)) throw Error();
  reviewedPlan(boundedSuite(root, output), id);
  if (mode !== "mock") {
    if (id === smoke) throw Error();
    localSlots(process.env, mode);
  }
  const { runPilot, runVerifiedPilot } = await import("./pilot.ts");
  mkdirSync(output, { mode: 0o700 });
  if (command === "verify") {
    await runVerifiedPilot([mode, root, batch, id], process.env);
    const { diagnose } = await import("./diagnose.ts");
    const result = diagnose([root, id, batch]);
    if (result.version !== 2 || result.summary.absent) throw Error();
    return checkStops(
      result.slots.map((slot) =>
        "confirmation" in slot &&
        slot.confirmation?.source === "coordinator" &&
        slot.confirmation.state === null
          ? "browser-error"
          : slot.stop,
      ),
    );
  }
  await runPilot([mode, root, batch, id], process.env);
  const json = report(root, id, batch, join(output, "report"));
  const { slots }: { slots: { stop: string }[] } = JSON.parse(
    readFileSync(json, "utf8"),
  );
  checkStops(slots.map((slot) => slot.stop));
}

function checkStops(stops: (string | null)[]) {
  if (stops.includes("browser-error")) {
    console.error(
      "Browser failed. Check playwright install --only-shell chromium.",
    );
    process.exitCode = 1;
  } else if (
    stops.some(
      (stop) =>
        stop === "provider-error" ||
        stop === "invalid-response" ||
        stop === "invalid-usage",
    )
  )
    throw Error();
}

function configPath(file: string) {
  const path = resolve(file);
  if (realpathSync.native(path) !== path) throw Error();
  return path;
}

async function main(args: string[]) {
  const option = args.length > 1 ? undefined : (args[0] ?? "--help");
  if (option === "--help" || option === "-h") {
    console.log(`Usage: agentic-ux [option]
       agentic-ux validate <suite-dir>
       agentic-ux list <suite-dir>
       agentic-ux plan <suite-dir> <experiment-id>
       agentic-ux run <suite> <experiment> <mock|llama|ollama> <new-directory>
       agentic-ux verify <suite> <experiment> <mock|llama|ollama> <new-directory>
       agentic-ux replay <suite> <experiment> <batch> <new-report-directory>
       agentic-ux diagnose <suite> <experiment> <batch>
       agentic-ux findings <suite> <experiment> <batch> [--markdown]
       agentic-ux capacities <suite> <experiment> <left> <right>
       agentic-ux html <report.json> <new.html> [second.json]
       agentic-ux matrix <suite> <experiment> <batch1> <batch2> [more...]
       agentic-ux app <origin> <config-json>
       agentic-ux explore <origin> <configPath>
       agentic-ux visual <baselineOrigin> <candidateOrigin> <configPath>

  -h, --help     Show this help
  -v, --version  Show the package version`);
  } else if (option === "--version" || option === "-v") {
    console.log(pkg.version);
  } else if (
    (args.length === 2 && ["validate", "list"].includes(args[0])) ||
    (args.length === 3 && args[0] === "plan")
  ) {
    try {
      const suite = loadSuite(args[1]);
      if (args[0] === "plan") console.log(JSON.stringify(suite.plan(args[2])));
      else if (args[0] === "list") console.log(JSON.stringify(suite.list));
      else console.log(JSON.stringify({ valid: true }));
    } catch (error) {
      console.error((error as Error).message);
      process.exitCode = 1;
    }
  } else if (
    args.includes("") ||
    ([
      "diagnose",
      "visual",
      "verify",
      "findings",
      "capacities",
      "explore",
    ].includes(args[0]) &&
      args.some((arg) => !arg.trim()))
  ) {
    usage();
  } else if (args[0] === "diagnose" && args.length === 4) {
    try {
      const { diagnose } = await import("./diagnose.ts");
      console.log(JSON.stringify(diagnose(args.slice(1))));
    } catch {
      console.error("Diagnosis failed");
      process.exitCode = 1;
    }
  } else if (args[0] === "findings") {
    const markdown = args.at(-1) === "--markdown";
    const inputs = args.slice(1, 4);
    if (args.length !== (markdown ? 5 : 4) || inputs.includes("--markdown"))
      return usage();
    const { rankedFindings, findingsMarkdown } = await import("./findings.ts");
    const result = rankedFindings(inputs);
    console.log(markdown ? findingsMarkdown(result) : JSON.stringify(result));
  } else if (args[0] === "capacities" && args.length === 5) {
    const { compareCapacities } = await import("./capacities.ts");
    try {
      console.log(JSON.stringify(compareCapacities(args.slice(1))));
    } catch {
      console.error("Capacity comparison failed");
      process.exitCode = 1;
    }
  } else if (["app", "explore"].includes(args[0]) && args.length === 3) {
    const explore = args[0] === "explore";
    const check = explore
      ? (await import("./explore.ts")).exploreApp
      : (await import("./app.ts")).checkApp;
    try {
      const result = await check(args[1], configPath(args[2]));
      console.log(JSON.stringify(result));
      if (result.outcome !== "pass")
        process.exitCode = explore && result.outcome === "unverified" ? 3 : 1;
    } catch {
      console.error("Invalid app input");
      process.exitCode = 2;
    }
  } else if (args[0] === "visual" && args.length === 4) {
    const { compareVisual, visualExitCode } = await import("./visual.ts");
    try {
      const result = await compareVisual(args[1], args[2], configPath(args[3]));
      console.log(JSON.stringify(result));
      process.exitCode = visualExitCode(result);
    } catch {
      console.error("Invalid visual input");
      process.exitCode = 2;
    }
  } else if (args[0] === "matrix" && args.length >= 5 && args.length <= 35) {
    console.log(JSON.stringify(providerMatrix(args.slice(1))));
  } else if (args[0] === "html" && [3, 4].includes(args.length)) {
    writeHtml(args[1], args[2], args[3]);
  } else if (args[0] === "replay" && args.length === 5) {
    report(args[1], args[2], args[3], args[4]);
  } else if (["run", "verify"].includes(args[0]) && args.length === 5) {
    await run(args);
  } else {
    usage();
  }
}

function usage() {
  console.error("Invalid arguments. Try agentic-ux --help.");
  process.exitCode = 2;
}

main(process.argv.slice(2)).catch(() => {
  const command = process.argv[2];
  const name =
    command === "html" ? "HTML" : command[0].toUpperCase() + command.slice(1);
  console.error(`${name} failed`);
  process.exitCode = 1;
});
