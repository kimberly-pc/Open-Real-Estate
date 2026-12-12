// Build the ORE Excel Layout tables for a deal (plain data; xlsx-tables.mjs writes them).

import { TABLES, GROWTH_CURVES, ANNUAL_COLUMNS, LAYOUT_VERSION } from "./layout.mjs";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Column name for a spec path: camelCase join, e.g. "tenant.name" -> "tenantName". */
export function columnName(path) {
  return path.split(".").map((s, i) => (i === 0 ? s : s[0].toUpperCase() + s.slice(1))).join("");
}

/** Parse "path|type" (and a leading "^" for a parent-carried column). */
export function parseCol(spec) {
  const parent = spec.startsWith("^");
  const [path, type = "t"] = (parent ? spec.slice(1) : spec).split("|");
  return { path, type, parent, name: columnName(path) };
}

const getPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** Expand a base expression into [{ row, parent, key }]. */
export function expandBase(deal, base) {
  let rows = [{ row: deal, parent: null, key: null }];
  for (const seg of base.split(">").map((s) => s.trim())) {
    const next = [];
    for (const ctx of rows) {
      if (seg.endsWith("[]")) {
        const arr = getPath(ctx.row, seg.slice(0, -2));
        if (Array.isArray(arr)) for (const row of arr) next.push({ row, parent: ctx.row, key: null });
      } else if (seg.endsWith("{}")) {
        const map = getPath(ctx.row, seg.slice(0, -2));
        if (map && typeof map === "object") for (const [key, row] of Object.entries(map)) next.push({ row, parent: ctx.row, key });
      } else {
        const obj = getPath(ctx.row, seg);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) next.push({ row: obj, parent: ctx.row, key: null });
      }
    }
    rows = next;
  }
  return rows;
}

/** Excel serial day for an ISO date, or null when it is not a plain date. */
export function excelSerial(iso) {
  const m = DATE_RE.exec(iso);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const d = new Date(t);
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return t / 86400000 + 25569;
}

function cellValue(raw, type) {
  if (raw === undefined || raw === null) return null;
  if (Array.isArray(raw)) return raw.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join("; ");
  if (typeof raw === "object") return JSON.stringify(raw);
  if (type === "n") return typeof raw === "number" ? raw : null;
  if (type === "b") return typeof raw === "boolean" ? raw : null;
  if (type === "d") return typeof raw === "string" ? { date: raw, serial: excelSerial(raw) } : null;
  return String(raw);
}

function table(name, cols, rows) {
  return { name, columns: cols.map((c) => ({ name: c.name, type: c.type })), rows };
}

/**
 * @param deal         a validated .ore deal
 * @param engineOutput computeAll(deal) result, or null
 * @param meta         { sourceFile }
 * @returns [{ name, columns:[{name,type}], rows:[[cell...]] }] in sheet order. A table with
 *          no data keeps its header and carries no rows (the writer adds one blank row).
 */
export function buildTables(deal, engineOutput, meta = {}) {
  const out = [];
  const metaRows = [
    ["layoutVersion", LAYOUT_VERSION],
    ["formatVersion", deal.formatVersion ?? null],
    ["engineVersion", engineOutput?.engineVersion ?? null],
    ["sourceFile", meta.sourceFile ?? null],
    ["propertyName", deal.property?.name ?? null],
    ["rentRollAsOfDate", deal.rentRoll?.asOfDate ?? null],
    ["marketAssumptionsAsOfDate", deal.marketAssumptions?.asOfDate ?? null],
    ["engineOutputsIncluded", engineOutput ? "yes" : "no"],
  ];
  out.push(table("ore_Meta", [{ name: "key", type: "t" }, { name: "value", type: "t" }],
    metaRows.map(([k, v]) => [k, v == null ? null : String(v)])));

  for (const def of TABLES) {
    const cols = def.cols.map(parseCol);
    const keyed = def.base.endsWith("{}");
    const all = keyed ? [{ name: "key", type: "t", key: true }, ...cols.slice(1)] : cols;
    const rows = expandBase(deal, def.base).map((ctx) =>
      all.map((c) => {
        if (c.key) return ctx.key;
        const src = c.parent ? ctx.parent : ctx.row;
        return cellValue(getPath(src, c.path), c.type);
      }));
    out.push(table(def.name, all, rows));
    if (def.name === "ore_LeasingProfiles") {
      const growth = deal.marketAssumptions?.growth ?? {};
      const gc = GROWTH_CURVES.cols.map(parseCol);
      const grows = [];
      for (const series of GROWTH_CURVES.series) {
        if (Array.isArray(growth[series])) for (const step of growth[series]) grows.push([series, cellValue(step.fromYear, "n"), cellValue(step.annualPercent, "n")]);
      }
      out.push(table(GROWTH_CURVES.name, gc, grows));
    }
  }

  if (engineOutput) {
    const outCols = [{ name: "path", type: "t" }, { name: "value", type: "t" }];
    const rows = [];
    const walk = (v, p) => {
      if (v == null || Array.isArray(v)) return;
      if (typeof v === "object") { for (const k of Object.keys(v)) walk(v[k], p ? `${p}.${k}` : k); return; }
      rows.push([p, v]);
    };
    for (const k of Object.keys(engineOutput)) if (k !== "property" && k !== "engineVersion") walk(engineOutput[k], k);
    out.push({ name: "ore_Outputs", columns: [outCols[0], { name: "value", type: "mixed" }], rows });
    const ac = ANNUAL_COLUMNS.map(parseCol);
    out.push(table("ore_AnnualCashFlows", ac,
      (engineOutput.cashFlows?.annual ?? []).map((r) => ac.map((c) => cellValue(r[c.path], c.type)))));
    out.push(table("ore_Warnings", [{ name: "code", type: "t" }, { name: "message", type: "t" }],
      (engineOutput.warnings ?? []).map((w) => [w.code ?? null, w.message ?? null])));
  }
  return out;
}
