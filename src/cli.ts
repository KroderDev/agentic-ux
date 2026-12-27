#!/usr/bin/env node
import pkg from "../package.json" with { type: "json" };

function main(args: string[]) {
  const option = args.length > 1 ? undefined : (args[0] ?? "--help");
  if (option === "--help" || option === "-h") {
    console.log(`Usage: agentic-ux [option]

  -h, --help     Show this help
  -v, --version  Show the package version`);
  } else if (option === "--version" || option === "-v") {
    console.log(pkg.version);
  } else {
    console.error("Invalid arguments. Try agentic-ux --help.");
    process.exitCode = 2;
  }
}

main(process.argv.slice(2));
