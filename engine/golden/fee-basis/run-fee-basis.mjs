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

function build({ basis, recoverable = false, credit = 0, net = false, clBasis } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.marketAssumptions.creditLossPercent = credit;
  if (clBasis) d.marketAssumptions.creditLossBasis = clBasis;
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
function expected({ basis = "egr", recoverable = false, credit = 0, net = false, clBasis }) {
  const c = credit / 100;
  const fixedRec = net ? TAX : 0;
  let fee = 0;
  let out;
  for (let i = 0; i < 200; i++) {
    const rec = fixedRec + (recoverable ? fee : 0);
    const gross = RENT + rec;
    const gv = G * (RENT + rec);
    const cl = clBasis === "potential_gross" ? c * gross : c * (gross - gv);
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
  // creditLossBasis potential_gross (issue 86): EGR = G*(1-g-c). On the base file 240,000*(1-0.05-0.01) = 225,600,
  // fee 4% = 9,024. With a recoverable fee on a net lease the expectation iterates fee <-> recoveries.
  { name: "potential_gross, gross lease: EGR 225,600, fee 9,024", args: { credit: 1, clBasis: "potential_gross" }, want: { fee: 9024 } },
  { name: "potential_gross, explicit post_vacancy equals the default", args: { credit: 1, clBasis: "post_vacancy" }, want: { fee: 9028.8 } },
  { name: "potential_gross, net lease, recoverable egr fee", args: { net: true, credit: 1, recoverable: true, clBasis: "potential_gross" } },
  { name: "potential_gross, net lease, recoverable fee on scheduled_total", args: { net: true, credit: 1, recoverable: true, basis: "scheduled_total", clBasis: "potential_gross" } },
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
    // potential_gross: EGR = 240,000*(1-0.06) = 225,600; fee 4% = 9,024; NOI 216,576
    { name: "stabilized potential_gross: 5% vacancy + 1% credit loss added", credit: 1, clBasis: "potential_gross", egr: 225600, noi: 216576 },
  ];
  for (const t of stabCases) {
    const d = build({ credit: t.credit, clBasis: t.clBasis });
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
// creditLossBasis potential_gross, month by month (5% general vacancy, 1% credit loss, 4% egr fee).
// Credit loss is 1% of the revenue billed before allowances (scheduled rent + recoveries).
//   no free rent:   POT 20,000, EGR 20,000*(1-0.06) = 18,800, fee 752, NOI 18,048 (post_vacancy: 18,810)
//   5 units free:   POT 20,000, sched 10,000, explicit vacancy 10,000 >= 1,000, GV 0, CL 1% of 10,000 = 100,
//                   EGR 9,900, fee 396, NOI 9,504 (post_vacancy: CL 100 as well, since GV is 0)
//   all units free: nothing billed, CL 0, EGR 0, NOI 0
{
  const additiveCases = [
    { name: "potential_gross month, no free rent", freeUnits: 0, m0: { egr: 18800, gv: 1000, cl: 200, mgmt: 752, noi: 18048 } },
    { name: "potential_gross month, half the units free", freeUnits: 5, m0: { egr: 9900, gv: 0, cl: 100, mgmt: 396, noi: 9504 } },
    { name: "potential_gross month, every unit free", freeUnits: 10, m0: { egr: 0, gv: 0, cl: 0, mgmt: 0, noi: 0 } },
  ];
  for (const t of additiveCases) {
    const d = build({ credit: 1, clBasis: "potential_gross" });
    d.rentRoll.leases.slice(0, t.freeUnits).forEach((l) => { l.freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31" }]; });
    const m = buildModel(d, 2, []);
    const got = { egr: m.egr[0], gv: m.generalVacancyLoss[0], cl: m.creditLoss[0], mgmt: m.mgmtFee[0], noi: m.noi[0] };
    const bad = Object.keys(t.m0).filter((k) => Math.abs(got[k] - t.m0[k]) > 0.01);
    if (bad.length === 0) console.log(`PASS  ${t.name} (EGR ${got.egr}, NOI ${got.noi})`);
    else {
      failures++;
      console.error(`FAIL  ${t.name}: ${JSON.stringify(got)} want ${JSON.stringify(t.m0)}`);
    }
  }
}
// potential_gross with general vacancy + credit loss above 100%: EGR goes negative, the egr fee is
// charged on max(0, EGR) in the stabilized view as in the monthly model. Base file, g = 60%, c = 50%:
//   gross lease: EGR 240,000*(1-1.1) = -24,000, fee 0, NOI -24,000
//   net lease:   G = 240,000 + 24,000 tax, EGR -26,400, fee 0, NOI -26,400 - 24,000 = -50,400
{
  const overCases = [
    { name: "stabilized over 100%, gross lease: fee 0", noi: -24000 },
    { name: "stabilized over 100%, gross lease, recoverable fee: fee 0", recoverable: true, noi: -24000 },
    { name: "stabilized over 100%, net lease, recoverable fee: fee 0", recoverable: true, net: true, noi: -50400 },
  ];
  for (const t of overCases) {
    const d = build({ credit: 50, clBasis: "potential_gross", recoverable: t.recoverable, net: t.net });
    d.marketAssumptions.generalVacancyPercent = 60;
    // the stabilized view takes the reimbursement structure from the first leasing profile
    if (t.net) Object.values(d.marketAssumptions.leasingProfiles)[0].reimbursementStructure = "nnn";
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    const got = computeAll(d).directCap.basisNOI;
    if (Math.abs(got - t.noi) > 1) {
      failures++;
      console.error(`FAIL  ${t.name}\n      basisNOI: engine ${got}, expected ${t.noi}`);
    } else console.log(`PASS  ${t.name} (basis NOI ${got})`);
  }
}
// The same file run both ways (issue 86): post_vacancy EGR minus potential_gross EGR is
// c x g x gross when the two runs bill the same gross and nothing is lost to downtime or free rent.
// In general it is c x (the general-vacancy allowance), and the allowance is max(0, g x gross less
// the rent already not collected), so downtime or abated rent shrink the difference, to 0 at most.
{
  const c = 0.01;
  const both = (args, edit = (d) => d) => ["post_vacancy", "potential_gross"].map((clBasis) => edit(build({ ...args, clBasis })));
  const check = (name, got, want) => {
    if (got.every((v, i) => Math.abs(v - want[i]) <= 0.01)) console.log(`PASS  ${name} (difference ${got.join(", ")})`);
    else {
      failures++;
      console.error(`FAIL  ${name}: difference ${got.join(", ")}, expected ${want.join(", ")}`);
    }
  };
  // year 1 of the whole engine output: [EGR difference, credit loss difference] (credit loss is reported negative)
  const year1 = ([a, b]) => {
    const [x, y] = [a, b].map((d) => computeAll(d).cashFlows.annual[0]);
    return [x.effectiveGrossRevenue - y.effectiveGrossRevenue, x.creditLoss - y.creditLoss];
  };
  check("c x g x gross, gross lease, year 1", year1(both({ credit: 1 })), [c * G * RENT, c * G * RENT]);
  check("c x g x gross, net lease with recoveries, year 1", year1(both({ credit: 1, net: true })), [c * G * (RENT + TAX), c * G * (RENT + TAX)]);
  // stabilized-at-market view: NOI is EGR less the 4% fee on EGR, so the difference is 96% of c x g x gross
  const stab = both({ credit: 1 }).map((d) => {
    d.valuation.directCap.noiBasis = "stabilized_at_market";
    return computeAll(d).directCap.basisNOI;
  });
  if (Math.abs(stab[0] - stab[1] - 0.96 * c * G * RENT) <= 1) console.log(`PASS  c x g x gross, stabilized view (NOI difference ${stab[0] - stab[1]})`);
  else {
    failures++;
    console.error(`FAIL  c x g x gross, stabilized view: basis NOI ${stab.join(" vs ")}`);
  }
  // a recoverable fee on EGR is billed back, and each run bills a different fee, so gross differs
  // between the runs: the difference is c x g x (post_vacancy gross) / (1 - fee x (1 - g - c))
  const grossPost = RENT / (1 - 0.04 * (1 - G) * (1 - c));
  const want = (c * G * grossPost) / (1 - 0.04 * (1 - G - c));
  const rec = year1(both({ credit: 1, recoverable: true, net: true }, (d) => ((d.expenses.items.length = 1), d)));
  check("recoverable fee: gross differs between the runs", [rec[0]], [Math.round(want)]);

  // abated rent and downtime, month 0: [EGR difference, credit loss difference]
  const month0 = ([a, b]) => {
    const [x, y] = [a, b].map((d) => buildModel(d, 2, []));
    return [x.egr[0] - y.egr[0], y.creditLoss[0] - x.creditLoss[0]];
  };
  const free = (units, percentAbated) => (d) => {
    d.rentRoll.leases.slice(0, units).forEach((l) => { l.freeRent = [{ startDate: "2030-01-01", endDate: "2030-01-31", percentAbated }]; });
    return d;
  };
  // gross 20,000, allowance 1,000 less 500 abated
  check("free rent below the allowance: c x (g x gross - abated)", month0(both({ credit: 1 }, free(1, 25))), [5, 5]);
  check("free rent above the allowance: no difference", month0(both({ credit: 1 }, free(5))), [0, 0]);
  const downtime = (g) => (d) => {
    d.marketAssumptions.generalVacancyPercent = g;
    d.rentRoll.leases[0].expirationDate = "2029-12-31";
    Object.assign(d.marketAssumptions.leasingProfiles.unit, { downtimeMonths: 3, renewalProbabilityPercent: 0 });
    return d;
  };
  // one of ten units down (2,000 of 20,000)
  check("downtime below a 20% allowance: c x (g x gross - downtime)", month0(both({ credit: 1 }, downtime(20))), [20, 20]);
  check("downtime above a 5% allowance: no difference", month0(both({ credit: 1 }, downtime(5))), [0, 0]);
}
process.exit(failures ? 1 : 0);
