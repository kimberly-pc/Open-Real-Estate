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
//   mg-base-year-tax-reassessment  the same deflation with valuation.taxReassessment on (issue 120)
//   expense-cap-*              expenseCap.basis non_cumulative and cumulative (and
//                              cumulative_compounded, whose only example never binds)
//   general-vacancy-excluded   lease.excludeFromGeneralVacancy
//   dcf-timing-*               discountTiming "annual", periodConvention "mid", on both timings
<<<<<<< HEAD
//   hybrid-recovery            reimbursement.baseYearExpenseIds on an in-place MG lease
//   hybrid-recovery-market     baseYearExpenseIds on a market MG leasing profile (vacant-suite lease-up and renewal)
=======
//   lease-status               lease.status: rent and area by status, no figure moves
>>>>>>> kpc/lease-status-128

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

// ---- 1b. Estimated MG base year with a property-tax reassessment (issue 120) ----------------
// Building 10,000 SF. CAM 60,000 and taxes 40,000 as the file states them, both +5%/yr. The valuation
// reassesses the tax on acquisition to price x rate = 5,000,000 x 1.1% = 55,000 (still +5%/yr), so the
// operating expenses of year y are E(y) = (60,000 + 55,000) x 1.05^(y-1).
// The base year predates the sale, so each estimated base is deflated from the STATED tax:
//  B: 4,000 SF = 40% share, baseYear 2028, start 2030: base = (60,000 + 40,000) / 1.05^2 = 90,702.95.
//     Recovery = 0.40 x max(0, E - base).   (Deflating the reassessed 115,000 would give 104,308.20.)
//  D: 3,000 SF = 30% share, baseYear 2029, CAM excluded: only the tax is recoverable.
//     base = 40,000 / 1.05 = 38,095.24. Recovery = 0.30 x max(0, 55,000 x 1.05^(y-1) - base).
//  C: 3,000 SF gross. Rent is B 4,000 + D 3,000 + C 3,000 = 10,000/month = 120,000/yr.
//  NOI = 120,000 + recoveries - E.
{
  const r = load("mg-base-year-tax-reassessment");
  const baseB = 100000 / 1.05 ** 2;
  const baseD = 40000 / 1.05;
  for (let y = 1; y <= 5; y++) {
    const g = 1.05 ** (y - 1);
    const E = 115000 * g;
    const rec = 0.4 * Math.max(0, E - baseB) + 0.3 * Math.max(0, 55000 * g - baseD);
    const row = r.cashFlows.annual[y - 1];
    check(`mg reassessed year ${y} recoveries`, row.expenseRecoveries, rec);
    check(`mg reassessed year ${y} NOI`, row.noi, 120000 + rec - E);
  }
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

// ---- 2c. Leases excluded from general vacancy (lease.excludeFromGeneralVacancy) -------------
// Building 10,000 SF, two NNN tenants at $10/SF/yr, flat. CAM $50,000 flat, fully recoverable. General vacancy 5%,
// credit loss 2%, no explicit downtime. Both leases carry a 10% admin fee (recoveries = share x 50,000 x 1.10).
//  A: 4,000 SF = 40%, flagged excludeFromGeneralVacancy, expires end of year 2, then renews at the same market rent.
//  B: 6,000 SF = 60%, not flagged.
// Years 1-2: rent 40,000 + 60,000 = 100,000; recoveries A 22,000 + B 33,000 = 55,000; revenue 155,000.
//   general vacancy base = B's rent 60,000 + B's recoveries 33,000 = 93,000 -> 5% = 4,650 (A's 40,000 + 22,000 left out)
//   credit loss = 2% x (155,000 - 4,650) = 3,007.00; NOI = 155,000 - 4,650 - 3,007 - 50,000 = 97,343.
// Years 3-5: A's space is re-let (a new tenancy, no admin fee, so recoveries A 20,000 + B 33,000 = 53,000), no longer excluded.
//   revenue 153,000; general vacancy 5% x 153,000 = 7,650; credit loss = 2% x (153,000 - 7,650) = 2,907;
//   NOI = 153,000 - 7,650 - 2,907 - 50,000 = 92,443.
// Without the flag, year 1 general vacancy would be 5% x 155,000 = 7,750 (checked below).
{
  const src = JSON.parse(readFileSync(join(here, "general-vacancy-excluded.ore"), "utf8"));
  const r = computeAll(src);
  for (let y = 1; y <= 5; y++) {
    const early = y <= 2;
    const rev = early ? 155000 : 153000;
    const gv = early ? 0.05 * 93000 : 0.05 * rev;
    const cl = 0.02 * (rev - gv);
    const row = r.cashFlows.annual[y - 1];
    check(`gv-excluded year ${y} general vacancy`, -row.generalVacancy, gv);
    check(`gv-excluded year ${y} NOI`, row.noi, rev - gv - cl - 50000);
  }
  const plain = structuredClone(src);
  delete plain.rentRoll.leases[0].excludeFromGeneralVacancy;
  const p = computeAll(plain).cashFlows.annual[0];
  check("gv-excluded year 1 general vacancy without the flag", -p.generalVacancy, 0.05 * 155000);
  check("gv-excluded year 1 NOI without the flag", p.noi, 155000 - 7750 - 0.02 * (155000 - 7750) - 50000);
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

<<<<<<< HEAD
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

// ---- 4. Growth step month (growth.stepMonth, expenses.items[].growthStepMonth) ------------------
// Building 10,000 SF, analysis start April 2030 (month 0 = April). One gross tenant at $10,000 a
// month through December 2031 (months 0..20); from January 2032 (month 21) the suite is re-leased
// at market, $1.00/SF/month = $10,000 a month, grown by marketRent 4% stepping each January
// (growth.stepMonth 1). Expenses are all non-recoverable (gross lease) so NOI = rent - expenses:
//   CAM       60,000 a year, expense curve, steps each January (the global step month)
//   Taxes     40,000 a year, expense curve, growthStepMonth 7 (each July)
//   Insurance 12,000 a year, growthOverridePercent 10, growthStepMonth 10 (each October)
// The expense curve is stepped: 5% from analysis year 1, 3% from year 2. The k-th step of a line
// applies the curve's rate for analysis year k, so its first step is +5% and every later one +3%.
// Counted by walking the months and stepping on each crossing into a line's calendar month,
// not by formula: month m falls in calendar month ((m + 3) mod 12) + 1.
{
  const r = load("growth-step-month");
  const calMonth = (m) => ((m + 3) % 12) + 1;
  const stepCount = (T, m) => { let k = 0; for (let i = 1; i <= m; i++) if (calMonth(i) === T) k++; return k; };
  const curveFactor = (T, m) => { let f = 1; for (let k = 1; k <= stepCount(T, m); k++) f *= 1 + (k === 1 ? 0.05 : 0.03); return f; };
  const rentAt = (m) => (m < 21 ? 10000 : 10000 * 1.04 ** stepCount(1, m));
  const opexAt = (m) => 60000 / 12 * curveFactor(1, m) + 40000 / 12 * curveFactor(7, m) + 12000 / 12 * 1.1 ** stepCount(10, m);
  for (let y = 1; y <= 5; y++) {
    let rent = 0, opex = 0;
    for (let m = (y - 1) * 12; m < y * 12; m++) { rent += rentAt(m); opex += opexAt(m); }
    const row = r.cashFlows.annual[y - 1];
    check(`step month year ${y} rent`, row.scheduledBaseRent, rent);
    check(`step month year ${y} expenses`, -row.operatingExpenses, opex);
    check(`step month year ${y} NOI`, row.noi, rent - opex);
  }
  // Spot values, worked by hand. Months 0..8 (Apr..Dec 2030): no step yet.
  // First January step is month 9 (Jan 2031): CAM x 1.05. Second is month 21: x 1.05 x 1.03.
  check("step month CAM factor, month 8", curveFactor(1, 8), 1);
  check("step month CAM factor x1e6, month 9", curveFactor(1, 9) * 1e6, 1.05e6);
  check("step month CAM factor x1e6, month 21", curveFactor(1, 21) * 1e6, 1.05 * 1.03 * 1e6);
  // Taxes first step in July 2030 = month 3: x 1.05. Year 1 (months 0..11) taxes =
  // 40,000/12 x (3 x 1 + 9 x 1.05) = 3,333.33 x 12.45 = 41,500.
  check("step month year 1 taxes (hand)", 40000 / 12 * (3 + 9 * 1.05), 41500);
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


=======
// ---- 5. Lease status: rent by status, no figure moves --------------------------------------
// Same four-lease shape as the rights fixture: A 4,000 SF at $1/SF/mo = 48,000/yr (no status, so executed),
// B 3,000 SF = 36,000 out_for_signature, C 2,000 SF = 24,000 in_negotiation, D 1,000 SF at $2 = 24,000
// in_negotiation. Total 10,000 SF and 132,000/yr. By status: executed 4,000 SF / 48,000; out_for_signature
// 3,000 / 36,000; in_negotiation 3,000 / 48,000; speculative none. Non-executed rent = 84,000 = 63.64%.
{
  const withS = load("lease-status");
  const r = withS.leaseStatus;
  const row = (s) => r.byStatus.find((x) => x.status === s);
  check("status: executed SF", row("executed").leasedSF, 4000);
  check("status: executed rent", row("executed").annualRent, 48000);
  check("status: out_for_signature rent", row("out_for_signature").annualRent, 36000);
  check("status: in_negotiation leases", row("in_negotiation").leaseCount, 2);
  check("status: in_negotiation SF", row("in_negotiation").leasedSF, 3000);
  check("status: in_negotiation rent", row("in_negotiation").annualRent, 48000);
  check("status: speculative SF", row("speculative").leasedSF, 0);
  check("status: non-executed leases", r.nonExecutedLeaseCount, 3);
  check("status: non-executed share of rent (x100)", r.nonExecutedPercentOfInPlaceRent * 100, (84000 / 132000) * 10000);
  check("status: in_negotiation share of SF (x100)", row("in_negotiation").percentOfLeasedSF * 100, 3000 / 10000 * 10000);
  // status is reporting only: stating none gives the same valuation figures
  const bare = JSON.parse(readFileSync(join(here, "lease-status.ore"), "utf8"));
  for (const l of bare.rentRoll.leases) delete l.status;
  const b = computeAll(bare);
  const same = JSON.stringify([withS.noi, withS.directCap, withS.dcf, withS.cashFlows, withS.concluded, withS.rent, withS.occupancy]) === JSON.stringify([b.noi, b.directCap, b.dcf, b.cashFlows, b.concluded, b.rent, b.occupancy]);
  if (!same) { failures++; console.error("FAIL  status: removing lease.status moved a figure"); } else console.log("PASS  status: no figure depends on lease.status");
}

>>>>>>> kpc/lease-status-128
if (failures) { console.error(`${failures} hand-calculation check(s) failed`); process.exit(1); }
console.log("all hand-calculation checks passed");
