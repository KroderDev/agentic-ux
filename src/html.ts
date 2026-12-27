import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve, sep } from "node:path";
import { validateReport } from "./report.ts";

type Report = ReturnType<typeof validateReport>;
type Slot = Report["slots"][number];

const limit = 1024 * 1024;

function checkedPath(path: string) {
  if (!path || path.split(sep).includes("..")) throw Error("Unsafe path");
  const absolute = resolve(path);
  const parent = dirname(absolute);
  let current = parse(parent).root;
  for (const part of parent.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, part);
    if (!lstatSync(current).isDirectory()) throw Error("Unsafe directory");
  }
  return absolute;
}

function decodeReport(bytes: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return validateReport(JSON.parse(text));
  } catch {
    throw Error("Invalid report input");
  }
}

function readReport(input: string) {
  const path = checkedPath(input);
  const before = lstatSync(path);
  if (!before.isFile() || before.size > limit)
    throw Error("Unsafe report input");
  const file = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(file);
    if (
      !stat.isFile() ||
      stat.size > limit ||
      stat.ino !== before.ino ||
      stat.dev !== before.dev
    )
      throw Error("Unsafe report input");
    const bytes = Buffer.alloc(limit + 1);
    let total = 0;
    while (total <= limit) {
      const count = readSync(file, bytes, total, bytes.length - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > limit) throw Error("Report is too large");
    return decodeReport(bytes.subarray(0, total));
  } finally {
    closeSync(file);
  }
}

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escape(value: string | number) {
  return String(value).replace(/[&<>"']/g, (character) => entities[character]);
}

const labels = {
  success: "Success",
  friction: "Tester friction",
  blockers: "Observed blockers",
  infrastructure_failures: "Infrastructure failures",
  missing_observations: "Missing observations",
} satisfies Record<keyof Report["overall"], string>;

function metrics(counts: Report["overall"]) {
  return `<dl class="metrics">${(Object.keys(labels) as (keyof typeof labels)[])
    .map(
      (key) =>
        `<div><dt>${labels[key]}</dt><dd>${counts[key].numerator}/${counts[key].denominator}</dd></div>`,
    )
    .join("")}</dl>`;
}

function groupName(group: Pick<Slot, "scenario_id" | "persona_id" | "model">) {
  return [group.scenario_id, group.persona_id, group.model].join(" / ");
}

function outcome(slot: Slot) {
  if (slot.outcome === "absent") return "Absent";
  if (slot.outcome === "pass") return "Success";
  return slot.outcome.replaceAll("_", " ");
}

function missing(slot: Slot) {
  return (
    slot.step_count === null || slot.evidence_refs.length <= slot.step_count
  );
}

function finding(slot: Slot) {
  return `${escape(outcome(slot))}${slot.stop === "blocked" ? " · Tester friction" : ""}${missing(slot) ? " · Missing observations" : ""}`;
}

function findingKeys(slot: Slot) {
  return [
    slot.outcome,
    slot.stop === "blocked" ? "friction" : "",
    missing(slot) ? "missing" : "",
  ].filter(Boolean);
}

function slotDetails(slot: Slot, side?: string) {
  return `${side ? `<p><strong>${side}:</strong> ${finding(slot)}</p>` : ""}
    <dl class="facts"><div><dt>Tester stop</dt><dd>${escape(slot.stop ?? "Not recorded")}</dd></div><div><dt>Duration</dt><dd>${slot.duration_ms === null ? "Not recorded" : `${slot.duration_ms} ms`}</dd></div><div><dt>Steps</dt><dd>${slot.step_count ?? "Not recorded"}</dd></div></dl>
    <p class="reference-title">Evidence references</p>${slot.evidence_refs.length ? `<ul class="references">${slot.evidence_refs.map((ref) => `<li><code>${escape(ref)}</code></li>`).join("")}</ul>` : "<p>None recorded.</p>"}`;
}

function sideBySide<T>(
  first: T,
  second: T | undefined,
  item: (value: T, side?: string) => string,
) {
  if (second === undefined) return item(first);
  return `<div class="pair"><div>${item(first, "Report A")}</div><div>${item(second, "Report B")}</div></div>`;
}

function slotList(report: Report, other?: Report) {
  return report.slots
    .map((slot, index) => {
      const counterpart = other?.slots[index];
      const keys = [
        ...findingKeys(slot),
        ...(counterpart ? findingKeys(counterpart) : []),
      ];
      return `<article class="slot" data-group="${escape(groupName(slot))}" data-findings="${escape(keys.join(" "))}">
    <h3>Slot ${index + 1} <span>${escape(groupName(slot))} · repetition ${slot.repetition}</span></h3>
    <details><summary>${counterpart ? `A: ${finding(slot)}<br>B: ${finding(counterpart)}` : finding(slot)}</summary>${sideBySide(slot, counterpart, slotDetails)}</details>
  </article>`;
    })
    .join("\n");
}

function filters(report: Report, paired: boolean) {
  return `<div id="filters" class="panel" hidden>
    <p>Filter the slot list${paired ? " (a finding on either side matches)" : ""}. Summary counts still cover the full plan.</p>
    <div class="controls"><label for="group-filter">Group</label><select id="group-filter"><option value="">All groups</option>${report.groups.map((group) => `<option>${escape(groupName(group))}</option>`).join("")}</select>
    <label for="finding-filter">Finding</label><select id="finding-filter">
    <option value="">All findings</option><option value="pass">Success</option><option value="friction">Tester friction</option>
    <option value="blocked">Observed blocker</option><option value="failure">Failure</option><option value="unverified">Unverified</option>
    <option value="absent">Absent</option><option value="missing">Missing observations</option><option value="infrastructure_failure">Infrastructure failure</option>
    </select></div><p id="selected-group" hidden></p><p role="status" id="filter-status"></p><p id="no-matches" hidden>No planned slots match these filters.</p></div>`;
}

const script = `
const group = document.getElementById("group-filter");
const finding = document.getElementById("finding-filter");
const slots = [...document.querySelectorAll("article[data-findings]")];
function update() {
  const selected = document.getElementById("selected-group");
  selected.hidden = !group.value;
  selected.textContent = "Selected group: " + group.value;
  let visible = 0;
  for (const slot of slots) {
    const matchesGroup = !group.value || group.value === slot.dataset.group;
    const matchesFinding = !finding.value || slot.dataset.findings.split(" ").includes(finding.value);
    slot.hidden = !matchesGroup || !matchesFinding;
    if (!slot.hidden) visible++;
  }
  document.getElementById("filter-status").textContent = "Showing " + visible + " of " + slots.length + " planned slots.";
  document.getElementById("no-matches").hidden = visible !== 0;
}
group.addEventListener("change", update);
finding.addEventListener("change", update);
document.getElementById("filters").hidden = false;
update();
`;

function hash(source: string) {
  return `'sha256-${createHash("sha256").update(source).digest("base64")}'`;
}

const css = `
:root{color-scheme:light;font:100%/1.55 system-ui,sans-serif;color:#12243d;background:#edf2f8}
*{box-sizing:border-box}
body{margin:0;overflow-wrap:anywhere}
main,.intro{max-width:76rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
header{background:#102640;color:#fff;border-bottom:.35rem solid #4cc6b6}
h1,h2,h3,p,dl{margin:0 0 .75rem}
h1{font-size:clamp(2rem,6vw,3.25rem);line-height:1.1}
h2{font-size:1.5rem}
h3{font-size:1rem}
.eyebrow,.reference-title{font-weight:700;letter-spacing:.06em}
.eyebrow{color:#9aede1;text-transform:uppercase}
.slot p:last-child{margin-bottom:0}
.intro code{color:#cfdef1}
.intro a{display:inline-block;min-height:2.75rem;padding:.5rem .75rem;background:#c7f6ed;color:#102640;border-radius:.45rem;font-weight:700}
.intro a:focus-visible{outline-color:#fff}
.panel,.slot{border:1px solid #b8c8da;border-radius:1rem;background:#fff;padding:clamp(.875rem,3vw,1.5rem);margin-bottom:1rem}
.metrics,.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr));gap:.65rem}
.metrics div,.facts div{min-width:0;background:#eaf2f8;padding:.65rem;border-radius:.55rem}
dt{color:#344c66}
dd{margin:0;font-weight:700;font-variant-numeric:tabular-nums}
.metrics dd{font-size:1.35rem;color:#064b52}
.group{padding:.75rem 0;border-top:1px solid #b8c8da}
.group:last-child{padding-bottom:0}
summary{cursor:pointer;font-weight:700;min-height:2.75rem;padding:.55rem;color:#07575f}
details[open]>summary{margin-bottom:.5rem}
.slot h3 span{display:block;color:#344c66;font-weight:400}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}
.pair>div{border:1px solid #b8c8da;padding:.8rem;border-radius:.65rem}
@media(max-width:39rem){.pair{grid-template-columns:minmax(0,1fr)}}
.controls{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:.65rem;margin-bottom:.75rem}
.controls label{font-weight:700}
select{width:100%;min-width:0;min-height:2.75rem;padding:.4rem;font:inherit;color:inherit;background:#fff;border:1px solid #617997;border-radius:.4rem}
@media(max-width:30rem){.controls{grid-template-columns:minmax(0,1fr);gap:.35rem}}
.references{padding-inline-start:1.3rem;margin-bottom:.25rem}
[hidden]{display:none!important}
:focus-visible{outline:3px solid #a33e12;outline-offset:3px}
`;

function provider(report: Report) {
  return `<p>Provider: <strong>${escape(report.provider ?? "unknown")}</strong></p>`;
}

function render(report: Report, other?: Report) {
  const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; style-src ${hash(css)}; script-src ${hash(script)}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UX evidence report</title><style>${css}</style></head>
<body><header><div class="intro"><p class="eyebrow">Offline / UX evidence</p><h1>UX evidence report</h1>
<p>Plan: <strong>${escape(report.experiment_id)}</strong></p>${other ? "" : provider(report)}
<p>Suite revision: <code>${escape(report.suite_revision)}</code></p><a href="#slots">Review planned slots</a></div></header>
<main><section class="panel" aria-labelledby="overall"><h2 id="overall">Overall findings</h2>
<p>Every denominator counts planned slots, including absent slots. Success and tester friction can overlap. An observed blocker is an evaluator outcome; infrastructure failures are tracked separately. Missing observations indicate at least one expected capture is absent.</p>
${other ? "<p>This is a descriptive comparison of matched planned slots, not a statistical ranking or evidence of causality. Matching plans and providers do not establish that artifacts, deployments, or run conditions were identical across reports.</p>" : ""}
${report.provider === "mock" ? "<p>Mock runs check execution plumbing only and do not measure model performance.</p>" : ""}
${sideBySide(report, other, (value, side) => `${side ? `<h3>${side}</h3>${provider(value)}` : ""}${metrics(value.overall)}`)}</section>
<section class="panel" aria-labelledby="groups"><h2 id="groups">Findings by group</h2><p>Groups are scenario / persona / configuration. Configuration labels identify settings for the same model artifact within a replay, not different models.</p>
${report.groups.map((group, index) => `<section class="group"><h3>${escape(groupName(group))}</h3>${sideBySide(group.metrics, other?.groups[index].metrics, (counts, side) => `${side ? `<h4>${side}</h4>` : ""}${metrics(counts)}`)}</section>`).join("\n")}</section>
<section aria-labelledby="slots"><h2 id="slots" tabindex="-1">Planned slots</h2><p>Open a slot to inspect its stop, timing, and inert evidence references.</p>${filters(report, other !== undefined)}${slotList(report, other)}</section>
</main><script>${script}</script></body></html>\n`;
}

function compatible(first: Report, second: Report) {
  if (
    first.experiment_id !== second.experiment_id ||
    /(?:^|-)smoke(?:-|$)/.test(first.experiment_id) ||
    first.suite_revision !== second.suite_revision ||
    first.provider === undefined ||
    first.provider !== second.provider ||
    first.slots.length !== second.slots.length ||
    first.slots.some((slot, index) => {
      const other = second.slots[index];
      return (
        slot.scenario_id !== other.scenario_id ||
        slot.persona_id !== other.persona_id ||
        slot.model !== other.model ||
        slot.repetition !== other.repetition
      );
    })
  )
    throw Error("Incompatible reports");
}

export function writeHtml(
  reportPath: string,
  outputPath: string,
  comparisonPath?: string,
) {
  const report = readReport(reportPath);
  const other =
    comparisonPath === undefined ? undefined : readReport(comparisonPath);
  if (other) compatible(report, other);
  const html = render(report, other);
  const output = openSync(checkedPath(outputPath), "wx", 0o600);
  try {
    fchmodSync(output, 0o600);
    writeFileSync(output, html);
  } finally {
    closeSync(output);
  }
}

if (import.meta.main) {
  try {
    const [input, output, comparison, extra] = process.argv.slice(2);
    if (!input || !output || extra !== undefined)
      throw Error("Invalid arguments");
    writeHtml(input, output, comparison);
  } catch {
    console.error("HTML report failed");
    process.exitCode = 1;
  }
}
