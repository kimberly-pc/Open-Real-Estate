// ORE MCP: the logic behind each tool, with no MCP types in sight so it can be
// unit-tested and reused. Wraps the reference engine and the published JSON
// Schema without changing either.
//
// In-repo the schema and engine are reached relatively, as validator/cli.mjs
// does. Publishing (#39) must bundle both instead; see mcp/README.md.

import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute, sep, delimiter, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, buildModel, lint, ENGINE_VERSION } from "../engine/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const schemaDir = join(here, "..", "spec", "schema");
const MAX_BYTES = 5 * 1024 * 1024;

export { ENGINE_VERSION };

// ---------------------------------------------------------------- schema

const schemas = new Map(); // file name -> parsed schema
for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json"))) {
  schemas.set(f, JSON.parse(readFileSync(join(schemaDir, f), "utf8")));
}
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const s of schemas.values()) ajv.addSchema(s);
const validateSchema = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");

// ---------------------------------------------------------------- loading

// Which folders a `path` argument may read from. Default: the server's working
// directory. ORE_MCP_ROOTS (path-delimited) replaces it.
function rootList(env) {
  const raw = env.ORE_MCP_ROOTS;
  return (raw ? raw.split(delimiter).filter(Boolean) : [process.cwd()]).map((r) => resolve(r));
}

// The roots with links resolved. A folder that is missing is skipped, so one
// stale entry does not block the others.
export function allowedRoots(env = process.env, realpath = realpathSync) {
  return rootList(env).flatMap((r) => {
    try {
      return [realpath(r)];
    } catch {
      return [];
    }
  });
}

// path.relative ignores letter case on Windows and copes with a drive root.
function isInside(root, file) {
  const rel = relative(root, file);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

const ORE_NAME = /\.ore(\.json)?$/i;

function readOreFile(path, realpath) {
  const wrongType = () => new UserError(`Only .ore or .ore.json files can be read (got ${basename(path)}).`);
  const outside = () => new UserError(`${path} is outside the folders this server may read. Pass the deal inline as \`ore\`, or set ORE_MCP_ROOTS.`);
  if (!ORE_NAME.test(path)) throw wrongType();
  const full = resolve(path);
  const roots = allowedRoots(process.env, realpath);
  // Check the name as written before touching the disk: merely resolving a
  // network path contacts its host, and the answer would reveal what exists.
  if (![...rootList(process.env), ...roots].some((r) => isInside(r, full))) throw outside();
  let real;
  try {
    real = realpath(full);
  } catch {
    throw new UserError(`No such file: ${path}`);
  }
  // Check again on what the links lead to.
  if (!roots.some((r) => isInside(r, real))) throw outside();
  if (!ORE_NAME.test(real)) throw wrongType();
  if (statSync(real).size > MAX_BYTES) throw new UserError(`${basename(path)} is over 5 MB.`);
  return readFileSync(real, "utf8");
}

export class UserError extends Error {}

// A deal arrives as { path } or { ore } (a JSON string or an object).
// Returns { deal, name } or throws UserError. `deal` may be non-schema-valid.
export function loadDeal({ path, ore }, { realpath = realpathSync } = {}) {
  if ((path == null) === (ore == null)) throw new UserError("Give exactly one of `path` (a .ore file) or `ore` (the JSON itself).");
  let text, name;
  if (path != null) {
    text = readOreFile(path, realpath);
    name = basename(path);
  } else {
    name = "inline";
    text = typeof ore === "object" ? JSON.stringify(ore) : ore;
    if (Buffer.byteLength(text) > MAX_BYTES) throw new UserError("Inline deal is over 5 MB.");
    if (typeof ore === "object") return { deal: ore, name, parseError: null };
  }
  try {
    return { deal: JSON.parse(text), name, parseError: null };
  } catch (e) {
    return { deal: null, name, parseError: `Not valid JSON: ${e.message}. A .ore file is standard JSON: check for trailing commas or comments.` };
  }
}

// ---------------------------------------------------------------- validate

const isLintError = (p) => (p.severity ? p.severity === "error" : p.code !== "advice");
const CAP = 50;

export function check(loaded) {
  const { deal, parseError } = loaded;
  if (parseError) return { valid: false, parseError, schemaErrors: [], lint: [], blocked: true };
  const schemaOk = validateSchema(deal);
  const schemaErrors = schemaOk ? [] : validateSchema.errors.map((e) => ({ path: e.instancePath || "/", message: e.message }));
  const lintAll = lint(deal).map((p) => ({ severity: isLintError(p) ? "error" : "warning", code: p.code, path: p.path ?? null, message: p.message }));
  const blocked = schemaErrors.length > 0 || lintAll.some((p) => p.severity === "error");
  return { valid: !blocked, parseError: null, schemaErrors, lint: lintAll, blocked };
}

export function validateTool(input) {
  const loaded = loadDeal(input);
  const r = check(loaded);
  const cut = (a) => ({ items: a.slice(0, CAP), total: a.length, truncated: a.length > CAP });
  const se = cut(r.schemaErrors), li = cut(r.lint);
  return {
    file: loaded.name,
    valid: r.valid,
    engineVersion: ENGINE_VERSION,
    parseError: r.parseError,
    schemaErrors: se.items,
    schemaErrorCount: se.total,
    lint: li.items,
    lintCount: li.total,
    ...(se.truncated || li.truncated ? { note: `Showing the first ${CAP} of each list.` } : {}),
  };
}

// Load, require a valid file, run the engine. Returns { name, deal, out }.
export function compute(input) {
  const loaded = loadDeal(input);
  const r = check(loaded);
  if (r.blocked) {
    const first = [...r.schemaErrors.map((e) => `schema ${e.path} ${e.message}`), ...r.lint.filter((p) => p.severity === "error").map((p) => `${p.code} ${p.path ?? ""} ${p.message}`)];
    throw new UserError(`${loaded.name} fails validation, so the engine was not run. ${r.parseError ?? ""} First problems: ${first.slice(0, 5).join(" | ")}. Call \`validate\` for the full list.`);
  }
  return { name: loaded.name, deal: loaded.deal, out: computeAll(loaded.deal) };
}

// ---------------------------------------------------------------- run_valuation

export function runValuation(input, { includeSensitivity = false } = {}) {
  const { name, out } = compute(input);
  return {
    file: name,
    engineVersion: out.engineVersion,
    property: out.property,
    concluded: out.concluded,
    noi: out.noi,
    directCap: out.directCap,
    dcf: out.dcf,
    debt: out.debt,
    returns: out.returns,
    ...(includeSensitivity ? { sensitivity: out.sensitivity } : {}),
    warnings: out.warnings,
  };
}

// ---------------------------------------------------------------- cash_flows

// The engine reports annual rows; monthly rows come straight from its monthly
// model (buildModel, exported). A throwaway warnings sink is passed because the
// engine's own collector is not exported and the warnings are already in `compute`.
const sink = { list: [], add() {} };
const R0 = (n) => Math.round(n);

export function cashFlows(input, { monthly = false, fromMonth = 1, toMonth } = {}) {
  const { name, deal, out } = compute(input);
  const res = { file: name, annualNote: "Year 1 starts at the analysis start date. Costs are negative. The last year may be partial (see `months`).", annual: out.cashFlows.annual };
  if (monthly) {
    const H = out.dcf?.holdMonths ?? 12;
    const m = buildModel(deal, Math.max(H + 36, 48), sink);
    const lo = Math.max(1, fromMonth), hi = Math.min(H, toMonth ?? lo + 11);
    if (lo > hi) throw new UserError(`No months from ${lo} to ${toMonth ?? lo + 11}: the hold period is months 1 to ${H}, and toMonth must not be before fromMonth.`);
    const rows = [];
    for (let i = lo - 1; i < hi; i++) {
      rows.push({
        month: i + 1,
        scheduledBaseRent: R0(m.sched[i]), freeRent: R0(-m.free[i]), expenseRecoveries: R0(m.recoveries[i]),
        effectiveGrossRevenue: R0(m.egr[i]), operatingExpenses: R0(-m.opexFixed[i]), managementFee: R0(-m.mgmtFee[i]),
        noi: R0(m.noi[i]), belowTheLine: R0(-m.belowLine[i]), tiCosts: R0(-m.ti[i]), lcCosts: R0(-m.lc[i]), cashFlow: R0(m.cashFlow[i]),
      });
    }
    res.monthly = rows;
    res.monthlyNote = `Months ${lo} to ${hi} of ${H} (hold period). Rounded to whole dollars, so twelve months added up can differ from the annual figure by up to $6.`;
  }
  return res;
}

// ---------------------------------------------------------------- noi_bridge

export function noiBridge(input, { year = 1 } = {}) {
  const { name, out } = compute(input);
  const rows = out.cashFlows.annual;
  const row = rows.find((r) => r.year === year);
  if (!row) throw new UserError(`No year ${year}: this deal's analysis covers years 1 to ${rows.length}.`);
  const { yieldOnCostPercent, marketYieldOnCostPercent, ...bridge } = row;
  return { file: name, year, bridge, yieldOnCostPercent, marketYieldOnCostPercent, reads: "scheduled base rent - free rent - absorption vacancy + recoveries - general vacancy - credit loss = EGR; EGR - operating expenses - management fee = NOI; NOI - below-the-line - TI - LC = cash flow." };
}

// ---------------------------------------------------------------- compare

function flat(v, prefix = "", acc = {}) {
  if (v !== null && typeof v === "object") {
    const entries = Array.isArray(v) ? v.map((x, i) => [`[${i}]`, x]) : Object.entries(v);
    for (const [k, x] of entries) flat(x, Array.isArray(v) ? prefix + k : prefix ? `${prefix}.${k}` : k, acc);
    if (entries.length === 0) acc[prefix] = Array.isArray(v) ? [] : {};
  } else acc[prefix] = v;
  return acc;
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function compare(a, b, { maxChanges = 40 } = {}) {
  const A = compute(a), B = compute(b);
  const fa = flat(A.deal), fb = flat(B.deal);
  const changes = [];
  for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
    if (k === "provenance" || k.startsWith("provenance.")) continue;
    const inA = k in fa, inB = k in fb;
    if (inA && inB && same(fa[k], fb[k])) continue;
    changes.push({ path: k, a: inA ? fa[k] : "(absent)", b: inB ? fb[k] : "(absent)" });
  }
  const oa = flat({ ...A.out, cashFlows: undefined, sensitivity: undefined, warnings: undefined, engineVersion: undefined });
  const ob = flat({ ...B.out, cashFlows: undefined, sensitivity: undefined, warnings: undefined, engineVersion: undefined });
  const deltas = [];
  // Both sides' keys: debt and levered returns exist in only one deal when the
  // other has no loan. A missing output reads as null.
  for (const k of new Set([...Object.keys(oa), ...Object.keys(ob)])) {
    const x = oa[k] ?? null, y = ob[k] ?? null;
    if (x === y || (x !== null && typeof x === "object") || (y !== null && typeof y === "object")) continue;
    if (typeof x === "number" && typeof y === "number") {
      deltas.push({ output: k, a: x, b: y, change: Math.round((y - x) * 100) / 100, changePercent: x !== 0 ? Math.round(((y - x) / Math.abs(x)) * 10000) / 100 : null });
    } else {
      deltas.push({ output: k, a: x, b: y });
    }
  }
  const wa = new Set(A.out.warnings.map((w) => w.code)), wb = new Set(B.out.warnings.map((w) => w.code));
  return {
    a: A.name,
    b: B.name,
    inputChangeCount: changes.length,
    inputChanges: changes.slice(0, maxChanges),
    inputChangesTruncated: changes.length > maxChanges,
    inputNote: "Array items are compared by position, so inserting a lease shifts every later index.",
    outputDeltas: deltas,
    warningsOnlyInA: [...wa].filter((c) => !wb.has(c)),
    warningsOnlyInB: [...wb].filter((c) => !wa.has(c)),
  };
}

// ---------------------------------------------------------------- explain_field

function deref(node, doc) {
  // follow $ref chains; returns { node, doc }
  let guard = 0;
  while (node && node.$ref && guard++ < 20) {
    const [file, frag] = node.$ref.split("#");
    const target = file ? schemas.get(file) : doc;
    if (!target) break;
    doc = target;
    node = frag ? frag.split("/").filter(Boolean).reduce((n, k) => n?.[k], target) : target;
  }
  return { node, doc };
}

// Properties of a node, merging allOf/oneOf/anyOf branches and if/then blocks.
function propsOf(node, doc, seen = new Set()) {
  const out = {};
  const r = deref(node, doc);
  node = r.node;
  doc = r.doc;
  if (!node || seen.has(node)) return out;
  seen.add(node);
  for (const [k, v] of Object.entries(node.properties ?? {})) out[k] ??= { node: v, doc };
  for (const key of ["allOf", "oneOf", "anyOf"]) for (const b of node[key] ?? []) Object.assign(out, { ...propsOf(b, doc, seen), ...out });
  if (node.then) Object.assign(out, { ...propsOf(node.then, doc, seen), ...out });
  return out;
}

function itemsOf(node, doc) {
  const r = deref(node, doc);
  return r.node?.items ? { node: r.node.items, doc: r.doc } : null;
}

export function explainField({ path }) {
  const segs = String(path ?? "")
    .replace(/^\//, "")
    .replace(/\[[^\]]*\]/g, ".")
    .replace(/\//g, ".")
    .split(".")
    .filter((s) => s !== "" && !/^\d+$/.test(s));
  let cur = { node: schemas.get("ore.schema.json"), doc: schemas.get("ore.schema.json") };
  const walked = [];
  for (const s of segs) {
    // an array hops into its items before looking for the next property
    let here = deref(cur.node, cur.doc);
    while (here.node?.type === "array" && itemsOf(here.node, here.doc)) {
      cur = itemsOf(here.node, here.doc);
      here = deref(cur.node, cur.doc);
    }
    const props = propsOf(here.node, here.doc);
    if (!Object.hasOwn(props, s)) {
      return {
        path,
        found: false,
        stoppedAfter: walked.join(".") || "(root)",
        message: `No field "${s}" at ${walked.join(".") || "the top level"}.`,
        validNext: Object.keys(props),
      };
    }
    cur = props[s];
    walked.push(s);
  }
  const { node, doc } = deref(cur.node, cur.doc);
  let t = node.type;
  const item = itemsOf(node, doc);
  const itemNode = item ? deref(item.node, item.doc) : null;
  const target = itemNode ?? { node, doc };
  const children = Object.keys(propsOf(target.node, target.doc));
  return {
    path: walked.join(".") || "(root)",
    found: true,
    type: t === "array" && itemNode ? `array of ${itemNode.node.type ?? "object"}` : t ?? null,
    description: node.description ?? cur.node.description ?? null,
    enum: node.enum ?? undefined,
    const: node.const ?? undefined,
    format: node.format,
    minimum: node.minimum,
    maximum: node.maximum,
    exclusiveMinimum: node.exclusiveMinimum,
    pattern: node.pattern,
    default: node.default,
    children: children.length ? children : undefined,
    required: target.node.required,
    note: "Names carry units (…Percent, …SF, …PerSFPerMonth, …Months). Fuller prose is in spec/data-dictionary.md.",
  };
}
