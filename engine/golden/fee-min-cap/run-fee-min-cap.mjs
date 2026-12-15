#!/usr/bin/env node
// Fee minimum and recovery cap conformance (issue 87): a percent fee with minimumAnnual and/or
// recoveryCap, against numbers worked out independently here by iterating fee <-> recoveries
// to a fixed point (the engine uses a closed form).
//   node engine/golden/fee-min-cap/run-fee-min-cap.mjs
//
// Base file: ../fee-basis/fee-basis.ore (synthetic: 10 units at $2,000/month = $240,000
// scheduled rent, 5% general vacancy, one 4% percent_of_egr fee, no growth). Whole dollars.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel, computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "..", "fee-basis", "fee-basis.ore"), "utf8"));

const RENT = 240000;
const TAX = 24000;
const G = 0.05;
const P = 0.04;

function build({ basis, recoverable = false, credit = 0, net = false, min, cap } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.marketAssumptions.creditLossPercent = credit;
  const fee = d.expenses.items[0];
  fee.recoverable = recoverable;
  if (basis) fee.percentOf = basis;
  if (min != null) fee.minimumAnnual = min;
  if (cap) fee.recoveryCap = cap;
  if (net) {
    for (const l of d.rentRoll.leases) l.reimbursement = { structure: "nnn" };
    d.expenses.items.push({ expenseId: "E-TAX", name: "Taxes", category: "real_estate_taxes", amount: TAX, amountUnit: "total_per_year", recoverable: true });
  }
  return d;
}

// Independent expectation for a year: iterate fee <-> recoveries to a fixed point.
function expected({ basis = "egr", recoverable = false, credit = 0, net = false, min = 0, cap = null }, rent = RENT, stab = false) {
  const c = credit / 100;
  const fixedRec = net ? TAX : 0;
  let fee = 0, out;
  for (let i = 0; i < 500; i++) {
    const rec0 = fixedRec + (recoverable ? Math.max(0, cap ? Math.min(fee, capBase(cap, out)) : fee) : 0);
    const rec = i === 0 ? fixedRec : rec0;
    const gross = rent + rec;
    const gv = G * gross;
    const egr = (gross - gv) * (1 - c);
    out = { recoveries: rec, egr, total: gross, fee: 0 };
    const b = basis === "scheduled_rent" ? rent : basis === "scheduled_total" ? gross : Math.max(0, egr);
    fee = Math.max(P * b, min);
    out.fee = fee;
  }
  return out;
}
function capBase(cap, st) {
  if (!st) return 0;
  return (cap.percent / 100) * (cap.of === "scheduled_total" ? st.total : st.egr);
}

const cases = [
  { name: "minimum above the percent fee (gross lease)", args: { min: 20000 }, want: { fee: 20000 } },
  { name: "minimum below the percent fee changes nothing", args: { min: 5000 }, want: { fee: 9120 } },
  { name: "minimum, scheduled_rent basis", args: { min: 20000, basis: "scheduled_rent" }, want: { fee: 20000 } },
  { name: "net lease, non-recoverable fee, minimum", args: { net: true, credit: 1, min: 20000 }, want: { fee: 20000 } },
  { name: "net lease, recoverable fee, minimum above the fee", args: { net: true, credit: 1, recoverable: true, min: 30000 } },
  { name: "net lease, recoverable fee, minimum below the fee", args: { net: true, credit: 1, recoverable: true, min: 5000 } },
  { name: "net lease, recoverable fee, cap binds (1% of egr)", args: { net: true, credit: 1, recoverable: true, cap: { percent: 1, of: "egr" } } },
  { name: "net lease, recoverable fee, cap does not bind (10% of egr)", args: { net: true, credit: 1, recoverable: true, cap: { percent: 10, of: "egr" } } },
  { name: "net lease, recoverable fee, cap of scheduled_total binds", args: { net: true, credit: 1, recoverable: true, cap: { percent: 2, of: "scheduled_total" } } },
  { name: "cap on a fee charged on scheduled_total", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_total", cap: { percent: 3, of: "egr" } } },
  { name: "minimum and cap together: cap below the minimum", args: { net: true, credit: 1, recoverable: true, min: 30000, cap: { percent: 5, of: "egr" } } },
  { name: "minimum and cap together: cap above the minimum", args: { net: true, credit: 1, recoverable: true, min: 12000, cap: { percent: 9, of: "egr" } } },
  { name: "minimum and cap, scheduled_rent fee", args: { net: true, recoverable: true, basis: "scheduled_rent", min: 15000, cap: { percent: 5, of: "scheduled_total" } } },
  { name: "cap on a non-recoverable fee changes nothing", args: { net: true, credit: 1, cap: { percent: 1, of: "egr" } } },
];

let failures = 0;
for (const t of cases) {
  const exp = expected(t.args);
  if (t.want?.fee != null && Math.abs(exp.fee - t.want.fee) > 0.005) {
    failures++;
    console.error(`FAIL  ${t.name} - test's own expectation ${exp.fee} != stated ${t.want.fee}`);
    continue;
  }
  const got = computeAll(build(t.args)).noiBridgeYear1;
  const checks = [
    ["managementFee", -got.managementFee, Math.round(exp.fee)],
    ["effectiveGrossRevenue", got.effectiveGrossRevenue, Math.round(exp.egr)],
    ["expenseRecoveries", got.expenseRecoveries, Math.round(exp.recoveries)],
  ];
  const bad = checks.filter(([, a, w]) => Math.abs(a - w) > 1);
  if (bad.length === 0) console.log(`PASS  ${t.name} (fee ${-got.managementFee}, recoveries ${got.expenseRecoveries})`);
  else {
    failures++;
    console.error(`FAIL  ${t.name}`);
    for (const [k, a, w] of bad) console.error(`      ${k}: engine ${a}, expected ${w}`);
  }
}

// A fully abated month: the percent fee is zero there (egr is negative) but the minimum is
// still paid, and a recoverable minimum is recovered from reimbursing tenants.
{
  const TAX_M = TAX / 12;
  const POT_M = RENT / 12;
  const abated = [
    { name: "free month, gross lease: the minimum is still paid", args: { min: 12000 }, net: false },
    { name: "free month, net lease, recoverable fee with minimum, reimbursements still paid", args: { net: true, recoverable: true, min: 12000 }, net: true },
  ];
  for (const t of abated) {
    const mm = 12000 / 12;
    let fee = 0, rec = 0, egr = 0;
    for (let i = 0; i < 500; i++) {
      rec = (t.net ? TAX_M : 0) + (t.args.recoverable ? fee : 0);
      egr = rec - Math.max(0, G * (POT_M + rec)); // scheduled rent 0 in the abated month
      fee = Math.max(P * Math.max(0, egr), mm);
    }
    const d = build(t.args);
    for (const l of d.rentRoll.leases) l.freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31", abatesReimbursements: false }];
    const m = buildModel(d, 2, []);
    const bad = [["mgmtFee", m.mgmtFee[0], fee], ["recoveries", m.recoveries[0], rec]].filter(([, a, w]) => Math.abs(a - w) > 0.01);
    if (bad.length === 0) console.log(`PASS  ${t.name} (fee ${Math.round(m.mgmtFee[0] * 100) / 100})`);
    else {
      failures++;
      console.error(`FAIL  ${t.name}`);
      for (const [k, a, w] of bad) console.error(`      ${k}: engine ${a}, expected ${w}`);
    }
  }
}

// Stabilized-at-market NOI uses the same pieces. The profile is net so recoveries exist.
{
  const stab = [
    { name: "stabilized: gross profile, minimum above the percent fee", net: false, args: { min: 20000 } },
    { name: "stabilized: net profile, recoverable fee with minimum", net: true, args: { net: true, recoverable: true, min: 30000 } },
    { name: "stabilized: net profile, recoverable fee with binding cap", net: true, args: { net: true, recoverable: true, cap: { percent: 1, of: "egr" } } },
    { name: "stabilized: net profile, minimum and cap on scheduled_total", net: true, args: { net: true, recoverable: true, min: 30000, cap: { percent: 5, of: "scheduled_total" } } },
  ];
  for (const t of stab) {
    const d = build(t.args);
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    if (t.net) d.marketAssumptions.leasingProfiles.unit.reimbursementStructure = "nnn";
    const r = computeAll(d).directCap;
    const e = expected(t.args);
    const noi = e.egr - (t.net ? TAX : 0) - e.fee;
    if (Math.abs(r.basisNOI - noi) > 1) {
      failures++;
      console.error(`FAIL  ${t.name}\n      basisNOI: engine ${r.basisNOI}, expected ${Math.round(noi)}`);
    } else console.log(`PASS  ${t.name} (basis NOI ${r.basisNOI})`);
  }
}
process.exit(failures ? 1 : 0);
