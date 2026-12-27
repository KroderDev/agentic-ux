#!/usr/bin/env node
import pkg from "../package.json" with { type: "json" };
import { loadSuite } from "./suite.ts";

function main(args: string[]) {
  const option = args.length > 1 ? undefined : (args[0] ?? "--help");
  if (option === "--help" || option === "-h") {
    console.log(`Usage: agentic-ux [option]
       agentic-ux validate <suite-dir>
       agentic-ux list <suite-dir>
       agentic-ux plan <suite-dir> <experiment-id>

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
  } else {
    console.error("Invalid arguments. Try agentic-ux --help.");
    process.exitCode = 2;
  }
}

main(process.argv.slice(2));
