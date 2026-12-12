#!/usr/bin/env node
// Tests for `ore import-csv`: synthetic fixtures only. The produced file must
// pass the schema and lint, and the engine must compute it; bad input must be
// refused by name, never filled in.
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { importCsv, ImportError, parseCsv, mapExpenseCategory } from "./import-csv.mjs";
import { computeAll, lint } from "../engine/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (f) => readFileSync(join(here, "fixtures", "import", f), "utf8");
const rr = fx("rent-roll.csv"), ex = fx("expenses.csv"), deal = JSON.parse(fx("deal.json"));

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const f of readdirSync(join(here, "..", "spec", "schema")).filter((f) => f.endsWith(".schema.json"))) {
  ajv.addSchema(JSON.parse(readFileSync(join(here, "..", "spec", "schema", f), "utf8")));
}
const schema = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`PASS  ${name}`); } catch (e) { fail++; console.log(`FAIL  ${name}\n      ${e.message}`); }
};
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m ?? "expected"}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`); };
const refuses = (fn, re) => {
  try { fn(); } catch (e) {
    if (!(e instanceof ImportError)) throw e;
    if (!re.test(e.message)) throw new Error(`wrong message: ${e.message}`);
    return;
  }
  throw new Error("did not refuse");
};
const run = (over = {}) => importCsv({ rentRollCsv: rr, expensesCsv: ex, deal, ...over });

const { ore, report } = run();

t("output passes the JSON Schema", () => {
  if (!schema(ore)) throw new Error(JSON.stringify(schema.errors.slice(0, 3)));
});
t("output passes lint with no errors", () => {
  const errs = lint(ore).filter((p) => (p.severity ? p.severity === "error" : p.code !== "advice"));
  eq(errs.length, 0, JSON.stringify(errs));
});
t("engine computes: NOI, direct cap, DCF, levered returns", () => {
  const out = computeAll(ore);
  if (!(out.noi.year1NOI > 0)) throw new Error("no year 1 NOI");
  if (!out.directCap || !(out.directCap.indicatedValue > 0)) throw new Error("no direct cap value");
  if (!out.dcf || !(out.dcf.indicatedValue > 0)) throw new Error("no DCF value");
  if (out.returns.levered?.irrPercent == null) throw new Error("no levered IRR");
});
t("counts: 11 units, 8 leases, 2 vacant, 1 non-revenue", () => {
  eq(report.units, 11); eq(report.leases, 8); eq(report.vacantSuites, 2); eq(report.nonRevenueUnits, 1);
  eq(ore.property.physical.unitCount, 11);
});
t("building area is the sum of unit areas", () => {
  // the manager unit M1 (880 SF) is left out of the derived area: it is not written as a lease or suite
  eq(ore.property.physical.buildingSF, 640 + 640 + 655 + 640 + 880 * 2 + 900 + 980 + 1120 * 2);
  if (!/non-revenue unit\(s\) \(880 SF\)/.test(ore.property.notes)) throw new Error("property.notes should state the excluded non-revenue area");
});
t("one lease per unit, residents carry no names", () => {
  eq(ore.rentRoll.leases.length, 8);
  if (ore.rentRoll.leases.some((l) => !/^Unit .+ resident$/.test(l.tenant.name))) throw new Error("tenant name");
});
t("a currency string and an M/D/YYYY date parse", () => {
  const l = ore.rentRoll.leases.find((x) => x.suite === "103");
  eq(l.baseRent.schedule[0].amount, 1390); eq(l.commencementDate, "2026-03-01");
});
t("missing lease_end rolls the start forward by whole terms", () => {
  const l = ore.rentRoll.leases.find((x) => x.suite === "102");
  eq(l.expirationDate, "2026-10-31"); // start 2025-11-01, 12-month terms: the term ending 2026-10-31 is the first end after the as-of date
});
t("an expired or undated lease is carried month to month", () => {
  const exp = ore.rentRoll.leases.find((x) => x.suite === "203");
  const none = ore.rentRoll.leases.find((x) => x.suite === "202");
  eq(exp.expirationDate, "2026-07-01"); eq(none.expirationDate, "2026-07-01");
  eq(report.monthToMonthAssumed, 2);
});
t("market rent per SF is the area-weighted average of the type", () => {
  const p = ore.marketAssumptions.leasingProfiles["1_bed_1_bath"];
  const sum = (1500 + 1500 + 1510 + 1500) / (640 + 640 + 655 + 640);
  if (Math.abs(p.marketRent.amount - sum) > 1e-5) throw new Error(`${p.marketRent.amount} vs ${sum}`);
});
t("expense categories map onto the ORE enum; unknowns fold into other", () => {
  const by = Object.fromEntries(ore.expenses.items.map((i) => [i.expenseId, i]));
  eq(by["E-PROPERTY-TAXES"].category, "real_estate_taxes");
  eq(by["E-CONTRACT-SERVICES"].category, "cam");
  eq(by["E-PAYROLL"].category, "other");
  eq(by["E-MARKETING"].category, "other");
  eq(report.expensesFoldedIntoOther, 2);
  eq(by["E-RESERVES"].belowTheLine, true);
  eq(by["E-MANAGEMENT"].amountUnit, "percent_of_egr");
  eq(mapExpenseCategory("Real Estate Taxes"), "real_estate_taxes");
});
t("provenance records applied defaults and the generator", () => {
  if (!/leaseTermMonths=12/.test(ore.provenance.notes)) throw new Error(ore.provenance.notes);
  eq(ore.provenance.generatedBy.name, "ORE CSV importer");
});
t("a file with no loan has no debt module", () => {
  const { ore: o } = run({ deal: { ...deal, loan: undefined } });
  eq(o.debt, undefined);
});
t("CSV parser handles quotes, embedded commas and CRLF", () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi"""\r\n');
  eq(rows[1][0], "x, y"); eq(rows[1][1], 'say "hi"');
});

t("refuses a blank sf", () => refuses(() => run({ rentRollCsv: rr.replace("101,1 Bed / 1 Bath,1,1,640", "101,1 Bed / 1 Bath,1,1,") }), /sf is blank/));
t("a blank sf is refused unless the deal opts in to the same-type average", () => {
  const csv = rr.replace("102,1 Bed / 1 Bath,1,1,640", "102,1 Bed / 1 Bath,1,1,");
  refuses(() => run({ rentRollCsv: csv }), /sf is blank/);
  const { ore: o, report: r } = run({ rentRollCsv: csv, deal: { ...deal, missingUnitSF: "type_average" } });
  eq(r.unitSFFromTypeAverage, 1); eq(o.rentRoll.leases.find((l) => l.suite === "102").leasedSF, 645);
  if (!schema(o)) throw new Error("invalid");
});
t("rent-roll SF equals derived buildingSF, so the stabilized view is not grossed up", () => {
  if (JSON.stringify(computeAll(ore).warnings ?? []).includes("sf_mismatch")) throw new Error("sf_mismatch warning still raised");
});
t("an optional notes column is carried to the lease and the vacant suite", () => {
  const csv = rr.split(/\r?\n/).map((line, i) => i === 0 ? line + ",notes"
    : line.startsWith("101,") ? line + ",sf estimated" : line.startsWith("104,") ? line + ",sf estimated too" : line ? line + "," : line).join("\n");
  const { ore: o } = run({ rentRollCsv: csv });
  if (!/sf estimated$/.test(o.rentRoll.leases.find((l) => l.suite === "101").notes)) throw new Error("lease note missing");
  eq(o.rentRoll.vacantSuites.find((v) => v.suite === "104").notes, "sf estimated too");
  if (!schema(o)) throw new Error("invalid");
});
t("a manager unit with stated rent is included as an occupied lease with manager noted", () => {
  const csv = rr.replace("M1,2 Bed / 1 Bath,2,1,880,0,,,,manager", "M1,2 Bed / 1 Bath,2,1,880,1650,1900,,,manager");
  const { ore: o, report: r } = run({ rentRollCsv: csv });
  eq(r.leases, 9); eq(r.nonRevenueUnits, 0);
  const m1 = o.rentRoll.leases.find((l) => l.suite === "M1");
  if (!m1) throw new Error("M1 lease missing");
  eq(m1.baseRent.schedule[0].amount, 1650);
  if (!/manager/i.test(m1.notes ?? "")) throw new Error(`expected manager in notes, got ${JSON.stringify(m1.notes)}`);
  if (!schema(o)) throw new Error("invalid");
});
t("an owner unit with stated rent is included as an occupied lease", () => {
  const csv = rr.trimEnd() + "\nO1,2 Bed / 1 Bath,2,1,880,2100,1900,,,owner\n";
  const { ore: o, report: r } = run({ rentRollCsv: csv });
  eq(r.leases, 9); eq(r.nonRevenueUnits, 1);
  const o1 = o.rentRoll.leases.find((l) => l.suite === "O1");
  if (!o1) throw new Error("O1 lease missing");
  eq(o1.baseRent.schedule[0].amount, 2100);
  if (!/owner/i.test(o1.notes ?? "")) throw new Error(`expected owner in notes, got ${JSON.stringify(o1.notes)}`);
  if (!schema(o)) throw new Error("invalid");
});
t("a rent-free manager unit stays non-revenue and is excluded from leases", () => {
  const csv = rr.replace("M1,2 Bed / 1 Bath,2,1,880,0,,,,manager", "M1,2 Bed / 1 Bath,2,1,880,,,,,manager");
  const { ore: o, report: r } = run({ rentRollCsv: csv });
  eq(r.nonRevenueUnits, 1); eq(r.leases, 8);
  eq(o.rentRoll.leases.find((l) => l.suite === "M1"), undefined);
});
t("refuses an occupied unit with no rent", () => refuses(() => run({ rentRollCsv: rr.replace(",1425,", ",,") }), /no current_rent/));
t("refuses a type with no market rent anywhere", () => refuses(() => run({ rentRollCsv: rr.replace(/,(1500|1510),/g, ",,") }), /no unit of type/));
t("refuses a blank expense amount", () => refuses(() => run({ expensesCsv: ex.replace("8800", "") }), /annual_amount is blank/));
t("refuses an unknown column", () => refuses(() => run({ rentRollCsv: rr.replace("unit_type", "tenant_name") }), /unknown column/));
t("refuses a duplicate unit", () => refuses(() => run({ rentRollCsv: rr.replace("102,", "101,") }), /appears twice/));
t("refuses a missing deal field", () => { const d = { ...deal }; delete d.capRatePercent; refuses(() => run({ deal: d }), /capRatePercent/); });
t("refuses a loan sized by LTV with no price", () => { const d = { ...deal }; delete d.purchasePrice; refuses(() => run({ deal: d }), /purchasePrice/); });

t("CLI: import-csv writes a file that `validate` and `compute` accept", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-import-"));
  try {
    const cli = join(here, "cli.mjs"), f = (n) => join(here, "fixtures", "import", n), out = join(dir, "deal.ore");
    const a = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", f("rent-roll.csv"), "--expenses", f("expenses.csv"), "--deal", f("deal.json"), "-o", out], { encoding: "utf8" });
    eq(a.status, 0, a.stderr + a.stdout);
    const v = spawnSync(process.execPath, [cli, "validate", out], { encoding: "utf8" });
    eq(v.status, 0, v.stderr + v.stdout);
    const c = spawnSync(process.execPath, [cli, "compute", out], { encoding: "utf8", maxBuffer: 1 << 26 });
    eq(c.status, 0, c.stderr);
    const bad = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", f("rent-roll.csv"), "--expenses", f("expenses.csv")], { encoding: "utf8" });
    eq(bad.status, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
