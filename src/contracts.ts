import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import { parseDocument } from "yaml";

const ajv = new Ajv({ ownProperties: true });

function schema<T>(name: string) {
  const url = new URL(`../schemas/v1/${name}.schema.json`, import.meta.url);
  const validate = ajv.compile<T>(JSON.parse(readFileSync(url, "utf8")));
  return (data: unknown) => {
    if (!validate(data))
      throw new Error(`Invalid ${name}: ${ajv.errorsText(validate.errors)}`);
    return data;
  };
}

const experiment = schema<{
  version: 1;
  id: string;
  scenario_ids: string[];
  persona_ids: string[];
  models: string[];
  repetitions: number;
  budget: { max_steps: number; timeout_seconds: number };
}>("experiment");

function yaml(source: string): unknown {
  const doc = parseDocument(source, {
    prettyErrors: false,
    stringKeys: true,
    resolveKnownTags: false,
  });
  if (doc.errors.length || doc.warnings.length) throw new Error("Invalid YAML");
  try {
    return doc.toJS({ maxAliasCount: 0 });
  } catch {
    throw new Error("Invalid YAML");
  }
}

const assertions = schema<{
  version: 1;
  scenario_id: string;
  checks: { id: string; expected: string }[];
  failure: string[];
  blocked: string[];
  evidence: string[];
}>("assertions");

function unique(ids: string[]) {
  const set = new Set(ids);
  if (set.size !== ids.length) throw new Error("Duplicate ID");
  return set;
}

type Markdown = {
  front_matter: { version: 1; id: string };
  title: string;
  sections: Record<string, string>;
};

function markdown(source: string) {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const end = lines.indexOf("---", 1);
  if (lines[0] !== "---" || end < 0) throw new Error("Missing front matter");
  const front_matter = yaml(lines.slice(1, end).join("\n"));
  const [heading, ...parts] = lines
    .slice(end + 1)
    .join("\n")
    .trim()
    .split(/^##(?:[ \t]+|$)/m);
  if (!/^# [^\n]+$/.test(heading.trim())) throw new Error("Expected one title");
  const sections = new Map<string, string>();
  for (const part of parts) {
    const [name, ...body] = part.split("\n");
    if (sections.has(name.trim()) || /^#(?:\s|$)/m.test(part))
      throw new Error("Repeated heading");
    sections.set(name.trim(), body.join("\n").trim());
  }
  return {
    front_matter,
    title: heading.trim().slice(2).trim(),
    sections: Object.fromEntries(sections),
  };
}

const inputs = {
  experiment,
  assertions,
  scenario: schema<Markdown>("scenario"),
  persona: schema<Markdown>("persona"),
};
type Kind = keyof typeof inputs;

export function parseInput<K extends Kind>(
  kind: K,
  filename: string,
  source: string,
): ReturnType<(typeof inputs)[K]>;
export function parseInput(kind: Kind, filename: string, source: string) {
  const isMarkdown = kind === "scenario" || kind === "persona";
  const data = inputs[kind](isMarkdown ? markdown(source) : yaml(source));
  if ("checks" in data) unique(data.checks.map((check) => check.id));
  const metadata = "front_matter" in data ? data.front_matter : data;
  const id = "scenario_id" in metadata ? metadata.scenario_id : metadata.id;
  if (filename !== `${id}.${isMarkdown ? "md" : "yaml"}`)
    throw new Error("Filename mismatch");
  return data;
}

const result = schema<{
  version: 1;
  run_id: string;
  scenario_id: string;
  suite_revision: string;
  persona_id: string;
  model: string;
  repetition: number;
  duration_ms: number;
  outcome:
    | "pass"
    | "failure"
    | "blocked"
    | "infrastructure_failure"
    | "unverified";
  observations: {
    run_id: string;
    id: string;
    action: string;
    evidence_ref: string;
  }[];
  findings: {
    check_id: string;
    verdict: "pass" | "failure";
    observation_id: string;
  }[];
  evidence_gap?: string;
}>("result");

export function validateResult(value: unknown) {
  const data = result(value);
  const ids = unique(data.observations.map((item) => item.id));
  unique(data.findings.map((item) => item.check_id));
  if (data.observations.some((item) => item.run_id !== data.run_id))
    throw new Error("Observation from another run");
  if (data.findings.some((item) => !ids.has(item.observation_id)))
    throw new Error("Missing observation");
  const failed = data.findings.some((item) => item.verdict === "failure");
  if (failed !== (data.outcome === "failure"))
    throw new Error("Inconsistent outcome");
  return data;
}
