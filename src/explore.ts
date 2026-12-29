import { exploreApp } from "./app.ts";

export { exploreApp };

if (import.meta.main) {
  try {
    if (process.argv.length !== 4) throw new Error();
    const result = await exploreApp(process.argv[2], process.argv[3]);
    console.log(JSON.stringify(result));
    process.exitCode = { pass: 0, failure: 1, unverified: 3 }[result.outcome];
  } catch {
    console.error("Invalid app input");
    process.exitCode = 2;
  }
}
