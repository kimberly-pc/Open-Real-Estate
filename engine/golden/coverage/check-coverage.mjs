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
//   hybrid-recovery            reimbursement.baseYearExpenseIds on an in-place MG lease
//   hybrid-recovery-market     baseYearExpenseIds on a market MG leasing profile (vacant-suite lease-up and renewal)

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

// ---- 4. Hybrid recovery: in-place MG lease with base-year items ----------------------------
// Building 10,000 SF. Expenses grow 5%/yr, stepping on each anniversary: g(y) = 1.05^(y-1).
//   CAM 60,000 g, taxes 40,000 g, insurance 10,000 g (all recoverable), management fee 3% of EGR (recoverable).
// Tenant H: 4,000 SF = share s = 0.40, MG, baseYearExpenseIds [taxes, insurance], base-year total 45,000.
//   Net items (CAM) are recovered in full; the named items only above 45,000:
//     Rfix(y) = 0.40 x (60,000 g + max(0, 50,000 g - 45,000))
// Tenant G: 6,000 SF gross, no recoveries. Rent R = 120,000/yr (H 48,000 + G 72,000), no vacancy or credit loss.
// The recoverable fee (f = 0.03) is charged on EGR = R + Rc and H reimburses its share s of it:
//     Rc = Rfix + s x f x (R + Rc)   =>   Rc = (Rfix + s f R) / (1 - s f)
//   NOI = R + Rc - (CAM + taxes + insurance) - f x (R + Rc)
{
  const r = load("hybrid-recovery");
  const s = 0.4, f = 0.03, R = 120000;
  for (let y = 1; y <= 5; y++) {
    const g = 1.05 ** (y - 1);
    const rfix = s * (60000 * g + Math.max(0, 50000 * g - 45000));
    const rc = (rfix + s * f * R) / (1 - s * f);
    const row = r.cashFlows.annual[y - 1];
    check(`hybrid year ${y} recoveries`, row.expenseRecoveries, rc);
    check(`hybrid year ${y} NOI`, row.noi, R + rc - 110000 * g - f * (R + rc));
  }
}

// ---- 5. Hybrid recovery: market MG profile naming taxes as its base-year item ---------------
// Building 10,000 SF, expenses as above (CAM 60,000 g, taxes 40,000 g, insurance 10,000 g; fee 3% of EGR, recoverable).
// 5,000 SF gross lease (no recoveries) + 5,000 SF vacant suite (share 0.5) let at month 0 on a 36-month
// MG profile with baseYearExpenseIds [taxes], 100% renewal. Rent: suite 5,000/month + gross lease 5,000/month.
// Each market lease recovers 0.5 x (CAM + insurance in full + taxes above taxes in the lease's first month).
//   Lease 1 starts month 0 (base = 40,000 at g = 1):     years 1-3, base 40,000
//   Lease 2 starts month 36 (base = 40,000 x 1.05^3):    years 4-5, base 40,000 x 1.05^3
// The suite reimburses its share s = 0.5 of the fee (the gross lease does not), R = 120,000:
//     Rc = Rfix + s f (R + Rc)  =>  Rc = (Rfix + s f R) / (1 - s f),  NOI = R + Rc - 110,000 g - f (R + Rc)
{
  const r = load("hybrid-recovery-market");
  for (let y = 1; y <= 5; y++) {
    const g = 1.05 ** (y - 1);
    const base = y <= 3 ? 40000 : 40000 * 1.05 ** 3;
    const rfix = 0.5 * (70000 * g + Math.max(0, 40000 * g - base));
    const rec = (rfix + 0.5 * 0.03 * 120000) / (1 - 0.5 * 0.03);
    const row = r.cashFlows.annual[y - 1];
    check(`hybrid market year ${y} recoveries`, row.expenseRecoveries, rec);
    check(`hybrid market year ${y} NOI`, row.noi, 120000 + rec - 110000 * g - 0.03 * (120000 + rec));
  }
}

if (failures) { console.error(`${failures} hand-calculation check(s) failed`); process.exit(1); }
console.log("all hand-calculation checks passed");
