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
//   closing-credits            creditedAtClosing on freeRent, tenantImprovements and leasingCommissions;
//                              the closingCredits output
//   dcf-timing-*               discountTiming "annual", periodConvention "mid", on both timings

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

// ---- 4. Seller closing credits (creditedAtClosing) -------------------------------------------
// 10,000 SF, three gross leases, no vacancy or recoveries, operating expenses $40,000/yr flat.
//  A (4,000 SF, $4,000/mo): free rent Jan-Mar 2030 at 100%, TI $20,000 and LC $1.50/SF x 4,000 = $6,000,
//    all creditedAtClosing. Credit: free rent 3 x 4,000 = 12,000; TI 20,000; LC 6,000. None of it reaches the hold.
//  B (4,000 SF, $4,000/mo): a 50% abatement Jan-Apr 2030 creditedAtClosing, overlapping a 100% abatement
//    in March that the buyer bears. March: the buyer-borne 100% leaves nothing to credit (rent factor 0
//    with or without the 50%), so the March rent of 4,000 is lost in the hold. Jan, Feb, Apr: the 50%
//    is credited, 3 x 4,000 x 0.50 = 6,000, and rent is collected in full. TI $10,000 (Mar), buyer-funded.
//  C (2,000 SF, $2,000/mo): LC $3,000 (Jun), buyer-paid.
// Year 1: scheduled rent = A 48,000 + B (48,000 - 4,000) + C 24,000 = 116,000; free rent in the hold = 4,000;
//   NOI = 116,000 - 40,000 = 76,000; TI 10,000, LC 3,000; cash flow = 76,000 - 13,000 = 63,000.
// Years 2-5: rent 120,000, NOI 80,000. Direct cap on year-1 NOI at 6% = 76,000 / 0.06.
{
  const r = load("closing-credits");
  const c = r.closingCredits;
  check("closing credits: free rent", c.freeRent, 3 * 4000 + 3 * 4000 * 0.5);
  check("closing credits: TI", c.tenantImprovements, 20000);
  check("closing credits: LC", c.leasingCommissions, 1.5 * 4000);
  check("closing credits: total", c.total, 18000 + 20000 + 6000);
  check("closing credits: item count (A free, A TI, A LC, B free)", c.items.length, 4);
  const y1 = r.cashFlows.annual[0];
  check("closing credits year 1 scheduled rent", y1.scheduledBaseRent, 48000 + 44000 + 24000);
  check("closing credits year 1 free rent in the hold", y1.freeRent, -4000);
  check("closing credits year 1 NOI", y1.noi, 76000);
  check("closing credits year 1 TI", y1.tiCosts, -10000);
  check("closing credits year 1 LC", y1.lcCosts, -3000);
  check("closing credits year 1 cash flow", y1.cashFlow, 63000);
  check("closing credits year 2 NOI", r.cashFlows.annual[1].noi, 80000);
  check("closing credits direct cap", r.directCap.indicatedValue, 76000 / 0.06);
}

if (failures) { console.error(`${failures} hand-calculation check(s) failed`); process.exit(1); }
console.log("all hand-calculation checks passed");
