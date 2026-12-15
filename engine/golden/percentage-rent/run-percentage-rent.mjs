#!/usr/bin/env node
// Percentage-rent conformance (issue 49): lease.percentageRent.
//   node engine/golden/percentage-rent/run-percentage-rent.mjs
//
// Base file: percentage-rent.ore (synthetic: four shops on gross leases, no
// expenses, flat base rent, analysis start 2030-01-01). Each expectation below is
// worked out by hand in this file, in whole dollars, and compared with the
// engine's year-1 and year-2 annual rows and its monthly model.
//
//   A  8,000 SF, base $25/SF/yr = 200,000/yr; natural breakpoint, 6%, sales
//      $625/SF = 5,000,000, +4% a year. Natural breakpoint = 200,000 / 0.06.
//      year 1: 0.06 x 5,000,000 - 200,000 = 100,000
//      year 2: 0.06 x 5,200,000 - 200,000 = 112,000
//   B  base 150,000/yr; artificial breakpoint 1,800,000, 5%, sales 2,100,000,
//      lease ends 2030-06-30: 5% x (2,100,000 - 1,800,000) = 15,000/yr, six
//      months of it in year 1 = 7,500, then no lease and nothing
//   C  percentageRent with no sales: no percentage rent and a warning
//   D  natural breakpoint, sales 300/SF x 4,000 = 1,200,000, 6% = 72,000 < base
//      100,000: below the breakpoint, no percentage rent

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel, computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "percentage-rent.ore"), "utf8"));
const clone = () => JSON.parse(JSON.stringify(base));
let failures = 0;
function eq(label, got, want) {
  if (got === want) { console.log(`PASS  ${label}`); return; }
  failures++;
  console.error(`FAIL  ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const codes = (out) => out.warnings.map((w) => w.code);

// ---- base case: no allowances, no fee
{
  const out = computeAll(clone());
  const [y1, y2] = out.cashFlows.annual;
  // base rent: A 200,000 + B six months of 150,000 (75,000) + C 100,000 + D 100,000
  eq("Y1 scheduled base rent", y1.scheduledBaseRent, 475000);
  eq("Y1 percentage rent (A 100,000 + B 7,500)", y1.percentageRent, 107500);
  eq("Y1 EGR = base + percentage rent", y1.effectiveGrossRevenue, 582500);
  eq("Y1 NOI (no expenses)", y1.noi, 582500);
  eq("Y1 absorption vacancy is zero", y1.absorptionVacancy, 0);
  // year 2: B has expired and nothing re-lets (no leasing profile)
  eq("Y2 scheduled base rent (A, C, D)", y2.scheduledBaseRent, 400000);
  eq("Y2 percentage rent (A grown 4%)", y2.percentageRent, 112000);
  eq("Y2 EGR", y2.effectiveGrossRevenue, 512000);
  eq("bridge Y1 carries the line", out.noiBridgeYear1.percentageRent, 107500);
  eq("warning: lease C has no sales", codes(out).includes("percentage_rent_no_sales"), true);
  eq("warning: lease B ends at expiry", out.warnings.some((w) => w.code === "percentage_rent_ends_at_expiry" && w.message.includes("Lease B")), true);
  // monthly detail: A's first month is (0.06 x 5,000,000 - 200,000) / 12; B stops after June
  const model = buildModel(clone(), 48, { add() {}, list: [] });
  const month0 = 100000 / 12 + 15000 / 12;
  eq("month 0 percentage rent", Math.abs(model.pctRent[0] - month0) < 1e-9, true);
  eq("month 6 percentage rent (B expired)", Math.abs(model.pctRent[6] - 100000 / 12) < 1e-9, true);
  eq("month 12 percentage rent (A year 2)", Math.abs(model.pctRent[12] - 112000 / 12) < 1e-9, true);
}

// ---- free rent abates base rent only; the natural breakpoint stays on contract rent
{
  const d = clone();
  d.rentRoll.leases[0].freeRent = [{ startDate: "2030-01-01", endDate: "2030-02-28" }];
  const y1 = computeAll(d).cashFlows.annual[0];
  eq("free rent: base rent less two months of A (33,333)", y1.scheduledBaseRent, 475000 - 33333);
  eq("free rent: free rent line", y1.freeRent, -33333);
  eq("free rent: percentage rent unchanged", y1.percentageRent, 107500);
}

// ---- general vacancy and credit loss apply to percentage rent like base rent
{
  const d = clone();
  d.marketAssumptions = { asOfDate: "2030-01-01", growth: { marketRent: 0, expenses: 0 }, generalVacancyPercent: 5, creditLossPercent: 1 };
  const y1 = computeAll(d).cashFlows.annual[0];
  // EGR = rent x (1 - 5%) x (1 - 1%), rent = 475,000 + 107,500
  eq("allowances: EGR", y1.effectiveGrossRevenue, Math.round(582500 * 0.95 * 0.99));
  eq("allowances: general vacancy", y1.generalVacancy, -Math.round(582500 * 0.05));
}

// ---- a percent-of-EGR fee and a percent-of-scheduled-rent fee both see it
{
  const d = clone();
  d.expenses.items[0].amount = 4;
  eq("fee on EGR: NOI = 582,500 x 0.96", computeAll(d).cashFlows.annual[0].noi, Math.round(582500 * 0.96));
  d.expenses.items[0].percentOf = "scheduled_rent";
  d.expenses.items[0].amount = 3;
  eq("fee on scheduled rent includes percentage rent", computeAll(d).cashFlows.annual[0].managementFee, -Math.round(582500 * 0.03));
}

// ---- a deal with no percentage rent has no percentageRent line at all
{
  const d = clone();
  for (const l of d.rentRoll.leases) delete l.percentageRent;
  const out = computeAll(d);
  eq("no percentage rent: no key in the annual row", "percentageRent" in out.cashFlows.annual[0], false);
  eq("no percentage rent: EGR is base rent only", out.cashFlows.annual[0].effectiveGrossRevenue, 475000);
}

// ---- a signed-not-yet-commenced lease earns nothing before commencement
{
  const d = clone();
  d.rentRoll.leases[0].commencementDate = "2030-07-01";
  d.rentRoll.leases[0].baseRent.schedule[0].startDate = "2030-07-01";
  const y1 = computeAll(d).cashFlows.annual[0];
  // A starts in month 6: six months of 100,000 / 12 = 50,000, plus B's 7,500
  eq("late commencement: percentage rent starts with the lease", y1.percentageRent, 57500);
}

// ---- direct cap: year1 keeps percentage rent (a year-1 forecast); in_place is contractual rent only
{
  const cap = (basis, mutate) => {
    const d = clone();
    d.valuation.directCap = { capRatePercent: 5, noiBasis: basis, applyGeneralVacancy: true };
    mutate?.(d);
    return computeAll(d).directCap.basisNOI;
  };
  const strip = (d) => { for (const l of d.rentRoll.leases) delete l.percentageRent; };
  eq("year1 basis with percentage rent", cap("year1"), 582500);
  eq("year1 basis without percentage rent", cap("year1", strip), 475000);
  // in_place: month 0 base rent 45,833.33 x 12 = 550,000 either way (B's expiry is not annualised away,
  // but its percentage rent is never counted)
  eq("in_place basis with percentage rent = without", cap("in_place"), 550000);
  eq("in_place basis without percentage rent", cap("in_place", strip), 550000);
  // allowances off the basis: 5% general vacancy, 1% credit loss, applyGeneralVacancy false adds the
  // year-1 allowances back, from the model with no percentage rent:
  // month 0 NOI 45,833.33 x 0.9405 x 12 = 517,275; allowances 23,750 + 4,512.50
  const gvOff = (d) => {
    d.marketAssumptions = { asOfDate: "2030-01-01", growth: { marketRent: 0, expenses: 0 }, generalVacancyPercent: 5, creditLossPercent: 1 };
    d.valuation.directCap.applyGeneralVacancy = false;
  };
  const inPlaceGv = (mutate) => {
    const d = clone();
    d.valuation.directCap = { capRatePercent: 5, noiBasis: "in_place", applyGeneralVacancy: false };
    gvOff(d);
    mutate?.(d);
    return computeAll(d).directCap.basisNOI;
  };
  eq("in_place with allowances added back, with percentage rent", inPlaceGv(), 545538);
  eq("in_place with allowances added back, without percentage rent", inPlaceGv(strip), 545538);
}

// ---- fee simple drops the block, and says so
{
  const d = clone();
  d.valuation.interestAppraised = "fee_simple";
  eq("fee simple: warning", codes(computeAll(d)).includes("percentage_rent_fee_simple"), true);
}

// ---- a breakpoint that contradicts its type is not guessed at
{
  const d = clone();
  delete d.rentRoll.leases[1].percentageRent.breakpoint.amountAnnual; // artificial with no amount
  const out = computeAll(d);
  eq("artificial with no amount: warning", codes(out).includes("percentage_rent_breakpoint_invalid"), true);
  eq("artificial with no amount: no percentage rent for B (A only)", out.cashFlows.annual[0].percentageRent, 100000);
  const n = clone();
  n.rentRoll.leases[0].percentageRent.breakpoint.amountAnnual = 1; // natural with an amount: ignored
  const o2 = computeAll(n);
  eq("natural with an amount: warning", codes(o2).includes("percentage_rent_breakpoint_invalid"), true);
  eq("natural with an amount: amount ignored", o2.cashFlows.annual[0].percentageRent, 107500);
}

process.exit(failures ? 1 : 0);
