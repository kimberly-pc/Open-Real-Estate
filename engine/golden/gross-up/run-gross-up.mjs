#!/usr/bin/env node
// Gross-up conformance (issue 20): variable recoverable expenses are billed to NNN/NN tenants as
// if the building were at the stated occupancy; dollar expenses do not change (percent fees follow revenue).
//   node engine/golden/gross-up/run-gross-up.mjs
//
// Base file: gross-up.ore (synthetic: 10,000 SF; L1 4,000 SF and L2 3,000 SF on NNN, a 3,000 SF
// suite vacant for 24 months, so occupancy is 70% through year 1; no growth, no vacancy
// allowance, no fees). Recoverable expenses: taxes 20,000 and insurance 8,000 (fixed), janitorial
// 30,000 and utilities 12,000 (variable) = 70,000, of which 42,000 variable. A 6,000 marketing
// item is variable but not recoverable. Each case edits the base and compares year-1 recoveries
// with arithmetic done here from the stated shares, with no engine code.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "gross-up.ore"), "utf8"));

const FIXED = 28000, VARIABLE = 42000, OCC = 0.7, LANDLORD_EXPENSE = 76000;
const SHARE = { L1: 0.4, L2: 0.3 };

// Hand calculation. gu: gross-up fraction per lease (0 = none); admin: markup fraction per lease.
function expected({ gu, admin = {} }) {
  let total = 0;
  for (const id of ["L1", "L2"]) {
    const g = gu[id] ?? 0;
    const factor = g > 0 && OCC < g ? g / OCC : 1;
    total += SHARE[id] * (FIXED + VARIABLE * factor) * (1 + (admin[id] ?? 0));
  }
  return total;
}

function build(edit) {
  const d = JSON.parse(JSON.stringify(base));
  edit?.(d);
  return d;
}
const lease = (d, id) => d.rentRoll.leases.find((l) => l.leaseId === id);

const cases = [
  { name: "no field: today's recoveries (0.7 x 70,000)", edit: (d) => { delete d.expenses.grossUpOccupancyPercent; }, want: 49000, gu: {} },
  { name: "building default 95%: 0.7 x (28,000 + 42,000 x 95/70)", want: 59500, gu: { L1: 0.95, L2: 0.95 } },
  { name: "lease override 80% on L2, default on L1", edit: (d) => { lease(d, "L2").reimbursement.grossUpOccupancyPercent = 80; }, gu: { L1: 0.95, L2: 0.8 } },
  { name: "lease override 0 opts L2 out", edit: (d) => { lease(d, "L2").reimbursement.grossUpOccupancyPercent = 0; }, gu: { L1: 0.95, L2: 0 } },
  { name: "lease-only provision, no building default", edit: (d) => { delete d.expenses.grossUpOccupancyPercent; lease(d, "L1").reimbursement.grossUpOccupancyPercent = 100; }, gu: { L1: 1, L2: 0 } },
  { name: "admin fee 10% applies to the grossed amount", edit: (d) => { lease(d, "L1").reimbursement.adminFeePercent = 10; }, gu: { L1: 0.95, L2: 0.95 }, admin: { L1: 0.1 } },
  { name: "stated occupancy below actual: nothing grossed", edit: (d) => { d.expenses.grossUpOccupancyPercent = 60; }, want: 49000, gu: { L1: 0.6, L2: 0.6 } },
  { name: "stated occupancy equal to actual (70%): nothing grossed", edit: (d) => { d.expenses.grossUpOccupancyPercent = 70; }, want: 49000, gu: { L1: 0.7, L2: 0.7 } },
  { name: "no item flagged variable: nothing grossed", edit: (d) => { for (const i of d.expenses.items) delete i.variable; }, want: 49000, gu: {}, },
  { name: "a variable but non-recoverable item is never billed", edit: (d) => { d.expenses.items.find((i) => i.expenseId === "E-MKT").amount = 60000; }, want: 59500, gu: { L1: 0.95, L2: 0.95 } },
  { name: "L2 excludes janitorial: its share grosses only utilities", edit: (d) => { lease(d, "L2").reimbursement.excludedExpenses = ["E-JAN"]; }, gu: { L1: 0.95, L2: 0.95 }, exclJan: true },
];

let failures = 0;
for (const t of cases) {
  const d = build(t.edit);
  const out = computeAll(d);
  let want = t.want;
  if (t.exclJan) {
    // L1: 0.4 x (28,000 + 42,000 x 95/70); L2 excludes janitorial 30,000: 0.3 x (28,000 + 12,000 x 95/70)
    want = 0.4 * (FIXED + VARIABLE * (0.95 / OCC)) + 0.3 * (FIXED + 12000 * (0.95 / OCC));
  } else if (want == null) {
    want = expected(t);
  }
  const got = out.noiBridgeYear1;
  const rec = got.expenseRecoveries;
  const bad = [];
  if (Math.abs(rec - want) > 1) bad.push(`expenseRecoveries: engine ${rec}, hand ${Math.round(want)}`);
  // the landlord's dollar expenses are not grossed up (marketing line changes in one case)
  const landlordWant = LANDLORD_EXPENSE + (t.name.startsWith("a variable but") ? 54000 : 0);
  if (Math.abs(Math.abs(got.operatingExpenses) - landlordWant) > 1) {
    bad.push(`operatingExpenses: engine ${got.operatingExpenses}, expected magnitude ${landlordWant}`);
  }
  if (bad.length === 0) console.log(`PASS  ${t.name} (recoveries ${rec})`);
  else {
    failures++;
    console.error(`FAIL  ${t.name}`);
    for (const b of bad) console.error(`      ${b}`);
  }
}

// Warnings: stated when applied, absent without the field.
{
  const on = computeAll(build()).warnings.map((w) => w.code);
  const off = computeAll(build((d) => { delete d.expenses.grossUpOccupancyPercent; })).warnings.map((w) => w.code);
  if (on.includes("gross_up_applied") && !off.includes("gross_up_applied")) console.log("PASS  gross_up_applied warning appears only with the field");
  else { failures++; console.error(`FAIL  warning gating: on=${on} off=${off}`); }
}
// Zero and boundary inputs: no occupancy modeled (building SF all vacant) does not divide by zero.
{
  const d = build((x) => { x.rentRoll.leases = []; });
  const r = computeAll(d).noiBridgeYear1;
  if (Number.isFinite(r.expenseRecoveries) && r.expenseRecoveries === 0) console.log("PASS  empty rent roll: zero recoveries, no divide by zero");
  else { failures++; console.error(`FAIL  empty rent roll recoveries ${r.expenseRecoveries}`); }
}
// A percent-of-revenue fee is charged on the revenue the gross-up adds: dollar expenses stay put,
// the fee rises. 5% of 10,500 added recoveries = 525, so NOI rises 9,975.
{
  const fee = (d) => d.expenses.items.push({ expenseId: "E-FEE", name: "Management", category: "management_fee", amount: 5, amountUnit: "percent_of_egr", recoverable: false });
  const on = computeAll(build(fee));
  const off = computeAll(build((d) => { fee(d); delete d.expenses.grossUpOccupancyPercent; }));
  const diff = (k) => on.noiBridgeYear1[k] - off.noiBridgeYear1[k];
  const rec = diff("expenseRecoveries"), opex = Math.abs(diff("operatingExpenses")), fees = Math.abs(diff("managementFee"));
  if (Math.abs(rec - 10500) <= 1 && opex <= 1 && Math.abs(fees - 525) <= 1) console.log("PASS  percent fee follows grossed revenue (recoveries +10500, fee +525)");
  else { failures++; console.error(`FAIL  percent fee: recoveries +${rec}, expenses +${opex}, fee +${fees}`); }
  const msg = on.warnings.find((w) => w.code === "gross_up_applied")?.message ?? "";
  if (/percent-of-revenue/.test(msg) && !/landlord's actual expense is unchanged/.test(msg)) console.log("PASS  gross_up_applied states the percent-fee limit");
  else { failures++; console.error(`FAIL  gross_up_applied wording: ${msg}`); }
}
// A stated gross-up with nothing eligible says so: percent_of_egr and belowTheLine items are never grossed.
{
  const strip = (d) => d.expenses.items.forEach((i) => delete i.variable);
  const only = {
    "percent_of_egr": (d) => { strip(d); d.expenses.items.push({ expenseId: "E-FEE", name: "Management", category: "management_fee", amount: 5, amountUnit: "percent_of_egr", recoverable: true, variable: true }); },
    "belowTheLine": (d) => { strip(d); Object.assign(d.expenses.items.find((i) => i.expenseId === "E-UTL"), { variable: true, belowTheLine: true }); },
  };
  for (const [name, edit] of Object.entries(only)) {
    const codes = computeAll(build(edit)).warnings.map((w) => w.code);
    if (codes.includes("gross_up_no_variable_items") && !codes.includes("gross_up_applied")) console.log(`PASS  only variable item is ${name}: gross_up_no_variable_items`);
    else { failures++; console.error(`FAIL  only variable item is ${name}: warnings ${codes}`); }
  }
}
// An office file must not be told gross-up is unmodeled while it is being applied.
{
  const msg = computeAll(build()).warnings.find((w) => w.code === "property_type_coverage")?.message ?? "";
  if (msg && !/gross-up/.test(msg)) console.log("PASS  office coverage warning does not list gross-up as unmodeled");
  else { failures++; console.error(`FAIL  office coverage warning: ${msg}`); }
}
process.exit(failures ? 1 : 0);
