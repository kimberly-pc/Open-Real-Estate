// Tests for `ore export-xlsx` and the ORE Excel Layout (validator/layout.mjs).
// Run: node --test validator/export-xlsx.test.mjs   (also part of `npm test`)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../engine/dist/index.js";
import { TABLES, GROWTH_CURVES, NOT_EXPORTED, ANNUAL_COLUMNS, LAYOUT_VERSION } from "./layout.mjs";
import { buildTables, parseCol, excelSerial, expandBase } from "./export-tables.mjs";
import { tablesToXlsx, readTables } from "./xlsx-tables.mjs";
import { unzip } from "./xlsx.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "validator", "cli.mjs");
const exDir = join(root, "examples");
const examples = readdirSync(exDir).filter((f) => f.endsWith(".ore")).sort();
const load = (f) => JSON.parse(readFileSync(join(exDir, f), "utf8"));

const CORE = ["ore_Meta"];
for (const t of TABLES) { CORE.push(t.name); if (t.name === "ore_LeasingProfiles") CORE.push(GROWTH_CURVES.name); }
const ENGINE = ["ore_Outputs", "ore_AnnualCashFlows", "ore_Warnings"];

// rows a table must show for a deal: the data rows, or one blank row when there is no data
const bodyRows = (t) => t.rows.filter((r) => r.some((c) => c !== undefined));
const nonBlank = (t) => bodyRows(t).length;

test("layout: table names unique, ore_ prefixed, column names unique and legal", () => {
  const names = new Set();
  for (const def of TABLES) {
    assert.match(def.name, /^ore_[A-Za-z]+$/);
    assert.ok(!names.has(def.name), `duplicate table ${def.name}`);
    names.add(def.name);
    const cols = def.cols.map(parseCol).map((c) => c.name);
    assert.equal(new Set(cols).size, cols.length, `duplicate column in ${def.name}`);
    for (const c of cols) assert.match(c, /^[A-Za-z][A-Za-z0-9]*$/, `${def.name}.${c}`);
  }
  assert.equal(LAYOUT_VERSION, "1.0");
});

for (const f of examples) {
  test(`export ${f}: tables, headers and row counts`, () => {
    const deal = load(f);
    const engine = computeAll(deal);
    const buf = tablesToXlsx(buildTables(deal, engine, { sourceFile: f }));
    const got = readTables(buf);
    assert.deepEqual(got.map((t) => t.name), [...CORE, ...ENGINE]);
    assert.deepEqual(got.map((t) => t.sheet), got.map((t) => t.name));
    const by = Object.fromEntries(got.map((t) => [t.name, t]));

    for (const def of TABLES) {
      const want = def.base.endsWith("{}")
        ? ["key", ...def.cols.slice(1).map((c) => parseCol(c).name)]
        : def.cols.map((c) => parseCol(c).name);
      assert.deepEqual(by[def.name].columns, want, `${def.name} headers`);
      // ref spans header + max(1, n) rows
      const expected = expandBase(deal, def.base).length;
      assert.equal(by[def.name].ref, `A1:${colRef(want.length)}${1 + Math.max(1, expected)}`, `${def.name} ref`);
      const filled = by[def.name].rows.filter((r) => r && r.some((c) => c !== undefined)).length;
      assert.equal(filled, expected, `${def.name} data rows`);
    }

    const curveSteps = GROWTH_CURVES.series.reduce((n, k) => n + (Array.isArray(deal.marketAssumptions?.growth?.[k]) ? deal.marketAssumptions.growth[k].length : 0), 0);
    assert.equal(by.ore_GrowthCurves.rows.filter((r) => r?.length).length, curveSteps);
    assert.deepEqual(by.ore_GrowthCurves.columns, ["series", "fromYear", "annualPercent"]);
    const leases = deal.rentRoll.leases;
    assert.equal(nonBlank(by.ore_RentRoll), leases.length);
    assert.equal(nonBlank(by.ore_RentSteps), leases.reduce((n, l) => n + l.baseRent.schedule.length, 0));
    assert.equal(nonBlank(by.ore_Expenses), (deal.expenses?.items ?? []).length);
    assert.equal(nonBlank(by.ore_LeasingProfiles), Object.keys(deal.marketAssumptions?.leasingProfiles ?? {}).length);
    assert.equal(nonBlank(by.ore_Debt), deal.debt ? 1 : 0);
    assert.equal(nonBlank(by.ore_Property), 1);
    assert.equal(by.ore_AnnualCashFlows.rows.length, engine.cashFlows.annual.length);
    assert.equal(by.ore_Warnings.rows.filter((r) => r?.length).length || 0, engine.warnings.length);
    assert.deepEqual(by.ore_AnnualCashFlows.columns, ANNUAL_COLUMNS.map((c) => parseCol(c).name));

    // spot values land in the right cells
    const rr = by.ore_RentRoll;
    if (leases.length) {
      assert.equal(rr.rows[0][rr.columns.indexOf("leaseId")], leases[0].leaseId);
      assert.equal(rr.rows[0][rr.columns.indexOf("leasedSF")], leases[0].leasedSF);
    }
    const meta = Object.fromEntries(by.ore_Meta.rows.map((r) => [r[0], r[1]]));
    assert.equal(meta.layoutVersion, LAYOUT_VERSION);
    assert.equal(meta.sourceFile, f);
    assert.equal(meta.propertyName, deal.property.name);
    const outs = Object.fromEntries(by.ore_Outputs.rows.map((r) => [r[0], r[1]]));
    assert.equal(outs["noi.year1NOI"], engine.noi.year1NOI);
  });

  test(`export ${f}: every leaf is exported or listed as not exported`, () => {
    const covered = new Set();
    for (const def of TABLES) {
      const bases = def.base.split(">").map((s) => s.trim());
      const prefix = bases.map((b) => b.replace(/\{\}$/, "{}").replace(/\[\]$/, "[]")).join(".")
        .replace(/\[\]\./g, "[].").replace(/\{\}\./g, ".*.").replace(/\{\}$/, ".*");
      for (const c of def.cols.map(parseCol)) if (!c.parent && c.path !== "key") covered.add(`${prefix}.${c.path}`.replace(/\.\*\.key$/, ""));
    }
    for (const c of GROWTH_CURVES.cols.slice(1)) for (const s of GROWTH_CURVES.series) covered.add(`marketAssumptions.growth.${s}[].${c.split("|")[0]}`);
    const norm = (p) => p.replace(/\[\d+\]/g, "[]").replace(/^marketAssumptions\.leasingProfiles\.[^.[]+/, "marketAssumptions.leasingProfiles.*");
    const missing = new Set();
    const walk = (v, p) => {
      if (Array.isArray(v) && v.length && typeof v[0] !== "object") return leaf(p.replace(/\[\]$/, ""));
      if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${p}[${i}]`));
      if (v && typeof v === "object") return Object.keys(v).forEach((k) => walk(v[k], p ? `${p}.${k}` : k));
      leaf(p);
    };
    const leaf = (p) => {
      const n = norm(p).replace(/\[\]$/, "");
      if (n.split(".").some((seg) => seg.startsWith("x-"))) return; // extension fields are never exported
      if (covered.has(n) || NOT_EXPORTED.some((x) => n === x || n.startsWith(x + ".") || n.startsWith(x + "["))) return;
      missing.add(n);
    };
    walk(load(f), "");
    assert.deepEqual([...missing], [], "paths neither exported nor listed in NOT_EXPORTED");
  });
}

test("column types match the values the examples actually hold", () => {
  const bad = [];
  for (const f of examples) {
    const deal = load(f);
    for (const def of TABLES) {
      const cols = def.cols.map(parseCol);
      const keyed = def.base.endsWith("{}");
      for (const ctx of expandBase(deal, def.base)) {
        cols.forEach((c, i) => {
          if (c.parent || (keyed && i === 0)) return;
          const v = c.path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), ctx.row);
          if (v === undefined || v === null || Array.isArray(v)) return;
          const ok = { n: typeof v === "number", b: typeof v === "boolean", t: typeof v === "string", d: typeof v === "string" && excelSerial(v) !== null }[c.type];
          if (!ok) bad.push(`${f} ${def.name}.${c.name} (${c.type}) = ${JSON.stringify(v)}`);
        });
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("dates are real Excel dates (serial numbers with a date format)", () => {
  assert.equal(excelSerial("2000-01-01"), 36526);
  assert.equal(excelSerial("1900-03-01"), 61);
  assert.equal(excelSerial("2026-02-30"), null);
  assert.equal(excelSerial("2026-06"), null);
  const deal = load("single-tenant-nnn.ore");
  const buf = tablesToXlsx(buildTables(deal, null));
  const rr = readTables(buf).find((t) => t.name === "ore_RentRoll");
  const v = rr.rows[0][rr.columns.indexOf("expirationDate")];
  assert.equal(v, excelSerial(deal.rentRoll.leases[0].expirationDate));
  const sheet = unzip(buf).find((e) => e.name === `xl/worksheets/sheet${CORE.indexOf("ore_RentRoll") + 1}.xml`).data.toString();
  assert.match(sheet, /<c r="[A-Z]+2" s="1"><v>\d+<\/v><\/c>/);
});

test("--no-engine style export leaves out the engine tables", () => {
  const got = readTables(tablesToXlsx(buildTables(load("single-tenant-nnn.ore"), null)));
  assert.deepEqual(got.map((t) => t.name), CORE);
});

test("missing optional blocks: no debt, no expenses, no leases, no profiles", () => {
  const deal = load("estate-mark-to-market.ore");
  delete deal.expenses;
  delete deal.debt;
  const t = Object.fromEntries(buildTables(deal, computeAll(deal)).map((x) => [x.name, x]));
  assert.equal(t.ore_Expenses.rows.length, 0);
  assert.equal(t.ore_Debt.rows.length, 0);
  const got = Object.fromEntries(readTables(tablesToXlsx(Object.values(t))).map((x) => [x.name, x]));
  // an empty table keeps its header and exactly one blank body row so Excel accepts it
  assert.match(got.ore_Expenses.ref, /^A1:K2$/);
  assert.equal(got.ore_Expenses.rows.filter((r) => r?.length).length, 0);

  const bare = { formatVersion: "0.1.0", property: { name: "Bare" }, rentRoll: { leases: [] }, valuation: {} };
  const bt = buildTables(bare, null);
  assert.equal(bt.length, CORE.length);
  assert.equal(bt.find((x) => x.name === "ore_RentRoll").rows.length, 0);
  assert.equal(bt.find((x) => x.name === "ore_Property").rows.length, 1);
  assert.equal(bt.find((x) => x.name === "ore_Valuation").rows.length, 1);
  readTables(tablesToXlsx(bt));
});

test("text is escaped; arrays join; duplicate ids stay as separate rows", () => {
  const deal = load("single-tenant-nnn.ore");
  deal.property.name = 'A&B <Park> "Q" ';
  const l2 = structuredClone(deal.rentRoll.leases[0]);
  deal.rentRoll.leases.push(l2); // duplicate leaseId: exported as-is, not merged
  deal.rentRoll.leases[0].reimbursement = { ...(deal.rentRoll.leases[0].reimbursement ?? {}), excludedExpenses: ["x", "y"] };
  const buf = tablesToXlsx(buildTables(deal, null));
  const got = Object.fromEntries(readTables(buf).map((x) => [x.name, x]));
  assert.equal(got.ore_Property.rows[0][got.ore_Property.columns.indexOf("name")], 'A&B <Park> "Q" ');
  const rr = got.ore_RentRoll;
  assert.equal(rr.rows.length, 2);
  assert.equal(rr.rows[0][rr.columns.indexOf("leaseId")], rr.rows[1][rr.columns.indexOf("leaseId")]);
  assert.equal(rr.rows[0][rr.columns.indexOf("reimbursementExcludedExpenses")], "x; y");
  for (const e of unzip(buf)) if (e.name.endsWith(".xml") || e.name.endsWith(".rels")) assert.ok(e.data.toString().startsWith("<?xml"), e.name);
});

test("package structure: content types, table parts, header cells match table columns", () => {
  const buf = tablesToXlsx(buildTables(load("multi-tenant-infill.ore"), null));
  const files = new Map(unzip(buf).map((e) => [e.name, e.data.toString()]));
  assert.equal(unzip(buf)[0].name, "[Content_Types].xml");
  const n = CORE.length;
  for (let i = 1; i <= n; i++) {
    assert.ok(files.has(`xl/worksheets/sheet${i}.xml`) && files.has(`xl/tables/table${i}.xml`));
    assert.match(files.get("[Content_Types].xml"), new RegExp(`/xl/tables/table${i}\\.xml`));
    const tx = files.get(`xl/tables/table${i}.xml`);
    assert.match(tx, new RegExp(`id="${i}"`));
    const m = tx.match(/ name="([^"]+)" displayName="([^"]+)"/);
    assert.equal(m[1], m[2]);
  }
  assert.equal(files.get("xl/workbook.xml").match(/<sheet /g).length, n);
});

test("CLI: writes the workbook, rejects bad input", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-xlsx-"));
  try {
    const out = join(dir, "deal.xlsx");
    const r = spawnSync(process.execPath, [cli, "export-xlsx", join(exDir, "multi-tenant-infill.ore"), "-o", out], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readTables(readFileSync(out)).map((t) => t.name), [...CORE, ...ENGINE]);

    const out2 = join(dir, "bare.xlsx");
    const r2 = spawnSync(process.execPath, [cli, "export-xlsx", join(exDir, "multi-tenant-infill.ore"), "-o", out2, "--no-engine"], { encoding: "utf8" });
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(readTables(readFileSync(out2)).map((t) => t.name), CORE);

    const wrongExt = spawnSync(process.execPath, [cli, "export-xlsx", join(exDir, "multi-tenant-infill.ore"), "-o", join(dir, "x.csv")], { encoding: "utf8" });
    assert.notEqual(wrongExt.status, 0);

    const bad = join(dir, "bad.ore");
    writeFileSync(bad, JSON.stringify({ formatVersion: "0.1.0" }));
    const r3 = spawnSync(process.execPath, [cli, "export-xlsx", bad, "-o", join(dir, "bad.xlsx")], { encoding: "utf8" });
    assert.equal(r3.status, 1);

    const none = spawnSync(process.execPath, [cli, "export-xlsx"], { encoding: "utf8" });
    assert.notEqual(none.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("docs/excel-layout.md documents every table and column", () => {
  const doc = readFileSync(join(root, "docs", "excel-layout.md"), "utf8");
  const sections = doc.split(/^### /m).slice(1);
  const byName = Object.fromEntries(sections.map((s) => [s.match(/^`([^`]+)`/)[1], s]));
  const all = buildTables(load("multi-tenant-infill.ore"), computeAll(load("multi-tenant-infill.ore")));
  for (const t of all) {
    if (t.name === "ore_Warnings" || t.name === "ore_Outputs" || t.name === "ore_Meta") {
      assert.ok(doc.includes(`\`${t.name}\``), `${t.name} undocumented`);
      for (const c of t.columns) assert.ok(doc.includes(`\`${c.name}\``), `${t.name}.${c.name}`);
      continue;
    }
    assert.ok(byName[t.name], `${t.name} has no section`);
    const rows = [...byName[t.name].matchAll(/^\| `([A-Za-z0-9]+)` \| (\w+(?:\/\w+)?) \|/gm)].map((m) => m[1]);
    assert.deepEqual(rows, t.columns.map((c) => c.name), `${t.name} columns in doc, in order`);
  }
  assert.match(doc, new RegExp(`version, \`${LAYOUT_VERSION.replace(".", "\\.")}\``));
});

test("Power Query snippet names only tables the layout defines", () => {
  const pq = readFileSync(join(root, "excel", "power-query", "ore-tables.pq"), "utf8");
  const known = new Set([...CORE, ...ENGINE]);
  const used = [...pq.matchAll(/ore_[A-Za-z]+/g)].map((m) => m[0]);
  assert.ok(used.length > 0);
  for (const u of used) assert.ok(known.has(u), `${u} is not in the layout`);
});

function colRef(n) {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
