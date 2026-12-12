#!/usr/bin/env node
// Tests for `ore import-csv`: synthetic fixtures only. The produced file must
// pass the schema and lint, and the engine must compute it; bad input must be
// refused by name, never filled in.
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { importCsv, ImportError, parseCsv, mapExpenseCategory, assumedDatesSummary } from "./import-csv.mjs";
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
t("a blank or expired lease_end is carried month to month, with or without a start", () => {
  const by = Object.fromEntries(ore.rentRoll.leases.map((l) => [l.suite, l]));
  for (const s of ["102", "202", "203"]) {
    eq(by[s].expirationDate, "2026-07-01", s);
    if (!by[s].notes.startsWith("Assumed month to month: ")) throw new Error(`${s}: ${by[s].notes}`);
  }
  eq(by["102"].commencementDate, "2025-11-01"); // stated start on or before the as-of date is kept
  eq(by["202"].commencementDate, "2026-06-01");
  eq(by["203"].commencementDate, "2024-06-01");
  eq(report.monthToMonthAssumed, 3);
  eq(report.monthToMonthUnits.join(), "102,202,203");
  eq(report.leaseStartBackfilled, 1);
  eq(report.commencementAssumedUnits.join(), "202");
  if (!/3 lease\(s\) assumed month to month/.test(ore.provenance.notes)) throw new Error(ore.provenance.notes);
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

// ---- leaseDatePolicy & date-assumption auditability (fixed-date synthetic cases) ----

const synthDeal = {
  name: "Synthetic Control Apartments",
  street1: "100 Main St",
  city: "Testville",
  state: "ZZ",
  postalCode: "00000",
  asOfDate: "2030-01-01",
  generalVacancyPercent: 0,
  creditLossPercent: 0,
  marketRentGrowthPercent: 0,
  expenseGrowthPercent: 0,
  capRatePercent: 6,
  discountRatePercent: 8,
  holdPeriodYears: 5,
  leaseTermMonths: 12,
  downtimeMonths: 0,
  renewalProbabilityPercent: 100,
  generatedAt: "2030-01-01T00:00:00Z",
};
const synthEx = "category,annual_amount\ninsurance,2400\n";
const synthRr = (...rows) => [
  "unit,unit_type,beds,baths,sf,current_rent,market_rent,lease_start,lease_end,status",
  ...rows,
].join("\n") + "\n";

t("synthetic two-case NOI proof: stated expiry ($9,600) vs blank expiry ($14,600) and strict refusal", () => {
  const rrStated = synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,2034-12-31,occupied");
  const rrBlank = synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,,occupied");

  // Control: stated expiry accepted in both default and strict modes -> Year 1 NOI $9,600, stabilized $15,600
  for (const policy of [undefined, "assume_missing", "require_stated"]) {
    const d = policy === undefined ? synthDeal : { ...synthDeal, leaseDatePolicy: policy };
    const { ore: o, report: r } = importCsv({ rentRollCsv: rrStated, expensesCsv: synthEx, deal: d });
    if (!schema(o)) throw new Error("stated case failed schema");
    const lintErrs = lint(o).filter((p) => (p.severity ? p.severity === "error" : p.code !== "advice"));
    eq(lintErrs.length, 0, "stated case lint errors");
    eq(r.leaseStartBackfilled, 0); eq(r.monthToMonthAssumed, 0);
    eq(o.rentRoll.leases[0].commencementDate, "2029-07-01");
    eq(o.rentRoll.leases[0].expirationDate, "2034-12-31");
    eq(o.rentRoll.leases[0].notes, undefined);
    const out = computeAll(o);
    eq(out.noi.year1NOI, 9600);
    eq(out.noi.stabilizedAtMarketNOI, 15600);
  }

  // Blank expiry by default: month to month to 2030-02-01 -> rolls after two months -> Year 1 NOI $14,600
  const { ore: ob, report: rb } = importCsv({ rentRollCsv: rrBlank, expensesCsv: synthEx, deal: synthDeal });
  if (!schema(ob)) throw new Error("blank case failed schema");
  const blankLintErrs = lint(ob).filter((p) => (p.severity ? p.severity === "error" : p.code !== "advice"));
  eq(blankLintErrs.length, 0, "blank case lint errors");
  eq(ob.rentRoll.leases[0].commencementDate, "2029-07-01");
  eq(ob.rentRoll.leases[0].expirationDate, "2030-02-01");
  eq(rb.leaseStartBackfilled, 0); eq(rb.monthToMonthAssumed, 1);
  if (!/^Assumed month to month: lease_end is blank.*Assumed expirationDate \(2030-02-01\)/.test(ob.rentRoll.leases[0].notes)) throw new Error(`missing assumption label: ${ob.rentRoll.leases[0].notes}`);
  if (!/1 lease\(s\) assumed month to month/.test(ob.provenance.notes)) throw new Error(`missing provenance note: ${ob.provenance.notes}`);
  const outB = computeAll(ob);
  eq(outB.noi.year1NOI, 14600);
  eq(outB.noi.stabilizedAtMarketNOI, 15600);

  // Blank expiry in strict mode: refused naming row and lease_end
  refuses(
    () => importCsv({ rentRollCsv: rrBlank, expensesCsv: synthEx, deal: { ...synthDeal, leaseDatePolicy: "require_stated" } }),
    /rent roll line 2:.*lease_end is blank.*require_stated/,
  );
});

t("strict leaseDatePolicy refuses every missing or unusable date category by row and field", () => {
  const strictDeal = { ...synthDeal, leaseDatePolicy: "require_stated" };
  // Blank lease_start with future lease_end (would backfill start)
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,,2034-12-31,occupied"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_start is blank.*require_stated/,
  );
  // Blank both dates (would assume MTM)
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,,,occupied"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_start is blank.*lease_end is blank.*require_stated/,
  );
  // Month-to-month status with blank dates, and with stated start + blank end
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,,,month_to_month"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_start is blank.*lease_end is blank.*require_stated/,
  );
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,,mtm"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_end is blank.*require_stated/,
  );
  // Stale lease_end strictly before asOfDate
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2029-01-01,2029-12-31,occupied"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_end \(2029-12-31\) is on or before asOfDate \(2030-01-01\).*require_stated/,
  );
  // Omitted lease_end column altogether
  const noEndCol = "unit,unit_type,sf,current_rent,market_rent,lease_start,status\n101,1 Bed,1000,1000,1500,2029-07-01,occupied\n";
  refuses(
    () => importCsv({ rentRollCsv: noEndCol, expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_end is blank.*require_stated/,
  );
  // lease_start >= lease_end
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2034-12-31,2034-12-31,occupied"), expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_start is not before lease_end/,
  );
});

t("as-of-day boundary vs ORE month-inclusive engine convention", () => {
  const strictDeal = { ...synthDeal, leaseDatePolicy: "require_stated" };
  // lease_end === asOfDate (2030-01-01):
  // - default mode treats end <= asOfDate as unusable and rewrites to 2030-02-01 (MTM assumed),
  //   which under ORE's month-inclusive engine yields 2 months in-place + 10 at market -> NOI $14,600.
  // - strict mode refuses it because the default importer would repair it.
  const rrOnAsOf = synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,2030-01-01,occupied");
  refuses(
    () => importCsv({ rentRollCsv: rrOnAsOf, expensesCsv: synthEx, deal: strictDeal }),
    /rent roll line 2:.*lease_end \(2030-01-01\) is on or before asOfDate \(2030-01-01\).*require_stated/,
  );
  const { ore: oOn, report: rOn } = importCsv({ rentRollCsv: rrOnAsOf, expensesCsv: synthEx, deal: synthDeal });
  eq(oOn.rentRoll.leases[0].expirationDate, "2030-02-01");
  eq(rOn.monthToMonthAssumed, 1); eq(rOn.leaseStartBackfilled, 0);
  eq(computeAll(oOn).noi.year1NOI, 14600);

  // lease_end === day after asOfDate (2030-01-02):
  // - accepted verbatim in both modes; ORE's month-inclusive engine runs Jan 2030 in-place and rolls Feb-Dec -> NOI $15,100,
  //   identical to 2030-01-31.
  for (const endDate of ["2030-01-02", "2030-01-31"]) {
    const rrAfter = synthRr(`101,1 Bed,1,1,1000,1000,1500,2029-07-01,${endDate},occupied`);
    const { ore: oAfter, report: rAfter } = importCsv({ rentRollCsv: rrAfter, expensesCsv: synthEx, deal: strictDeal });
    if (!schema(oAfter)) throw new Error(`boundary ${endDate} invalid`);
    eq(oAfter.rentRoll.leases[0].expirationDate, endDate);
    eq(rAfter.leaseStartBackfilled, 0); eq(rAfter.monthToMonthAssumed, 0);
    eq(computeAll(oAfter).noi.year1NOI, 15100);
  }
});

t("strict leaseDatePolicy leaves vacant and non-revenue rows on their existing paths", () => {
  const rrMixed = synthRr(
    "101,1 Bed,1,1,1000,1000,1500,2029-07-01,2034-12-31,occupied",
    "102,1 Bed,1,1,1000,,1500,,,vacant",
    "M1,1 Bed,1,1,1000,0,,,,manager",
  );
  const { ore: o, report: r } = importCsv({
    rentRollCsv: rrMixed, expensesCsv: synthEx, deal: { ...synthDeal, leaseDatePolicy: "require_stated" },
  });
  if (!schema(o)) throw new Error("mixed strict case failed schema");
  eq(r.units, 3); eq(r.leases, 1); eq(r.vacantSuites, 1); eq(r.nonRevenueUnits, 1);
  eq(r.leaseStartBackfilled, 0); eq(r.monthToMonthAssumed, 0);
  // Unit 101 ($12,000) + Unit 102 vacant leased up at market with 0 downtime ($18,000) - $2,400 = $27,600
  eq(computeAll(o).noi.year1NOI, 27600);
});

t("every assumed date is labelled on the lease, counted and listed by unit", () => {
  const rrAudit = synthRr(
    "101,1 Bed,1,1,1000,1000,1500,,2030-06-30,occupied",           // commencement only, one term before the end
    "102,1 Bed,1,1,1000,1000,1500,2029-07-01,,occupied",           // start, no end -> month to month
    "103,1 Bed,1,1,1000,1000,1500,2028-01-01,2028-12-31,occupied", // stale end -> month to month, start kept
    "104,1 Bed,1,1,1000,1000,1500,,,month_to_month",               // no dates -> month to month from asOfDate
    "105,1 Bed,1,1,1000,1000,1500,2030-03-01,,mtm",                // start after asOfDate -> asOfDate
    "106,1 Bed,1,1,1000,1000,1500,2030-01-01,,occupied",           // start on asOfDate is kept
    "107,1 Bed,1,1,1000,1000,1500,,2034-12-31,occupied",           // far end, blank start -> asOfDate
  );
  const { ore: o, report: r } = importCsv({ rentRollCsv: rrAudit, expensesCsv: synthEx, deal: synthDeal });
  if (!schema(o)) throw new Error("audit case failed schema");
  eq(r.monthToMonthUnits.join(), "102,103,104,105,106");
  eq(r.commencementAssumedUnits.join(), "101,104,105,107");
  eq(r.monthToMonthAssumed, 5); eq(r.leaseStartBackfilled, 4);
  const byUnit = Object.fromEntries(o.rentRoll.leases.map((l) => [l.suite, l]));
  eq(byUnit["101"].commencementDate, "2029-06-30");
  eq(byUnit["102"].commencementDate, "2029-07-01");
  eq(byUnit["103"].commencementDate, "2028-01-01");
  eq(byUnit["104"].commencementDate, "2030-01-01");
  eq(byUnit["105"].commencementDate, "2030-01-01");
  eq(byUnit["106"].commencementDate, "2030-01-01");
  eq(byUnit["107"].commencementDate, "2030-01-01");
  for (const s of r.monthToMonthUnits) {
    eq(byUnit[s].expirationDate, "2030-02-01", s);
    if (!byUnit[s].notes.startsWith("Assumed month to month: ")) throw new Error(`${s}: ${byUnit[s].notes}`);
    eq(byUnit[s].baseRent.schedule[0].startDate, byUnit[s].commencementDate, s);
  }
  for (const s of r.commencementAssumedUnits) {
    if (!byUnit[s].notes.includes(`Assumed commencementDate (${byUnit[s].commencementDate})`)) throw new Error(`${s}: ${byUnit[s].notes}`);
  }
  if (!/source status "month_to_month"/.test(byUnit["104"].notes)) throw new Error(byUnit["104"].notes);
  if (!/stated lease_start \(2030-03-01\) is after asOfDate/.test(byUnit["105"].notes)) throw new Error(byUnit["105"].notes);
  if (!/5 lease\(s\) assumed month to month/.test(o.provenance.notes)) throw new Error(o.provenance.notes);
  if (!/4 lease commencement date\(s\) assumed/.test(o.provenance.notes)) throw new Error(o.provenance.notes);
});

t("a stated start after an already-passed stated end is counted, listed and still month to month", () => {
  const rr = synthRr(
    "101,1 Bed,1,1,1000,1000,1500,2029-06-01,2028-12-31,occupied",  // start after a passed end, start already passed
    "102,1 Bed,1,1,1000,1000,1500,2030-03-01,2028-12-31,occupied",  // start after a passed end, start in the future
    "103,1 Bed,1,1,1000,1000,1500,2028-12-31,2028-12-31,occupied",  // start equals end: not after it
    "104,1 Bed,1,1,1000,1000,1500,2028-01-01,2028-12-31,occupied",  // ordinary stale end
    "105,1 Bed,1,1,1000,1000,1500,2031-01-01,2032-12-31,occupied",  // stated future start and end: as stated, no warning
    "106,1 Bed,1,1,1000,1000,1500,2029-07-01,,occupied",            // blank end: assumed, but no contradiction
  );
  const { ore: o, report: r } = importCsv({ rentRollCsv: rr, expensesCsv: synthEx, deal: synthDeal });
  if (!schema(o)) throw new Error("contradiction case failed schema");
  eq(r.dateContradictions, 2);
  eq(r.dateContradictionUnits.join(), "101,102");
  eq(r.monthToMonthUnits.join(), "101,102,103,104,106");
  const by = Object.fromEntries(o.rentRoll.leases.map((l) => [l.suite, l]));
  // the value is unchanged: month to month, exactly as for any other passed end
  eq(by["101"].commencementDate, "2029-06-01"); eq(by["101"].expirationDate, "2030-02-01");
  eq(by["102"].commencementDate, "2030-01-01"); eq(by["102"].expirationDate, "2030-02-01");
  eq(by["104"].expirationDate, "2030-02-01");
  // a stated future start and end is kept and is not warned about
  eq(by["105"].commencementDate, "2031-01-01"); eq(by["105"].expirationDate, "2032-12-31");
  if (!/^Assumed month to month: /.test(by["101"].notes)) throw new Error(by["101"].notes);
  if (!/2 lease\(s\) state a lease_start after a lease_end that had already passed/.test(o.provenance.notes)) throw new Error(o.provenance.notes);
  const none = importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2031-01-01,2032-12-31,occupied", "102,1 Bed,1,1,1000,1000,1500,2028-01-01,2028-12-31,occupied"), expensesCsv: synthEx, deal: synthDeal });
  eq(none.report.dateContradictions, 0);
  if (/after a lease_end that had already passed/.test(none.ore.provenance.notes)) throw new Error("warned on a clean roll");
  if (/after a lease_end/.test(assumedDatesSummary(none.report))) throw new Error("summary warned on a clean roll");
  if (!/warning: lease_start is after a lease_end that had already passed.*2 unit\(s\): 101, 102/.test(assumedDatesSummary(r))) throw new Error(assumedDatesSummary(r));
  refuses(
    () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2029-06-01,2028-12-31,occupied"), expensesCsv: synthEx, deal: { ...synthDeal, leaseDatePolicy: "require_stated" } }),
    /lease_start is not before lease_end|on or before asOfDate/,
  );
});

t("an occupied unit with a blank start and a distant end still pays its rent in year 1", () => {
  const { ore: o } = importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,,2034-12-31,occupied"), expensesCsv: synthEx, deal: synthDeal });
  eq(computeAll(o).noi.year1NOI, 9600);
});

t("a month-to-month note comes before the source status and row notes", () => {
  const csv = "unit,unit_type,sf,current_rent,market_rent,status,notes\nM1,1 Bed,1000,1000,1500,manager,area estimated\n";
  const { ore: o } = importCsv({ rentRollCsv: csv, expensesCsv: synthEx, deal: synthDeal });
  const n = o.rentRoll.leases[0].notes;
  if (!n.startsWith("Assumed month to month: ") || !n.endsWith("Source status: manager. area estimated")) throw new Error(n);
});

t("CLI: prints the count and unit ids of assumed dates, on stderr when the file goes to stdout", () => {
  const cli = join(here, "cli.mjs"), f = (n) => join(here, "fixtures", "import", n);
  const a = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", f("rent-roll.csv"), "--expenses", f("expenses.csv"), "--deal", f("deal.json")], { encoding: "utf8" });
  eq(a.status, 0, a.stderr);
  JSON.parse(a.stdout); // stdout stays a clean .ore file
  for (const line of ["assumed dates: 4 ", "assumed month to month: 3 unit(s): 102, 202, 203", "assumed commencementDate: 1 unit(s): 202"]) {
    if (!a.stderr.includes(line)) throw new Error(`missing "${line}" in: ${a.stderr}`);
  }
});

t("CLI: prints a warning line for a start after a passed end, and --report carries the count", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-contra-"));
  try {
    const cli = join(here, "cli.mjs");
    const exPath = join(dir, "ex.csv"), dealPath = join(dir, "deal.json"), rrPath = join(dir, "rr.csv");
    writeFileSync(exPath, synthEx);
    writeFileSync(dealPath, JSON.stringify(synthDeal));
    writeFileSync(rrPath, synthRr("101,1 Bed,1,1,1000,1000,1500,2029-06-01,2028-12-31,occupied"));
    const r = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", rrPath, "--expenses", exPath, "--deal", dealPath, "--report"], { encoding: "utf8" });
    eq(r.status, 0, r.stderr);
    JSON.parse(r.stdout);
    if (!/warning: lease_start is after a lease_end that had already passed .*1 unit\(s\): 101/.test(r.stderr)) throw new Error(r.stderr);
    if (!/"dateContradictions": 1/.test(r.stderr)) throw new Error(r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

t("rejects invalid leaseDatePolicy values", () => {
  for (const bad of ["strict", "", null, 123, true]) {
    refuses(
      () => importCsv({ rentRollCsv: synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,2034-12-31,occupied"), expensesCsv: synthEx, deal: { ...synthDeal, leaseDatePolicy: bad } }),
      /leaseDatePolicy must be "assume_missing" or "require_stated"/,
    );
  }
});

t("CLI: strict leaseDatePolicy creates no file on failure, preserves existing output, and writes valid output on success", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-strict-"));
  try {
    const cli = join(here, "cli.mjs");
    const exPath = join(dir, "ex.csv"), dealPath = join(dir, "deal.json");
    const rrBadPath = join(dir, "rr-bad.csv"), rrGoodPath = join(dir, "rr-good.csv");
    writeFileSync(exPath, synthEx);
    writeFileSync(dealPath, JSON.stringify({ ...synthDeal, leaseDatePolicy: "require_stated" }));
    writeFileSync(rrBadPath, synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,,occupied"));
    writeFileSync(rrGoodPath, synthRr("101,1 Bed,1,1,1000,1000,1500,2029-07-01,2034-12-31,occupied"));

    // 1. Failure creates no .ore file
    const missingOut = join(dir, "should-not-exist.ore");
    const r1 = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", rrBadPath, "--expenses", exPath, "--deal", dealPath, "-o", missingOut], { encoding: "utf8" });
    eq(r1.status, 2, r1.stderr);
    if (!/rent roll line 2:.*lease_end is blank/.test(r1.stderr)) throw new Error(`unexpected stderr: ${r1.stderr}`);
    eq(existsSync(missingOut), false, "failed strict import must not create output file");

    // 2. Failure leaves an existing output file untouched
    const existingOut = join(dir, "existing.ore");
    const sentinel = '{"sentinel": true}\n';
    writeFileSync(existingOut, sentinel);
    const r2 = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", rrBadPath, "--expenses", exPath, "--deal", dealPath, "-o", existingOut], { encoding: "utf8" });
    eq(r2.status, 2, r2.stderr);
    eq(readFileSync(existingOut, "utf8"), sentinel, "failed strict import must leave existing output intact");

    // 3. Success writes valid .ore that validates and computes exact Year 1 NOI ($9,600)
    const okOut = join(dir, "ok.ore");
    const r3 = spawnSync(process.execPath, [cli, "import-csv", "--rent-roll", rrGoodPath, "--expenses", exPath, "--deal", dealPath, "-o", okOut, "--report"], { encoding: "utf8" });
    eq(r3.status, 0, r3.stderr + r3.stdout);
    if (!/"leaseStartBackfilled": 0/.test(r3.stdout) || !/"monthToMonthAssumed": 0/.test(r3.stdout)) {
      throw new Error(`expected zero date-assumption counters in CLI --report output: ${r3.stdout}`);
    }
    if (!/assumed dates: 0 /.test(r3.stdout)) throw new Error(`expected a zero assumed-date count: ${r3.stdout}`);
    const v = spawnSync(process.execPath, [cli, "validate", okOut], { encoding: "utf8" });
    eq(v.status, 0, v.stderr + v.stdout);
    const c = spawnSync(process.execPath, [cli, "compute", okOut], { encoding: "utf8", maxBuffer: 1 << 26 });
    eq(c.status, 0, c.stderr);
    const computed = JSON.parse(c.stdout);
    eq(computed.noi.year1NOI, 9600);
    eq(computed.noi.stabilizedAtMarketNOI, 15600);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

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
