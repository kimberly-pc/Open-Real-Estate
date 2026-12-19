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

// Other income used by the "oi" cases: laundry is subject to general vacancy, parking is exempt.
const OI_S = 1500 * 12;
const OI_X = 7200;

function build({ basis, recoverable = false, credit = 0, net = false, oi = false } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.marketAssumptions.creditLossPercent = credit;
  const fee = d.expenses.items[0];
  fee.recoverable = recoverable;
  if (basis) fee.percentOf = basis;
  if (net) {
    for (const l of d.rentRoll.leases) l.reimbursement = { structure: "nnn" };
    d.expenses.items.push({ expenseId: "E-TAX", name: "Taxes", category: "real_estate_taxes", amount: TAX, amountUnit: "total_per_year", recoverable: true });
  }
  if (oi) {
    d.rentRoll.otherIncome = { items: [
      { category: "laundry", amount: 1500, amountUnit: "total_per_month" },
      { category: "parking", amount: OI_X, amountUnit: "total_per_year", subjectToGeneralVacancy: false },
    ] };
  }
  return d;
}

// Independent expectation: iterate fee <-> recoveries to a fixed point.
// With other income: tenants reimburse a recoverable fee only on lease revenue, so the fee fed back
// into recoveries is the fee on lease revenue alone (S = X = 0); the fee actually charged is on the
// full revenue (subject income S joins the general-vacancy base, exempt income X does not; both join
// the scheduled_total base).
function expected({ basis = "egr", recoverable = false, credit = 0, net = false, oi = false }) {
  const c = credit / 100;
  const fixedRec = net ? TAX : 0;
  const S = oi ? OI_S : 0;
  const X = oi ? OI_X : 0;
  const feeOn = (rec, s, x) => {
    const gross = RENT + rec + s + x;
    const gv = G * (RENT + rec + s);
    const cl = c * (gross - gv);
    const egr = gross - gv - cl;
    const base = basis === "scheduled_rent" ? RENT : basis === "scheduled_total" ? gross : egr;
    return { fee: 0.04 * base, egr };
  };
  let feeLease = 0;
  let rec = fixedRec;
  for (let i = 0; i < 200; i++) {
    rec = fixedRec + (recoverable ? feeLease : 0);
    feeLease = feeOn(rec, 0, 0).fee;
  }
  const full = feeOn(rec, S, X);
  return { recoveries: rec, egr: full.egr, fee: full.fee };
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
  // other income (issue 23): the fee is charged on it, but a recoverable fee is recovered on lease revenue only
  { name: "other income, gross lease, egr fee", args: { oi: true, credit: 1 } },
  { name: "other income, scheduled_rent fee ignores it", args: { oi: true, credit: 1, basis: "scheduled_rent" }, want: { fee: 9600 } },
  { name: "other income, scheduled_total fee includes both kinds", args: { oi: true, credit: 1, basis: "scheduled_total" }, want: { fee: 0.04 * (RENT + OI_S + OI_X) } },
  { name: "net lease, recoverable egr fee with other income", args: { net: true, credit: 1, recoverable: true, oi: true } },
  { name: "net lease, recoverable scheduled_total fee with other income", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_total", oi: true } },
  { name: "net lease, recoverable scheduled_rent fee with other income", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_rent", oi: true } },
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
    // other income: N = (G + S)(1-g)(1-c) + X(1-c); the 4% egr fee is charged on N
    { name: "stabilized with other income: S subject to vacancy, X exempt", credit: 1, oi: true, noi: ((240000 + OI_S) * 0.95 * 0.99 + OI_X * 0.99) * 0.96 },
    { name: "stabilized with other income, scheduled_total fee", credit: 1, oi: true, basis: "scheduled_total", noi: ((240000 + OI_S) * 0.95 * 0.99 + OI_X * 0.99) - 0.04 * (240000 + OI_S + OI_X) },
    { name: "stabilized with other income, scheduled_rent fee", credit: 1, oi: true, basis: "scheduled_rent", noi: ((240000 + OI_S) * 0.95 * 0.99 + OI_X * 0.99) - 0.04 * 240000 },
  ];
  for (const t of stabCases) {
    const d = build({ credit: t.credit, oi: t.oi, basis: t.basis });
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    const r = computeAll(d).directCap;
    // basisNOI is whole dollars; the engine's stabilized NOI is EGR less the 4% fee on EGR.
    if (Math.abs(r.basisNOI - t.noi) > 1) {
      failures++;
      console.error(`FAIL  ${t.name}\n      basisNOI: engine ${r.basisNOI}, expected ${t.noi}`);
    } else console.log(`PASS  ${t.name} (basis NOI ${r.basisNOI})`);
  }
}
// A fee is never negative. In a fully abated month the general-vacancy allowance (5% of
// potential, $1,000) exceeds the month's revenue, so EGR after allowances goes below zero; the
// egr fee is charged on max(0, EGR), and a recoverable egr fee recovers nothing on that month.
// Month 0 of each case is abated; the expectation iterates fee <-> recoveries with the floor.
{
  const POT_M = RENT / 12;
  const TAX_M = TAX / 12;
  // With other income (S subject to general vacancy, X exempt) the fee is charged on the full EGR,
  // floored at zero, but tenants reimburse only the fee on lease revenue (S = X = 0).
  function expectedMonth({ net, recoverable, abatesReimbursements, oi }) {
    const fixedRec = net && !abatesReimbursements ? TAX_M : 0;
    const S = oi ? OI_S / 12 : 0, X = oi ? OI_X / 12 : 0;
    let leaseFee = 0, out;
    for (let i = 0; i < 200; i++) {
      const rec = fixedRec + (recoverable ? leaseFee : 0);
      const gvLease = Math.max(0, G * (POT_M + rec)); // no explicit vacancy: abated rent is not downtime
      leaseFee = 0.04 * Math.max(0, rec - gvLease); // scheduled rent is 0 in the abated month
      const gv = Math.max(0, G * (POT_M + rec + S));
      const egr = rec + S + X - gv;
      out = { recoveries: rec, egr, fee: 0.04 * Math.max(0, egr) };
    }
    return out;
  }
  const freeCases = [
    { name: "free month, gross lease: fee is 0, not -40", args: {}, want: { fee: 0, egr: -1000 } },
    { name: "free month, net lease, recoverable egr fee, reimbursements abated", args: { net: true, recoverable: true, abatesReimbursements: true }, want: { fee: 0, egr: -1000 } },
    { name: "free month, net lease, recoverable egr fee, reimbursements still paid", args: { net: true, recoverable: true } },
    { name: "free month with other income: fee is charged on the other income left after allowances", args: { oi: true } },
    { name: "free month, net lease, recoverable egr fee, other income: tenants do not reimburse the fee on it", args: { net: true, recoverable: true, abatesReimbursements: true, oi: true } },
  ];
  for (const t of freeCases) {
    const exp = expectedMonth({ net: false, recoverable: false, abatesReimbursements: false, oi: false, ...t.args });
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
process.exit(failures ? 1 : 0);
