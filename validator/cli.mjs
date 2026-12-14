#!/usr/bin/env node
// ORE CLI — create, validate, and analyze .ore files.
// Wraps the published JSON Schema (/spec/schema) and the reference engine
// (/engine): the same checks the browser viewer runs, packaged for the shell.
//
//   ore init deal.ore
//   ore set path=value deal.ore [--force] [--string]
//   ore fmt deal.ore [more.ore ...] [--check]
//   ore validate deal.ore [more.ore | dir ...]
//   ore summarize deal.ore [more.ore ...] [--json]
//   ore compute deal.ore
//
// In-repo: node validator/cli.mjs <command> ...  (or npm run cli -- <command> ...)

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync, openSync, closeSync, unlinkSync, accessSync, chmodSync, fsyncSync, realpathSync, renameSync, constants } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, lint, ENGINE_VERSION } from "../engine/dist/index.js";
import { createStarterDeal } from "./starter-deal.js";
import { canonicalText, lossProblem, parsePath, parseValue, setPath } from "./writer.mjs";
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
  return checkDeal(deal, validateSchema);
}

function checkDeal(deal, validateSchema) {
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

// ---------- writer plumbing (set, fmt) ----------

// set and fmt rewrite the whole document, so they refuse any argument they do not
// know: a mistyped --check must not turn a check into a write.
function writerArgs(args, known, usage) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    process.exit(0);
  }
  const flags = new Set();
  const pos = [];
  for (const a of args) {
    if (known.includes(a)) flags.add(a);
    else if (a.startsWith("-")) fail(`Unknown flag: ${a}. ${usage}`);
    else pos.push(a);
  }
  // `npm run cli fmt --check f` (no `--`) makes npm swallow the flag.
  // (A swallowed --force needs no check: without it the edit is only refused.)
  for (const flag of known.filter((f) => f !== "--force")) {
    if (!flags.has(flag) && process.env.npm_lifecycle_event === "cli" && process.env[`npm_config_${flag.slice(2)}`]) {
      fail(`npm took ${flag} for itself; use \`npm run cli -- ...\`.`);
    }
  }
  return { flags, pos };
}

// Read a file that is about to be rewritten. Refuses anything a rewrite would
// lose: bytes that are not UTF-8, repeated keys, numbers beyond double precision.
function readForRewrite(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (e) {
    fail(`Could not read ${path}: ${e.message}`);
  }
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail(`${path} is not UTF-8; re-save it as UTF-8 first (nothing written).`);
  }
  if (text.startsWith("\uFEFF")) fail(`${path} starts with a byte order mark; save it without one first (nothing written).`);
  let deal, problem;
  try {
    deal = JSON.parse(text);
    problem = lossProblem(text);
  } catch (e) {
    fail(`Could not read ${path} as JSON: ${e.message}`);
  }
  if (problem) fail(`${path}: ${problem} (nothing written).`);
  return { text, deal };
}

// Keep the file's line endings: a CRLF checkout is not a formatting difference.
function withEolOf(original, text) {
  const crlf = original.includes("\r\n") && !/(^|[^\r])\n/.test(original);
  return crlf ? text.replaceAll("\n", "\r\n") : text;
}

// Write beside the target, then rename over it, so an interrupted write leaves
// the old file whole. Symlinks are followed; read-only files stay as they are.
function replaceFile(path, text) {
  let tmp = null;
  try {
    const target = realpathSync(path);
    accessSync(target, constants.W_OK);
    const mode = statSync(target).mode;
    const name = join(dirname(target), `.ore-write-${process.pid}.tmp`);
    const fd = openSync(name, "wx");
    tmp = name;
    try {
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);
    renameSync(tmp, target);
  } catch (e) {
    if (tmp) {
      try {
        unlinkSync(tmp);
      } catch {
        // the message below is the one that matters
      }
    }
    fail(`Could not write ${path}: ${e.message}`);
  }
}

// ---------- set ----------

const show = (v) => (v === undefined ? "(unset)" : JSON.stringify(v));

function cmdSet(args) {
  const usage = "Usage: ore set <path>=<value> <file.ore> [--force] [--string]";
  const { flags, pos } = writerArgs(args, ["--force", "--string"], usage);
  if (pos.length !== 2) fail(usage);
  const [assignment, file] = pos;
  const eq = assignment.indexOf("=");
  if (eq < 1) fail("Usage: ore set <path>=<value> <file.ore> (the first = separates path from value).");
  const pathText = assignment.slice(0, eq);
  let segs;
  try {
    segs = parsePath(pathText);
  } catch (e) {
    fail(`Bad path "${pathText}": ${e.message}`);
  }
  const { text: original, deal } = readForRewrite(file);
  const validateSchema = buildSchemaValidator();
  const before = structuredClone(deal);
  let value, change;
  try {
    value = parseValue(assignment.slice(eq + 1), segs, { asString: flags.has("--string") });
    change = setPath(deal, pathText, value);
  } catch (e) {
    fail(`${e.message} (nothing written)`);
  }
  const r = checkDeal(deal, validateSchema);
  if (isBlocked(r) && !flags.has("--force")) {
    const already = isBlocked(checkDeal(before, validateSchema));
    const why = already
      ? `${basename(file)} already failed validation and would still fail after ${change.path} = ${show(value)}`
      : `${change.path} = ${show(value)} would leave ${basename(file)} failing validation`;
    console.error(`refused: ${why} (nothing written; --force overrides):`);
    for (const e of r.schemaErrors) console.error(`      schema: ${e}`);
    for (const p of r.problems.filter(isLintError)) console.error(`      ${formatProblem(p)}`);
    process.exit(1);
  }
  replaceFile(file, withEolOf(original, JSON.stringify(deal, null, 2) + "\n"));
  console.log(`${change.path}: ${show(change.before)} -> ${show(change.after)}${change.created ? " (new)" : ""}`);
  if (isBlocked(r)) console.log(`warning: ${basename(file)} now fails validation (--force).`);
}

// ---------- fmt ----------

function cmdFmt(args) {
  const usage = "Usage: ore fmt <file.ore> [more.ore ...] [--check]";
  const { flags, pos } = writerArgs(args, ["--check"], usage);
  if (pos.length === 0) fail(usage);
  // Read every file before writing any, so one bad file leaves all untouched.
  const changes = [];
  for (const path of collectFiles(pos)) {
    const { text: original, deal } = readForRewrite(path);
    const text = withEolOf(original, canonicalText(deal));
    if (text !== original) changes.push({ path, text });
  }
  // Check every target first, so a read-only file leaves the others untouched.
  if (!flags.has("--check")) {
    for (const { path } of changes) {
      try {
        accessSync(path, constants.W_OK);
      } catch {
        fail(`Could not write ${path} (nothing written)`);
      }
    }
  }
  for (const { path, text } of changes) {
    if (flags.has("--check")) console.error(`needs formatting: ${path}`);
    else {
      replaceFile(path, text);
      console.log(`formatted ${path}`);
    }
  }
  if (flags.has("--check") && changes.length) process.exit(1);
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
  ore set <path>=<value> <file.ore> [--force] [--string]
                                        Edit one field. Path is a JSON pointer
                                        (/property/name) or dotted
                                        (rentRoll.leases[0].leasedSF); the value
                                        is JSON (5, true, null, {...}) or text.
                                        Refuses a result that fails validation
                                        unless --force; --string keeps text.
                                        set and fmt also refuse (exit 2) a file
                                        they cannot rewrite without loss.
  ore fmt <file.ore> [...] [--check]    Rewrite in canonical form (schema key
                                        order, 2-space indent). --check only
                                        reports; exit 1 if any file differs.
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
// set and fmt reject unknown arguments themselves, so -v there must not exit 0.
if (!["set", "fmt"].includes(argv[0]) && (argv.includes("--version") || argv.includes("-v"))) {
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
if (command === "set") {
  cmdSet(rest0);
  process.exit(0);
}
if (command === "fmt") {
  cmdFmt(rest0);
  process.exit(0);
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
