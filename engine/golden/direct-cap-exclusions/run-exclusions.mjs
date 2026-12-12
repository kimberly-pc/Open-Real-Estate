#!/usr/bin/env node
// Direct-cap exclusions (issue 79): excludeExpenseIds adds the excluded items back on every
// computed NOI basis, and leaves a stated NOI alone.
//   node engine/golden/direct-cap-exclusions/run-exclusions.mjs
//
// Base file: ../fee-basis/fee-basis.ore (synthetic) with a rent step in month 7 and a market
// rent above contract, so that the three computed bases have three different rents. Expected
// figures are worked out here by hand, in whole dollars.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "..", "fee-basis", "fee-basis.ore"), "utf8"));

const BASES = ["year1", "in_place", "stabilized_at_market"];
const RENT = { year1: 243600, in_place: 240000, stabilized_at_market: 288000 };
const G = 0.05;

const fixed = (expenseId, amount, extra = {}) =>
  ({ expenseId, name: expenseId, category: "other", amount, amountUnit: "total_per_year", recoverable: false, ...extra });
const fee = (expenseId, amount, percentOf, recoverable = false) =>
  ({ expenseId, name: expenseId, category: "management_fee", amount, amountUnit: "percent_of_egr", recoverable, ...(percentOf ? { percentOf } : {}) });

function build(basis, exclude, { items, net = false } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.rentRoll.leases[0].baseRent.schedule.push({ startDate: "2030-07-01", amount: 2600 });
  d.marketAssumptions.leasingProfiles.unit.marketRent.amount = 3;
  d.expenses.items = items ?? [
    fee("E-EGR", 4),
    fee("E-RENT", 2, "scheduled_rent"),
    fee("E-TOT", 1, "scheduled_total"),
    fixed("E-OWN", 12000),
    fixed("E-RES", 2000, { belowTheLine: true }),
  ];
  if (net) {
    for (const l of d.rentRoll.leases) l.reimbursement = { structure: "nnn" };
    d.marketAssumptions.leasingProfiles.unit.reimbursementStructure = "nnn";
  }
  d.valuation.directCap.noiBasis = basis;
  if (basis === "custom" || basis === "trailing12") d.valuation.directCap.customNOI = 200000;
  if (exclude) d.valuation.directCap.excludeExpenseIds = exclude;
  return d;
}

let failures = 0;
function check(name, got, want, tolerance = 1) {
  const ok = typeof want === "number" ? Math.abs(got - want) <= tolerance : got === want;
  if (ok) console.log(`PASS  ${name} (${got})`);
  else {
    failures++;
    console.error(`FAIL  ${name}: engine ${got}, expected ${want}`);
  }
}
const noi = (d) => computeAll(d).directCap.basisNOI;
const added = (basis, ids, opts) => noi(build(basis, ids, opts)) - noi(build(basis, undefined, opts));
const codes = (r) => r.warnings.map((w) => w.code).filter((c) => c.startsWith("exclusions_")).join(",");
const message = (r, code) => r.warnings.find((w) => w.code === code)?.message ?? "";

for (const b of BASES) {
  const R = RENT[b];
  check(`${b}: fixed item`, added(b, ["E-OWN"]), 12000);
  check(`${b}: percent fee on egr`, added(b, ["E-EGR"]), 0.04 * R * (1 - G));
  check(`${b}: percent fee on scheduled_rent`, added(b, ["E-RENT"]), 0.02 * R);
  check(`${b}: percent fee on scheduled_total`, added(b, ["E-TOT"]), 0.01 * R);
  check(`${b}: all four together`, added(b, ["E-OWN", "E-EGR", "E-RENT", "E-TOT"]), 12000 + R * (0.04 * (1 - G) + 0.03), 2);
  check(`${b}: a repeated id counts once`, added(b, ["E-OWN", "E-OWN", "E-EGR", "E-EGR"]), 12000 + 0.04 * R * (1 - G));

  // A non-recoverable item excluded gives the same NOI as a file that never had it.
  for (const id of ["E-OWN", "E-EGR", "E-RENT", "E-TOT"]) {
    const without = build(b);
    without.expenses.items = without.expenses.items.filter((i) => i.expenseId !== id);
    check(`${b}: excluding ${id} equals deleting it`, noi(build(b, [id])), noi(without));
  }

  const r = computeAll(build(b, ["E-OWN", "E-EGR"]));
  check(`${b}: warning says added back`, codes(r), "exclusions_added_back");

  const below = computeAll(build(b, ["E-RES"]));
  check(`${b}: below-the-line item leaves NOI alone`, added(b, ["E-RES"]), 0);
  check(`${b}: below-the-line item is not reported as added back`, codes(below), "exclusions_not_applied");

  const unknown = computeAll(build(b, ["E-GONE"]));
  check(`${b}: unknown id is not reported as added back`, codes(unknown), "exclusions_not_applied");

  const empty = computeAll(build(b, []));
  check(`${b}: empty list raises no warning`, codes(empty), "");
}

// Recoverable fees on a net lease: what is added back is the fee the model charged, and the
// recoveries are left as solved (R + tax + fee).
{
  const TAX = 24000;
  for (const [label, percentOf, feeOn] of [
    ["egr", undefined, (R) => (0.04 * (1 - G) * (R + TAX)) / (1 - 0.04 * (1 - G))],
    ["scheduled_total", "scheduled_total", (R) => (0.04 * (R + TAX)) / (1 - 0.04)],
  ]) {
    const items = [fee("E-FEE", 4, percentOf, true), fixed("E-TAX", TAX, { recoverable: true })];
    for (const b of BASES) {
      check(`${b}: recoverable fee on ${label}`, added(b, ["E-FEE"], { items, net: true }), feeOn(RENT[b]));
      check(`${b}: recoverable fixed item beside a ${label} fee`, added(b, ["E-TAX"], { items, net: true }), TAX);
    }
  }
}

// Stated NOI: nothing is added back, and the warning says so.
for (const b of ["custom", "trailing12"]) {
  const r = computeAll(build(b, ["E-OWN", "E-EGR"]));
  check(`${b}: stated NOI unchanged`, r.directCap.basisNOI, 200000);
  check(`${b}: warning code`, codes(r), "exclusions_not_applied");
  check(`${b}: warning says nothing was added back`, message(r, "exclusions_not_applied").includes("nothing added back"), true);
}

// A long list: 40 fixed items of 100 each, all excluded.
{
  const items = Array.from({ length: 40 }, (_, i) => fixed(`E-${i}`, 100));
  const ids = items.map((i) => i.expenseId);
  for (const b of BASES) check(`${b}: 40 excluded items`, added(b, ids, { items }), 4000);
}

// No leasing profile: the stabilized basis cannot be computed, so nothing is claimed.
{
  const d = build("stabilized_at_market", ["E-OWN"]);
  delete d.marketAssumptions.leasingProfiles;
  for (const l of d.rentRoll.leases) delete l.spaceType;
  const r = computeAll(d);
  check("no profile: no direct cap result", r.directCap, null);
  check("no profile: nothing reported as added back", codes(r), "");
}

if (failures) {
  console.error(`\n${failures} direct-cap exclusion check(s) failed`);
  process.exit(1);
}
console.log("\nDirect-cap exclusion checks passed");
