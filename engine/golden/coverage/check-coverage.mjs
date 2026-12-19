#!/usr/bin/env node
// Independent hand calculations for the coverage fixtures in this folder.
//   node engine/golden/coverage/check-coverage.mjs
//
// The locked goldens (*.golden.json, written by `npm run golden:update`) pin whatever the
// engine prints. This script is what says those numbers are right: each case below works
// the expected figures out here from the fixture's stated inputs, with closed arithmetic
// and no engine code, then compares them with the engine to the whole dollar.
//
// Paths covered (no file under examples/ reaches them):
//   mg-stop-and-base-year      reimbursement.expenseStopPerSF; reimbursement.baseYear without
//                              baseYearExpenseAmount (the engine deflates current expenses)
//   expense-cap-*              expenseCap.basis non_cumulative and cumulative (and
//                              cumulative_compounded, whose only example never binds)
//   dcf-timing-*               discountTiming "annual", periodConvention "mid", on both timings
//   landlord-rights            lease.landlordRights[]: terminable-SF schedule, lease to break

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const load = (name) => computeAll(JSON.parse(readFileSync(join(here, name + ".ore"), "utf8")));

let failures = 0;
function check(label, got, want) {
  if (Math.abs(got - want) <= 1) { console.log(`PASS  ${label}: ${got} (hand ${Math.round(want)})`); return; }
  failures++;
  console.error(`FAIL  ${label}: engine ${got}, hand calculation ${Math.round(want)}`);
}

// ---- 1. MG expense stop and estimated base year ---------------------------------------
// Building 10,000 SF. Recoverable expenses E(y) = 100,000 x 1.05^(y-1) (CAM 60,000 + taxes 40,000, both +5%/yr).
//  A: 4,000 SF = 40% share, stop $5.00/SF on its own 4,000 SF = $20,000, restated at building level
//     as 20,000 / 0.40 = $50,000/yr. Recovery = 0.40 x max(0, E - 50,000).
//  B: 4,000 SF = 40% share, baseYear 2028, analysis start 2030, so the base is today's
//     expenses deflated two years at 5%: 100,000 / 1.05^2 = 90,702.95. Recovery = 0.40 x max(0, E - base).
//  C: 2,000 SF gross, no recovery. Rent is $10,000/month = $120,000/yr, no vacancy, no growth.
//  NOI = 120,000 + recoveries - E.
{
  const r = load("mg-stop-and-base-year");
  const baseB = 100000 / 1.05 ** 2;
  for (let y = 1; y <= 5; y++) {
    const E = 100000 * 1.05 ** (y - 1);
    const rec = 0.4 * Math.max(0, E - 50000) + 0.4 * Math.max(0, E - baseB);
    const row = r.cashFlows.annual[y - 1];
    check(`mg year ${y} recoveries`, row.expenseRecoveries, rec);
    check(`mg year ${y} NOI`, row.noi, 120000 + rec - E);
  }
  check("mg direct cap (year-1 NOI / 6%)", r.directCap.indicatedValue, (120000 + 0.4 * 50000 + 0.4 * (100000 - baseB) - 100000) / 0.06);
}

// ---- 2. Expense-cap bases -----------------------------------------------------------------
// One NNN tenant, 100% share, rent $120,000/yr. Controllable CAM: 100,000 in year 1, then x1.10, x1.00, x1.10, x1.10
// into years 2..5 (growth curve steps 10, 0, 10 from year 1, 2, 3; a step applies on the
// next anniversary). Taxes 30,000 x 1.02^(y-1) are non-controllable and never capped. Cap 5%.
// The tenant is billed CAM up to the ceiling; the excess stays with the landlord, so
// recoveries = CAM + taxes - excess and NOI = 120,000 - excess (opex equals CAM + taxes).
//   cumulative:             ceiling(y) = 100,000 x (1 + 0.05 x (y-1))
//   cumulative_compounded:  ceiling(y) = 100,000 x 1.05^(y-1)
//   non_cumulative:         ceiling(y) = billed(y-1) x 1.05, billed(y) = min(CAM(y), ceiling(y)); ceiling(1) = 100,000
{
  const cam = [100000];
  for (const g of [10, 0, 10, 10]) cam.push(cam.at(-1) * (1 + g / 100));
  const hand = {
    cumulative: cam.map((_, i) => 100000 * (1 + 0.05 * i)),
    cumulative_compounded: cam.map((_, i) => 100000 * 1.05 ** i),
    non_cumulative: (() => {
      const ceil = []; let billed = 100000;
      cam.forEach((c, i) => { ceil.push(i === 0 ? 100000 : billed * 1.05); billed = Math.min(c, ceil[i]); });
      return ceil;
    })(),
  };
  for (const basis of Object.keys(hand)) {
    const r = load("expense-cap-" + basis.replaceAll("_", "-"));
    for (let y = 1; y <= 5; y++) {
      const tax = 30000 * 1.02 ** (y - 1);
      const excess = Math.max(0, cam[y - 1] - hand[basis][y - 1]);
      const row = r.cashFlows.annual[y - 1];
      check(`${basis} year ${y} recoveries`, row.expenseRecoveries, cam[y - 1] + tax - excess);
      check(`${basis} year ${y} NOI`, row.noi, 120000 - excess);
    }
  }
}

// ---- 3. Discount timing ---------------------------------------------------------------------
// NOI is $100,000 every year ($120,000 rent less $20,000 expenses), cash flow equals NOI (no TI, LC or
// below-the-line), 3-year hold, 8% discount rate, exit $1,300,000 gross and net, always discounted
// 3 years at 8%.
//   annual, end : sum over y = 1..3 of 100,000 / 1.08^y
//   annual, mid : sum over y = 1..3 of 100,000 / 1.08^(y - 0.5)
//   monthly, mid: sum over m = 1..36 of (100,000/12) / 1.08^((m - 0.5)/12)
{
  const pvTerm = 1300000 / 1.08 ** 3;
  const cases = {
    "dcf-timing-annual-end": [1, 2, 3].reduce((s, y) => s + 100000 / 1.08 ** y, 0),
    "dcf-timing-annual-mid": [1, 2, 3].reduce((s, y) => s + 100000 / 1.08 ** (y - 0.5), 0),
    "dcf-timing-monthly-mid": Array.from({ length: 36 }, (_, i) => i + 1).reduce((s, m) => s + 100000 / 12 / 1.08 ** ((m - 0.5) / 12), 0),
  };
  for (const [name, pvOp] of Object.entries(cases)) {
    const r = load(name);
    check(`${name} PV of operations`, r.dcf.pvOperating, pvOp);
    check(`${name} PV of exit`, r.dcf.pvTerminal, pvTerm);
    check(`${name} indicated value`, r.dcf.indicatedValue, pvOp + pvTerm);
  }
  // sensitivity grid follows the same timing: the 7% cell (the grid steps 7, 7.5, 8, 8.5, 9)
  // recomputed by hand for the annual end-of-period case
  const s = load("dcf-timing-annual-end").sensitivity;
  const row7 = s.discountRatesPercent.indexOf(7);
  const hand7 = [1, 2, 3].reduce((x, y) => x + 100000 / 1.07 ** y, 0) + 1300000 / 1.07 ** 3;
  check("dcf-timing-annual-end sensitivity at 7%", s.values[row7][0], hand7);
}

// ---- 4. Landlord rights: terminable-SF schedule and weighted average lease to break ------
// Start 2030-01-01. Rents: A 4,000 SF at $1/SF/mo = 48,000/yr, B 3,000 SF = 36,000, C 2,000 SF = 24,000,
// D 1,000 SF at $2/SF/mo = 24,000; in-place 132,000/yr on 10,000 SF. Leases A-D expire 2049-12-31.
//  A: termination right, 180 days' notice, exercisable from 2032-03-01 -> effective 2032-08-28 (Mar 31 + Apr 30 + May 31
//     + Jun 30 + Jul 31 + Aug 27 = 180 days after 03-01). Month index 31 -> analysis year 3. Relocation right is not a break.
//  B: termination, 365 days' notice from the start -> effective 2031-01-01, month 12 -> analysis year 2.
//  C: termination exercisable from 2049-10-15 + 120 days = 2050-02-12, after expiry: not a break.
// Cumulative terminable: year 1 none; year 2 B = 3,000 SF / 36,000; year 3 A + B = 7,000 SF / 84,000.
// WALT-style remaining term in months: A 32 (months 0..31), B 13, C and D 240. By rent:
//   (48,000 x 32/12 + 36,000 x 13/12 + 24,000 x 20 + 24,000 x 20) / 132,000; by SF likewise on SF.
{
  const r = load("landlord-rights").landlordRights;
  const days = (d, n) => new Date(Date.UTC(2032, 2, 1 + n)).toISOString().slice(0, 10);
  check("rights count", r.rightCount, 4);
  check("rights: relocation SF", r.relocationSF, 4000);
  check("rights: terminable leases", r.terminableLeaseCount, 2);
  check("rights: year 1 terminable SF", r.schedule[0].cumulativeTerminableSF, 0);
  check("rights: year 2 terminable SF", r.schedule[1].cumulativeTerminableSF, 3000);
  check("rights: year 2 terminable rent", r.schedule[1].cumulativeTerminableAnnualRent, 36000);
  check("rights: year 3 terminable SF", r.schedule[2].cumulativeTerminableSF, 7000);
  check("rights: year 3 terminable rent", r.schedule[2].cumulativeTerminableAnnualRent, 84000);
  check("rights: year 3 percent of rent (x100)", r.schedule[2].percentOfInPlaceRent * 100, (84000 / 132000) * 10000);
  check("rights: schedule length", r.schedule.length, 3);
  if (r.leases[0].earliestBreakDate !== days("", 180)) { failures++; console.error(`FAIL  rights: A break date ${r.leases[0].earliestBreakDate} vs ${days("", 180)}`); }
  else console.log(`PASS  rights: A break date ${r.leases[0].earliestBreakDate}`);
  if (r.leases[2].earliestBreakDate !== null) { failures++; console.error("FAIL  rights: C must not be a break"); }
  else console.log("PASS  rights: C right after expiry is not a break");
  check("rights: WALB by rent (x100)", r.weightedAverageLeaseToBreakYearsByRent * 100, ((48000 * 32 / 12 + 36000 * 13 / 12 + 24000 * 20 + 24000 * 20) / 132000) * 100);
  check("rights: WALB by SF (x100)", r.weightedAverageLeaseToBreakYearsBySF * 100, ((4000 * 32 / 12 + 3000 * 13 / 12 + 2000 * 20 + 1000 * 20) / 10000) * 100);
  // the right is disclosure: stripping it moves no valuation figure
  const withR = load("landlord-rights");
  const bare = JSON.parse(readFileSync(join(here, "landlord-rights.ore"), "utf8"));
  for (const l of bare.rentRoll.leases) delete l.landlordRights;
  const b = computeAll(bare);
  const same = JSON.stringify([withR.noi, withR.directCap, withR.dcf, withR.cashFlows, withR.concluded]) === JSON.stringify([b.noi, b.directCap, b.dcf, b.cashFlows, b.concluded]);
  if (!same) { failures++; console.error("FAIL  rights: removing landlordRights moved a valuation figure"); } else console.log("PASS  rights: no valuation figure depends on landlordRights");
}

if (failures) { console.error(`${failures} hand-calculation check(s) failed`); process.exit(1); }
console.log("all hand-calculation checks passed");
