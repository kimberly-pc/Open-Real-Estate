#!/usr/bin/env node
// ORE CLI — create, validate, and analyze .ore files.
// Wraps the published JSON Schema (/spec/schema) and the reference engine
// (/engine): the same checks the browser viewer runs, packaged for the shell.
//
//   ore init deal.ore
//   ore validate deal.ore [more.ore | dir ...]
//   ore summarize deal.ore [more.ore ...] [--json]
//   ore compute deal.ore
//
// In-repo: node validator/cli.mjs <command> ...  (or npm run cli -- <command> ...)

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync, openSync, closeSync, unlinkSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, lint, ENGINE_VERSION, STATED_METRIC_LABELS } from "../engine/dist/index.js";
import { createStarterDeal } from "./starter-deal.js";
import { dealTape, tapeToTSV } from "./tape.mjs";
import { workbookWithTape } from "./xlsx.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const CLI_VERSION = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;

// ---------- shared plumbing ----------

function buildSchemaValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const schemaDir = join(root, "spec", "schema");
  for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json"))) {
    ajv.addSchema(JSON.parse(readFileSync(join(schemaDir, f), "utf8")));
  }
  return ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
}

// Expand args to a flat list of .ore files (directories are scanned one level).
// .ore.json is accepted too, for tools that refuse unknown extensions.
function collectFiles(args) {
  const files = [];
  for (const a of args) {
    let st;
    try {
      st = statSync(a);
    } catch {
      fail(`No such file or directory: ${a}`);
    }
    if (st.isDirectory()) {
      const found = readdirSync(a).filter((f) => f.endsWith(".ore") || f.endsWith(".ore.json")).sort();
      if (found.length === 0) fail(`No .ore files in directory: ${a}`);
      files.push(...found.map((f) => join(a, f)));
    } else {
      files.push(a);
    }
  }
  return files;
}

// Parse + schema + lint. Returns { deal, schemaErrors, problems } — deal is null
// only when the file isn't JSON at all.
function checkFile(path, validateSchema) {
  let deal;
  try {
    deal = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return { deal: null, schemaErrors: [], problems: [], parseError: `Not valid JSON: ${e.message}. A .ore file is standard JSON — check for trailing commas or comments.` };
  }
  const schemaErrors = validateSchema(deal) ? [] : validateSchema.errors.map((e) => `${e.instancePath || "/"} ${e.message}`);
  return { deal, schemaErrors, problems: lint(deal), parseError: null };
}

// error = invalid file. warning (including the legacy `advice` code) prints and does not fail.
function isLintError(p) {
  return p.severity ? p.severity === "error" : p.code !== "advice";
}

function formatProblem(p) {
  return `${p.code}: ${p.path ? p.path + " " : ""}${p.message}`;
}

function isBlocked(r) {
  return r.parseError != null || r.schemaErrors.length > 0 || r.problems.some(isLintError);
}

function fail(msg) {
  console.error(`error: ${msg}`);
  process.exit(2);
}

// ---------- init ----------

function cmdInit(args) {
  const [target] = args;
  if (args.length !== 1 || target.startsWith("-") || !/\.ore(\.json)?$/i.test(target)) {
    fail("Usage: ore init <file.ore | file.ore.json>");
  }

  const text = JSON.stringify(createStarterDeal(), null, 2) + "\n";
  let file;
  try {
    // Exclusive creation protects existing files even when two commands race.
    file = openSync(target, "wx");
  } catch (error) {
    if (error.code === "EEXIST") fail("File already exists: " + target);
    fail("Could not create " + target + ": " + error.message);
  }

  try {
    try {
      writeFileSync(file, text, "utf8");
    } finally {
      closeSync(file);
    }
  } catch (error) {
    try {
      unlinkSync(target);
    } catch (cleanupError) {
      fail("Could not write " + target + ": " + error.message + ". Cleanup failed: " + cleanupError.message);
    }
    fail("Could not write " + target + ": " + error.message);
  }

  console.log("wrote " + target + " (starter deal with placeholder figures)");
}

// ---------- stated claims ----------

const RATE_CLAIMS = new Set(["capRatePercent", "unleveredIrrPercent", "leveredIrrPercent"]);

// One line per claim in statedSummaryCheck: [status, text].
function claimLines(check) {
  const lines = [];
  for (const [key, label] of Object.entries(STATED_METRIC_LABELS)) {
    const c = check?.[key];
    if (!c) continue;
    const rate = RATE_CLAIMS.has(key);
    const show = (v) => (rate ? `${v}%` : money(v));
    const head = `${label}: file says ${show(c.stated)}`;
    if (c.status === "not_comparable") {
      lines.push([c.status, `${head}, not comparable (${c.reason})`]);
      continue;
    }
    const sign = c.variance > 0 ? "+" : c.variance < 0 ? "-" : "";
    const diff = rate ? `${Math.abs(c.variance)} points` : money(Math.abs(c.variance));
    const allowed = rate ? `${c.toleranceAllowed} points` : money(c.toleranceAllowed);
    const verdict = c.status === "outside_tolerance" ? "outside" : "within";
    const source = c.toleranceSource === "file" ? ", set by the file" : "";
    lines.push([c.status, `${head}, engine ${show(c.computed)} (${sign}${diff}; ${verdict} tolerance ${allowed}${source})`]);
  }
  return lines;
}

// A claim that does not reproduce is a warning: it never changes the exit code.
function validateClaims(deal) {
  let check;
  try {
    check = computeAll(deal).statedSummaryCheck;
  } catch (error) {
    return [`stated_summary_unchecked: the engine could not compute this file (${error.message})`];
  }
  const code = { outside_tolerance: "stated_summary_variance", within_tolerance: "stated_summary_ok", not_comparable: "stated_summary_not_comparable" };
  return claimLines(check).map(([status, text]) => `${code[status]}: ${text}`);
}

// ---------- validate ----------

function cmdValidate(paths) {
  const validateSchema = buildSchemaValidator();
  let failures = 0;
  for (const path of collectFiles(paths)) {
    const r = checkFile(path, validateSchema);
    const name = basename(path);
    if (isBlocked(r)) {
      failures++;
      console.error(`FAIL  ${name}`);
      if (r.parseError) console.error(`      ${r.parseError}`);
      for (const e of r.schemaErrors) console.error(`      schema: ${e}`);
      for (const p of r.problems.filter(isLintError)) console.error(`      ${formatProblem(p)}`);
    } else {
      console.log(`PASS  ${name}`);
    }
    for (const p of (r.problems ?? []).filter((p) => !isLintError(p))) {
      console.log(`      ${formatProblem(p)}`);
    }
    if (!isBlocked(r) && r.deal.statedSummary) {
      for (const line of validateClaims(r.deal)) console.log(`      ${line}`);
    }
  }
  process.exit(failures === 0 ? 0 : 1);
}

// ---------- summarize ----------

const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const money = (v) => (v == null ? "—" : usd0.format(v));
const num = (v) => (v == null ? "—" : nf0.format(v));
const pct = (v, d = 1) => (v == null ? "—" : `${v.toFixed(d)}%`);
const rentPSF = (v) => (v == null ? "—" : `$${v.toFixed(2)}/SF/mo`);

function summarizeOne(path, out) {
  const p = out.property, o = out.occupancy, r = out.rent, lm = out.leaseMetrics;
  const lines = [];
  lines.push(`${basename(path)} — ${p.name}, ${p.cityState}`);
  const phys = [`${num(p.buildingSF)} SF`];
  if (p.yearBuilt != null) phys.push(`built ${p.yearBuilt}`);
  if (p.clearHeightFt != null) phys.push(`${p.clearHeightFt} ft clear`);
  lines.push(`  Building       ${phys.join(" · ")}`);
  lines.push(`  Occupancy      ${pct(o.occupancyPercent)} (${num(o.occupiedSF)} SF occupied, ${num(o.vacantSF)} SF vacant)`);
  if (lm.waltYearsByRent != null) {
    lines.push(`  WALT           ${lm.waltYearsByRent.toFixed(1)} yrs by rent · roll next 12 mo: ${pct(lm.rollNext12ByRentPercent)} of rent`);
  }
  const vsMkt = r.inPlaceVsMarketPercent == null ? "" : ` (${r.inPlaceVsMarketPercent >= 0 ? "+" : ""}${r.inPlaceVsMarketPercent.toFixed(1)}% vs market)`;
  lines.push(`  In-place rent  ${rentPSF(r.inPlaceWARentPerSFPerMonth)} · market ${rentPSF(r.marketRentPerSFPerMonth)}${vsMkt}`);
  lines.push(`  Year 1 NOI     ${money(out.noi.year1NOI)}${out.noi.stabilizedAtMarketNOI != null ? ` · stabilized at market ${money(out.noi.stabilizedAtMarketNOI)}` : ""}`);
  if (out.directCap) {
    lines.push(`  Direct cap     ${money(out.directCap.indicatedValue)} (${money(out.directCap.perSF)}/SF @ ${pct(out.directCap.capRatePercent, 2)}, ${out.directCap.basis})`);
  }
  if (out.dcf) {
    lines.push(`  DCF            ${money(out.dcf.indicatedValue)} (${money(out.dcf.perSF)}/SF @ ${pct(out.dcf.discountRatePercent, 2)} discount, ${Math.round(out.dcf.holdMonths / 12)}-yr hold)`);
  }
  if (out.concluded.value != null) {
    lines.push(`  Concluded      ${money(out.concluded.value)} (${out.concluded.source})`);
  }
  const rets = [];
  if (out.returns.unlevered?.irrPercent != null) rets.push(`${pct(out.returns.unlevered.irrPercent)} unlevered IRR`);
  if (out.returns.levered?.irrPercent != null) rets.push(`${pct(out.returns.levered.irrPercent)} levered IRR`);
  if (rets.length) lines.push(`  Returns        ${rets.join(" · ")}`);
  const claims = claimLines(out.statedSummaryCheck);
  if (claims.length) {
    const check = out.statedSummaryCheck;
    lines.push(`  Stated claims  basis ${check.basis}, period ${check.period}`);
    const flag = { outside_tolerance: "DIFFERS", within_tolerance: "ok     ", not_comparable: "n/a    " };
    for (const [status, text] of claims) lines.push(`    ${flag[status]}      ${text}`);
  }
  lines.push(`  Warnings       ${out.warnings.length}${out.warnings.length ? " (see `compute` output for detail)" : ""}`);
  return lines.join("\n");
}

function cmdSummarize(paths, asJson) {
  const validateSchema = buildSchemaValidator();
  const results = [];
  for (const path of collectFiles(paths)) {
    const r = checkFile(path, validateSchema);
    if (isBlocked(r)) {
      console.error(`error: ${basename(path)} fails validation — run \`validate\` for detail.`);
      process.exit(1);
    }
    results.push({ path, out: computeAll(r.deal) });
  }
  if (asJson) {
    const strip = ({ path, out }) => ({
      file: basename(path),
      property: out.property,
      occupancy: out.occupancy,
      leaseMetrics: out.leaseMetrics,
      rent: out.rent,
      noi: out.noi,
      directCap: out.directCap,
      dcf: out.dcf,
      returns: out.returns,
      concluded: out.concluded,
      ...(out.statedSummaryCheck ? { statedSummaryCheck: out.statedSummaryCheck } : {}),
      warningCount: out.warnings.length,
    });
    const payload = results.map(strip);
    console.log(JSON.stringify(payload.length === 1 ? payload[0] : payload, null, 2));
  } else {
    console.log(results.map(({ path, out }) => summarizeOne(path, out)).join("\n\n"));
  }
}

// ---------- compute ----------

function cmdCompute(paths) {
  if (paths.length !== 1) fail("compute takes exactly one .ore file.");
  const validateSchema = buildSchemaValidator();
  const r = checkFile(paths[0], validateSchema);
  if (isBlocked(r)) {
    console.error(`error: ${basename(paths[0])} fails validation — run \`validate\` for detail.`);
    process.exit(1);
  }
  console.log(JSON.stringify(computeAll(r.deal), null, 2));
}

// ---------- tape ----------

function loadValid(path) {
  const validateSchema = buildSchemaValidator();
  const r = checkFile(path, validateSchema);
  if (isBlocked(r)) {
    console.error(`error: ${basename(path)} fails validation — run \`validate\` for detail.`);
    process.exit(1);
  }
  return r.deal;
}

function cmdTape(paths, asJson, withEngine) {
  if (paths.length !== 1) fail("tape takes exactly one .ore file.");
  const deal = loadValid(paths[0]);
  const rows = dealTape(deal, withEngine ? computeAll(deal) : null);
  process.stdout.write(asJson ? JSON.stringify(rows, null, 1) + "\n" : tapeToTSV(rows));
}

// ---------- excel ----------

function cmdExcel(paths, out, withEngine) {
  if (paths.length !== 1) fail("excel takes exactly one .ore file.");
  const target = out ?? basename(paths[0]).replace(/\.ore(\.json)?$/i, "") + ".xlsx";
  const macro = /\.xlsm$/i.test(target);
  if (!macro && !/\.xlsx$/i.test(target)) fail("output file must end in .xlsx (or .xlsm for the macro-enabled workbook).");
  const template = join(root, "excel", macro ? "ORE-Workbook.xlsm" : "ORE-Workbook.xlsx");
  if (!existsSync(template)) fail(`workbook template not found at ${template}`);
  const deal = loadValid(paths[0]);
  const rows = dealTape(deal, withEngine ? computeAll(deal) : null);
  writeFileSync(target, workbookWithTape(readFileSync(template), rows));
  console.log(`wrote ${target} (${rows.length} tape rows${withEngine ? ", engine outputs included for the Check sheet" : ""})`);
}

// ---------- entry ----------

const USAGE = `ORE validator CLI v${CLI_VERSION} (engine v${ENGINE_VERSION})

Usage:
  ore init <file.ore | file.ore.json>   Create a starter deal with placeholder
                                        figures. Existing files are protected.
  ore validate <file.ore | dir> [...]   Check files against the JSON Schema and
                                        structural rules. Exit 0 = all pass.
  ore summarize <file.ore> [...] [--json]
                                        Key metrics per deal: occupancy, WALT,
                                        rents, NOI, value, returns.
  ore compute <file.ore>                Full reference-engine output as JSON
                                        (pipe to jq).
  ore tape <file.ore> [--engine] [--json]
                                        The file as a two-column data tape
                                        (path, value), tab-separated; --engine
                                        appends reference-engine outputs under
                                        $engine.*
  ore excel <file.ore> [-o out.xlsx|out.xlsm] [--no-engine]
                                        A copy of the ORE Excel workbook with
                                        the deal loaded: printable reader
                                        sheets, the engine rebuilt in native
                                        formulas, and a Check sheet comparing
                                        it to this engine's outputs.
  ore --version                         Print version.

A .ore file is standard JSON; the schema lives in /spec/schema and the engine
methodology is open source in /engine.`;

const argv = process.argv.slice(2);
if (argv.includes("--version") || argv.includes("-v")) {
  console.log(`@ore-format/cli ${CLI_VERSION} (engine ${ENGINE_VERSION})`);
  process.exit(0);
}
const [command, ...rest0] = argv;
if (command === "init") {
  if (rest0.length === 1 && ["--help", "-h"].includes(rest0[0])) {
    console.log(USAGE);
  } else {
    cmdInit(rest0);
  }
  process.exit(0);
}
let outPath = null;
const rest = [];
for (let i = 0; i < rest0.length; i++) {
  if (rest0[i] === "-o" || rest0[i] === "--out") outPath = rest0[++i] ?? fail("-o needs a file name.");
  else rest.push(rest0[i]);
}
const asJson = rest.includes("--json");
const paths = rest.filter((a) => !a.startsWith("--"));

if (!command || command === "help" || command === "--help" || command === "-h") {
  console.log(USAGE);
  process.exit(command ? 0 : 2);
}
if (!["validate", "summarize", "compute", "tape", "excel"].includes(command)) {
  fail(`Unknown command: ${command}. Run \`ore help\` for usage.`);
}
if (paths.length === 0) fail(`${command} needs at least one .ore file. Run \`ore help\` for usage.`);

switch (command) {
  case "validate":
    cmdValidate(paths);
    break;
  case "summarize":
    cmdSummarize(paths, asJson);
    break;
  case "compute":
    cmdCompute(paths);
    break;
  case "tape":
    cmdTape(paths, asJson, rest.includes("--engine"));
    break;
  case "excel":
    cmdExcel(paths, outPath, !rest.includes("--no-engine"));
    break;
}
