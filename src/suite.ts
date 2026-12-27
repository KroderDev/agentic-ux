import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseInput } from "./contracts.ts";

function directory(root: string, dir: string) {
  const path = join(root, dir);
  try {
    if (lstatSync(path).isDirectory()) return readdirSync(path).sort();
  } catch {}
  throw new Error(`${dir}: expected a readable directory, not a link`);
}

function read(root: string, path: string) {
  const file = join(root, path);
  try {
    if (lstatSync(file).isFile())
      return new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(
        readFileSync(file),
      );
  } catch {}
  throw new Error(`${path}: expected a regular UTF-8 file, not a link`);
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function loadSuite(root: string) {
  const hashes = new Map<string, string>();
  function load<K extends Parameters<typeof parseInput>[0]>(
    dir: string,
    kind: K,
  ) {
    const files = new Map<string, ReturnType<typeof parseInput<K>>>();
    for (const name of directory(root, dir)) {
      const path = `${dir}/${name}`;
      const source = read(root, path);
      try {
        const data = parseInput(kind, name, source);
        hashes.set(path, digest(source));
        files.set(name.slice(0, name.lastIndexOf(".")), data);
      } catch (error) {
        throw new Error(`${path}: ${(error as Error).message}`);
      }
    }
    if (!files.size) throw new Error(`${dir}: empty directory`);
    return files;
  }

  directory(root, ".");
  const scenarios = load("scenarios", "scenario");
  const personas = load("personas", "persona");
  const assertions = load("assertions", "assertions");
  const experiments = load("experiments", "experiment");
  for (const id of scenarios.keys())
    if (!assertions.has(id))
      throw new Error(`scenarios/${id}.md: missing assertions/${id}.yaml`);
  for (const id of assertions.keys())
    if (!scenarios.has(id))
      throw new Error(`assertions/${id}.yaml: missing scenarios/${id}.md`);
  for (const [id, experiment] of experiments) {
    for (const scenario of experiment.scenario_ids)
      if (!scenarios.has(scenario))
        throw new Error(`experiments/${id}.yaml: unknown scenario ${scenario}`);
    for (const persona of experiment.persona_ids)
      if (!personas.has(persona))
        throw new Error(`experiments/${id}.yaml: unknown persona ${persona}`);
  }
  function revision(paths: string[]) {
    return digest(
      JSON.stringify(paths.sort().map((path) => [path, hashes.get(path)])),
    );
  }
  function casePaths(ids: string[]) {
    return ids.flatMap((id) => {
      if (!scenarios.has(id)) throw Error("Unknown scenario");
      return [`scenarios/${id}.md`, `assertions/${id}.yaml`];
    });
  }
  function caseRevision(ids: string[]) {
    return revision(casePaths(ids));
  }
  function plan(experiment_id: string) {
    const experiment = experiments.get(experiment_id);
    if (!experiment) throw new Error("experiments: unknown experiment ID");
    const { scenario_ids, persona_ids, models, repetitions, budget } =
      experiment;
    const count =
      scenario_ids.length * persona_ids.length * models.length * repetitions;
    if (count > 10000)
      throw new Error(
        `experiments/${experiment_id}.yaml: plan exceeds 10000 runs`,
      );
    const suite_revision = revision([
      `experiments/${experiment_id}.yaml`,
      ...casePaths(scenario_ids),
      ...persona_ids.map((id) => `personas/${id}.md`),
    ]);
    const runs = [];
    for (const scenario_id of scenario_ids)
      for (const persona_id of persona_ids)
        for (const model of models)
          for (let repetition = 1; repetition <= repetitions; repetition++)
            runs.push({
              run_id: `${suite_revision}-${runs.length + 1}`,
              scenario_id,
              persona_id,
              model,
              repetition,
              budget,
            });
    return { version: 1, suite_revision, experiment_id, runs };
  }

  const list = {
    scenarios: [...scenarios.keys()].sort(),
    personas: [...personas.keys()].sort(),
    experiments: [...experiments.keys()].sort(),
  };
  function brief(scenarioId: string, personaId: string) {
    const scenario = scenarios.get(scenarioId)?.sections;
    const persona = personas.get(personaId)?.sections;
    if (!scenario || !persona) throw Error("Unknown scenario or persona");
    return {
      objective: scenario.Objective,
      startingPoint: scenario["Starting point"],
      persona: {
        experience: persona.Experience,
        expectations: persona.Expectations,
        behavior: persona.Behavior,
      },
    };
  }
  function assertionDigest(scenarioId: string) {
    return hashes.get(`assertions/${scenarioId}.yaml`);
  }
  return { list, plan, brief, assertionDigest, caseRevision };
}
