#!/usr/bin/env node
// Fee-basis conformance (issue 71): a percent fee is charged on the base it names.
//   node engine/golden/fee-basis/run-fee-basis.mjs
//
// Base file: fee-basis.ore (synthetic: 10 units at $2,000/month = $240,000 scheduled
// rent, 5% general vacancy, a 4% percent_of_egr fee, gross leases, no growth).
// Each case edits the base, then compares the engine's year-1 NOI bridge with
// numbers worked out independently here (closed arithmetic, or a fixed-point loop
// where the fee is recoverable and so feeds back into recoveries). Whole dollars.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel, computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "fee-basis.ore"), "utf8"));

const RENT = 240000;
const TAX = 24000; // recoverable fixed expense used by the net-lease cases
const G = 0.05;

function build({ basis, recoverable = false, credit = 0, net = false } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.marketAssumptions.creditLossPercent = credit;
  const fee = d.expenses.items[0];
  fee.recoverable = recoverable;
  if (basis) fee.percentOf = basis;
  if (net) {
    for (const l of d.rentRoll.leases) l.reimbursement = { structure: "nnn" };
    d.expenses.items.push({ expenseId: "E-TAX", name: "Taxes", category: "real_estate_taxes", amount: TAX, amountUnit: "total_per_year", recoverable: true });
  }
  return d;
}

// Independent expectation: iterate fee <-> recoveries to a fixed point.
function expected({ basis = "egr", recoverable = false, credit = 0, net = false }) {
  const c = credit / 100;
  const fixedRec = net ? TAX : 0;
  let fee = 0;
  let out;
  for (let i = 0; i < 200; i++) {
    const rec = fixedRec + (recoverable ? fee : 0);
    const gross = RENT + rec;
    const gv = G * (RENT + rec);
    const cl = c * (gross - gv);
    const egr = gross - gv - cl;
    const base = basis === "scheduled_rent" ? RENT : basis === "scheduled_total" ? gross : egr;
    fee = 0.04 * base;
    out = { recoveries: rec, egr, fee };
  }
  return out;
}

const cases = [
  { name: "egr (default), 5% vacancy: the repro", args: {}, want: { fee: 9120 } },
  { name: "egr, 1% credit loss", args: { credit: 1 }, want: { fee: 9028.8 } },
  { name: "percentOf egr stated", args: { basis: "egr" } },
  { name: "scheduled_rent ignores vacancy and credit loss", args: { basis: "scheduled_rent", credit: 1 }, want: { fee: 9600 } },
  { name: "scheduled_total on a gross lease equals scheduled rent", args: { basis: "scheduled_total" }, want: { fee: 9600 } },
  { name: "net lease, egr", args: { net: true, credit: 1 } },
  { name: "net lease, scheduled_rent", args: { net: true, credit: 1, basis: "scheduled_rent" }, want: { fee: 9600 } },
  { name: "net lease, scheduled_total includes recoveries", args: { net: true, credit: 1, basis: "scheduled_total" }, want: { fee: 10560 } },
  { name: "net lease, recoverable fee on egr (gross-up solved after vacancy)", args: { net: true, credit: 1, recoverable: true } },
  { name: "net lease, recoverable fee on scheduled_rent", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_rent" } },
  { name: "net lease, recoverable fee on scheduled_total", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_total" } },
];

let failures = 0;
for (const t of cases) {
  const exp = expected(t.args);
  if (t.want?.fee != null && Math.abs(exp.fee - t.want.fee) > 0.005) {
    failures++;
    console.error(`FAIL  ${t.name} — test's own expectation ${exp.fee} != stated ${t.want.fee}`);
    continue;
  }
  const got = computeAll(build(t.args)).noiBridgeYear1;
  const checks = [
    ["managementFee", -got.managementFee, Math.round(exp.fee)],
    ["effectiveGrossRevenue", got.effectiveGrossRevenue, Math.round(exp.egr)],
    ["expenseRecoveries", got.expenseRecoveries, Math.round(exp.recoveries)],
  ];
  const bad = checks.filter(([, a, w]) => Math.abs(a - w) > 1);
  if (bad.length === 0) console.log(`PASS  ${t.name} (fee ${-got.managementFee})`);
  else {
    failures++;
    console.error(`FAIL  ${t.name}`);
    for (const [k, a, w] of bad) console.error(`      ${k}: engine ${a}, expected ${w}`);
  }
}
// Stabilized-at-market view: credit loss is taken after general vacancy, the same base as the
// monthly path (N = G*(1-g)*(1-c)), not additively on gross (N = G*(1-g-c)). On the base file
// (G = 240,000, g = 5%, c = 1%) the two differ by c*g*G = 120 of EGR, 115.20 of NOI after the 4% fee.
{
  const stabCases = [
    { name: "stabilized: 5% vacancy, 1% credit loss, egr fee (the 120 case)", credit: 1, egr: 225720, noi: 216691.2 },
    { name: "stabilized: 5% vacancy, no credit loss", credit: 0, egr: 228000, noi: 218880 },
  ];
  for (const t of stabCases) {
    const d = build({ credit: t.credit });
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    const r = computeAll(d).directCap;
    // basisNOI is whole dollars; the engine's stabilized NOI is EGR less the 4% fee on EGR.
    if (Math.abs(r.basisNOI - t.noi) > 1) {
      failures++;
      console.error(`FAIL  ${t.name}\n      basisNOI: engine ${r.basisNOI}, expected ${t.noi}`);
    } else console.log(`PASS  ${t.name} (basis NOI ${r.basisNOI})`);
  }
}
// Abated (free) rent is income already not collected, so general vacancy is de-duplicated
// against it just as against downtime (issue 84): allowance = max(0, g*(POT + Rc) - (POT - sched)).
// In a fully abated month the allowance is therefore 0 (it used to be 5% of potential, $1,000,
// which pushed EGR to -1,000) and EGR is only the recoveries. A fee is never negative either way
// (the egr fee is charged on max(0, EGR)). Month 0 of each case is abated; the expectation
// iterates fee <-> recoveries.
{
  const POT_M = RENT / 12;
  const TAX_M = TAX / 12;
  function expectedMonth({ net, recoverable, abatesReimbursements }) {
    const fixedRec = net && !abatesReimbursements ? TAX_M : 0;
    let fee = 0, out;
    for (let i = 0; i < 200; i++) {
      const rec = fixedRec + (recoverable ? fee : 0);
      const gv = Math.max(0, G * (POT_M + rec) - POT_M); // abated rent counts as explicit vacancy
      const egr = rec - gv; // scheduled rent is 0 in the abated month
      fee = 0.04 * Math.max(0, egr);
      out = { recoveries: rec, egr, fee };
    }
    return out;
  }
  const freeCases = [
    { name: "free month, gross lease: EGR 0 (was -1000), fee 0", args: {}, want: { fee: 0, egr: 0 } },
    { name: "free month, net lease, recoverable egr fee, reimbursements abated", args: { net: true, recoverable: true, abatesReimbursements: true }, want: { fee: 0, egr: 0 } },
    { name: "free month, net lease, recoverable egr fee, reimbursements still paid", args: { net: true, recoverable: true } },
  ];
  for (const t of freeCases) {
    const exp = expectedMonth({ net: false, recoverable: false, abatesReimbursements: false, ...t.args });
    if (t.want && (Math.abs(exp.fee - t.want.fee) > 0.005 || Math.abs(exp.egr - t.want.egr) > 0.005)) {
      failures++;
      console.error(`FAIL  ${t.name} — test's own expectation (fee ${exp.fee}, egr ${exp.egr}) != stated`);
      continue;
    }
    const d = build(t.args);
    for (const l of d.rentRoll.leases) l.freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31", abatesReimbursements: !!t.args.abatesReimbursements }];
    const m = buildModel(d, 2, []);
    const checks = [
      ["mgmtFee", m.mgmtFee[0], exp.fee],
      ["egr", m.egr[0], exp.egr],
      ["recoveries", m.recoveries[0], exp.recoveries],
    ];
    const bad = checks.filter(([, a, w]) => Math.abs(a - w) > 0.01);
    if (bad.length === 0) console.log(`PASS  ${t.name} (fee ${Math.round(m.mgmtFee[0] * 100) / 100})`);
    else {
      failures++;
      console.error(`FAIL  ${t.name}`);
      for (const [k, a, w] of bad) console.error(`      ${k}: engine ${a}, expected ${w}`);
    }
  }
}
// Issue 84 repro, whole-month hand calculation. Every lease has one month of 100% free rent at
// the start: that month collects nothing, so EGR 0, fee 0, NOI 0 (was EGR -1,000, NOI -1,000).
// Half the units free: POT 20,000, scheduled 10,000, explicit vacancy 10,000 >= 5% of 20,000,
// so no general vacancy; EGR 10,000, fee 4% = 400, NOI 9,600. A later month is unchanged:
// EGR 20,000*0.95 = 19,000, fee 760, NOI 18,240.
{
  const monthCases = [
    { name: "issue 84 repro: all units free for month 0", freeUnits: 10, m0: { egr: 0, gv: 0, mgmt: 0, noi: 0 } },
    { name: "half the units free for month 0", freeUnits: 5, m0: { egr: 10000, gv: 0, mgmt: 400, noi: 9600 } },
    { name: "one unit free: its 2,000 of abated rent already exceeds the 1,000 allowance", freeUnits: 1, m0: { egr: 18000 + 0, gv: 0, mgmt: 720, noi: 17280 } },
    { name: "no free rent: month 0 unchanged", freeUnits: 0, m0: { egr: 19000, gv: 1000, mgmt: 760, noi: 18240 } },
  ];
  for (const t of monthCases) {
    const d = build();
    d.rentRoll.leases.slice(0, t.freeUnits).forEach((l) => { l.freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31" }]; });
    const m = buildModel(d, 2, []);
    const got = { egr: m.egr[0], gv: m.generalVacancyLoss[0], mgmt: m.mgmtFee[0], noi: m.noi[0] };
    const bad = Object.keys(t.m0).filter((k) => Math.abs(got[k] - t.m0[k]) > 0.01);
    const later = Math.abs(m.egr[1] - 19000) < 0.01 && Math.abs(m.noi[1] - 18240) < 0.01;
    if (bad.length === 0 && later && m.egr[0] >= 0) console.log(`PASS  ${t.name} (month 0 EGR ${got.egr}, NOI ${got.noi})`);
    else {
      failures++;
      console.error(`FAIL  ${t.name}: ${JSON.stringify(got)} want ${JSON.stringify(t.m0)}; month 1 egr ${m.egr[1]}`);
    }
  }
}
// Issue 85: effective_rent is base rent after vacancy and credit loss, excluding recoveries.
//   E = (1-c) * (sched - max(0, g*POT - (POT - sched))), so it never depends on recoveries.
// Figures from the issue, a year of them: rent 1,000,000, recoveries 300,000, g = 5%, c = 1%,
// 3% fee. E = 0.99 * (1,000,000 - 50,000) = 940,500 and the fee is 28,215. Made recoverable, the
// same 28,215 is added to recoveries (328,215), and EGR is 0.95*0.99*1,328,215 = 1,249,186.
{
  for (const recoverable of [false, true]) {
    const d = build({ basis: "effective_rent", recoverable, credit: 1, net: true });
    d.expenses.items[0].amount = 3;
    d.expenses.items[1].amount = 300000;
    for (const l of d.rentRoll.leases) l.baseRent.schedule[0].amount = 1000000 / 12 / 10;
    const got = computeAll(d).noiBridgeYear1;
    const rec = 300000 + (recoverable ? 28215 : 0);
    const egr = 0.95 * 0.99 * (1000000 + rec);
    const checks = [
      ["managementFee", -got.managementFee, 28215],
      ["expenseRecoveries", got.expenseRecoveries, rec],
      ["effectiveGrossRevenue", got.effectiveGrossRevenue, Math.round(egr)],
    ];
    const bad = checks.filter(([, a, w]) => Math.abs(a - w) > 1);
    const name = `issue 85 table: effective_rent${recoverable ? ", recoverable" : ""}`;
    if (bad.length === 0) console.log(`PASS  ${name} (fee ${-got.managementFee})`);
    else {
      failures++;
      console.error(`FAIL  ${name}: ${bad.map(([k, a, w]) => `${k} engine ${a}, expected ${w}`).join("; ")}`);
    }
  }
}
// Single months by hand, net leases, 1% credit loss, recoverable 4% fee. POT 20,000, tax 2,000.
// Vacant units are leased for month 0 with 100% free rent (rent lost, leases unchanged).
//   1 unit dark:  sched 18,000, lost 2,000 >= 5% of 20,000 = 1,000, so E = 0.99*18,000 = 17,820.
//   3% abated on one unit: sched 19,940, lost 60; rent share left 940, E = 0.99*19,000 = 18,810.
//   (Splitting the whole allowance pro rata would give a smaller E here.)
//   all units free: sched 0, E = 0, fee 0, recoveries are the tax alone.
// The fee is 4% of E and is added to recoveries in full, so recoveries = 2,000 + fee.
// Stabilized (fully let): E = 0.95*0.99*240,000 = 225,720, the same as under pro rata.
{
  const monthCases = [
    { name: "effective_rent, one unit dark for the month", free: [[0, 100]], e: 17820 },
    { name: "effective_rent, small abatement uses part of the rent share", free: [[0, 3]], e: 18810 },
    { name: "effective_rent, fully free month", free: Array.from({ length: 10 }, (_, i) => [i, 100]), e: 0 },
    { name: "effective_rent, no lost rent", free: [], e: 18810 },
  ];
  for (const t of monthCases) {
    for (const recoverable of [false, true]) {
      const d = build({ basis: "effective_rent", recoverable, credit: 1, net: true });
      for (const [i, pct] of t.free) d.rentRoll.leases[i].freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31", percentAbated: pct }];
      const m = buildModel(d, 2, []);
      const fee = 0.04 * t.e;
      const checks = [["mgmtFee", m.mgmtFee[0], fee], ["recoveries", m.recoveries[0], 2000 + (recoverable ? fee : 0)]];
      const bad = checks.filter(([, a, w]) => Math.abs(a - w) > 0.01);
      const name = `${t.name}${recoverable ? ", recoverable" : ""}`;
      if (bad.length === 0) console.log(`PASS  ${name} (fee ${Math.round(m.mgmtFee[0] * 100) / 100})`);
      else {
        failures++;
        console.error(`FAIL  ${name}: ${bad.map(([k, a, w]) => `${k} engine ${a}, expected ${w}`).join("; ")}`);
      }
    }
  }
  for (const recoverable of [false, true]) {
    const d = build({ basis: "effective_rent", recoverable, credit: 1, net: true });
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    for (const p of Object.values(d.marketAssumptions.leasingProfiles)) p.reimbursementStructure = "nnn";
    const got = computeAll(d).directCap.basisNOI;
    // one market-rent suite for the whole building, 8,000 SF at the profile rent
    const rent = computeAll({ ...d, expenses: { items: [] }, marketAssumptions: { ...d.marketAssumptions, generalVacancyPercent: 0, creditLossPercent: 0 } }).directCap.basisNOI;
    const e = 0.95 * 0.99 * rent;
    const fee = 0.04 * e;
    const g = rent + TAX + (recoverable ? fee : 0);
    const noi = 0.95 * 0.99 * g - TAX - fee;
    const name = `effective_rent, stabilized${recoverable ? ", recoverable" : ""}`;
    if (Math.abs(got - noi) <= 1) console.log(`PASS  ${name} (basis NOI ${got})`);
    else {
      failures++;
      console.error(`FAIL  ${name}: basisNOI engine ${got}, expected ${noi}`);
    }
  }
}
process.exit(failures ? 1 : 0);
