#!/usr/bin/env node
// Co-tenancy conformance (issue 49): lease.coTenancy.
//   node engine/golden/co-tenancy/run-co-tenancy.mjs
//
// Base file: co-tenancy.ore (synthetic: an anchor and four inline shops, gross leases, no
// expenses, no rent growth, analysis start 2030-01-01, three-year hold). The anchor expires
// 2030-12-31 (month 12) with renewal probability 0 and 18 months of downtime, so it is dark in
// months 12 to 29 and re-let at $10/SF/yr from month 30. Every expectation is worked out by hand.
//
//   S1  5,000 SF at $30/SF/yr = 12,500 a month; 3-month cure; 50% of base rent.
//       Remedy months 15 to 29 (expiry 12 + cure 3, until the anchor space is re-let at 30).
//       Rent given up 6,250 a month: year 2 has 9 of those months (15 to 23), year 3 has 6 (24 to 29).
//   S2  4,000 SF at $25 = 100,000 a year; termination right only: flagged, no cash flow effect.
//   S3  3,000 SF at $40 = 120,000 a year; no cure; 80% of base rent, but the clause ends 2031-12-31
//       (months 12 to 23): 2,000 a month given up for 12 months = 24,000 in year 2.
//   S4  2,000 SF at $30 = 60,000 a year; no clause.
//
//   year 1: anchor 200,000 + 150,000 + 100,000 + 120,000 + 60,000 = 630,000
//   year 2: anchor 0 (dark) + (150,000 - 9 x 6,250 = 93,750) + 100,000 + (120,000 - 24,000 = 96,000) + 60,000 = 349,750
//   year 3: anchor 6 x 10 x 20,000 / 12 = 100,000 + (150,000 - 6 x 6,250 = 112,500) + 100,000 + 120,000 + 60,000 = 492,500
//   relief: year 1 0; year 2 56,250 + 24,000 = 80,250; year 3 37,500.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "co-tenancy.ore"), "utf8"));
const clone = () => JSON.parse(JSON.stringify(base));
let failures = 0;
function eq(label, got, want) {
  if (got === want) { console.log(`PASS  ${label}`); return; }
  failures++;
  console.error(`FAIL  ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const codes = (out) => out.warnings.map((w) => w.code);
const has = (out, code, text) => out.warnings.some((w) => w.code === code && (!text || w.message.includes(text)));

{
  const out = computeAll(clone());
  const [y1, y2, y3] = out.cashFlows.annual;
  eq("Y1 base rent (no remedy yet)", y1.scheduledBaseRent, 630000);
  eq("Y2 base rent (S1 9 months and S3 12 months at reduced rent, anchor dark)", y2.scheduledBaseRent, 349750);
  eq("Y3 base rent (S1 6 months reduced, anchor re-let for 6 months)", y3.scheduledBaseRent, 492500);
  eq("Y1 relief", y1.coTenancyRelief, 0);
  eq("Y2 relief", y2.coTenancyRelief, 80250);
  eq("Y3 relief", y3.coTenancyRelief, 37500);
  eq("warning: S1 remedy active, from analysis month 16", has(out, "co_tenancy_remedy_active", "Lease S1") && has(out, "co_tenancy_remedy_active", "month 16"), true);
  eq("warning: S3 remedy active, from analysis month 13", has(out, "co_tenancy_remedy_active", "month 13"), true);
  eq("warning: S2 termination right, from analysis month 13", has(out, "co_tenancy_termination_right", "Lease S2") && has(out, "co_tenancy_termination_right", "month 13"), true);
  eq("two remedy warnings, one termination warning", codes(out).filter((c) => c === "co_tenancy_remedy_active").length * 10 + codes(out).filter((c) => c === "co_tenancy_termination_right").length, 21);
}

// A cure period as long as the downtime: the remedy never starts, and the termination flag says so.
{
  const d = clone();
  d.rentRoll.leases[1].coTenancy.cureMonths = 18;
  d.rentRoll.leases[2].coTenancy.cureMonths = 18;
  d.rentRoll.leases[3].coTenancy.cureMonths = 18;
  const out = computeAll(d);
  eq("Y2 base rent when the cure outlasts the downtime", out.cashFlows.annual[1].scheduledBaseRent, 430000);  // 349,750 + 80,250 relief
  eq("no remedy warning", codes(out).includes("co_tenancy_remedy_active"), false);
  eq("termination flag says there is no trigger", has(out, "co_tenancy_termination_right", "no trigger inside the hold"), true);
}

// A renewal probability between 0 and 100 on the anchor: not evaluated, warned. Everything equals the
// same file with the clauses removed.
{
  const d = clone();
  d.marketAssumptions.leasingProfiles.anchor.renewalProbabilityPercent = 50;
  const out = computeAll(d);
  eq("uncertain anchor warns for each rent clause and the termination flag", codes(out).filter((c) => c === "co_tenancy_anchor_uncertain").length, 3);
  eq("no remedy applies", out.cashFlows.annual.every((a) => a.coTenancyRelief === 0), true);
  for (const l of d.rentRoll.leases) delete l.coTenancy;
  const bare = computeAll(d).cashFlows.annual.map((a) => a.scheduledBaseRent);
  eq("base rent equals the file without the clauses", JSON.stringify(out.cashFlows.annual.map((a) => a.scheduledBaseRent)), JSON.stringify(bare));
}

// Anchor renews for certain: never dark.
{
  const d = clone();
  d.marketAssumptions.leasingProfiles.anchor.renewalProbabilityPercent = 100;
  const out = computeAll(d);
  eq("no relief when the anchor surely renews", out.cashFlows.annual.every((a) => a.coTenancyRelief === 0), true);
  eq("no remedy warning when the anchor surely renews", codes(out).includes("co_tenancy_remedy_active"), false);
}

// An anchor id that is not in the file (or is the lease itself) is not evaluated.
{
  const d = clone();
  d.rentRoll.leases[1].coTenancy.anchorLeaseIds = ["NOPE", "S1"];
  const out = computeAll(d);
  eq("unknown anchor warns twice (missing id, self)", codes(out).filter((c) => c === "co_tenancy_anchor_unknown").length, 2);
  eq("S1 gets no relief; S3 still does (Y2 relief 24,000)", out.cashFlows.annual[1].coTenancyRelief, 24000);
}

// Two anchors, either triggers: a second anchor that never goes dark changes nothing.
{
  const d = clone();
  d.rentRoll.leases[1].coTenancy.anchorLeaseIds = ["ANCH", "S4"];
  const out = computeAll(d);
  eq("S4 (renews, expires 2040) does not trigger; ANCH still does", out.cashFlows.annual[1].scheduledBaseRent, 349750);
}

// Percentage rent on S1 (5,000 SF, 12,500 a month base rent, remedy months 15 to 29 at 6,250).
// Natural breakpoint, 10% of 1,500,000 annual sales = 12,500 a month: no overage at full rent;
// while the remedy is active the breakpoint follows the reduced rent, so overage is
// 12,500 - 6,250 = 6,250 a month: year 2 has 9 such months (56,250), year 3 has 6 (37,500).
// Base rent and relief do not change (relief does not net the overage).
// Artificial breakpoint 1,500,000: overage 10% x (2,000,000 - 1,500,000) / 12 = 4,166.67 a month,
// 50,000 a year in every year, remedy or not.
{
  const d = clone();
  d.rentRoll.leases[1].percentageRent = { ratePercent: 10, breakpoint: { type: "natural" }, sales: { annualAmount: 1500000 } };
  const out = computeAll(d);
  const [y1, y2, y3] = out.cashFlows.annual;
  eq("natural: Y1 percentage rent 0", y1.percentageRent, 0);
  eq("natural: Y2 percentage rent 56,250", y2.percentageRent, 56250);
  eq("natural: Y3 percentage rent 37,500", y3.percentageRent, 37500);
  eq("natural: base rent and relief unchanged (Y2)", y2.scheduledBaseRent === 349750 && y2.coTenancyRelief === 80250, true);
  const a = clone();
  a.rentRoll.leases[1].percentageRent = { ratePercent: 10, breakpoint: { type: "artificial", amountAnnual: 1500000 }, sales: { annualAmount: 2000000 } };
  const outA = computeAll(a);
  eq("artificial: percentage rent 50,000 in every year", outA.cashFlows.annual.map((x) => x.percentageRent).join(","), "50000,50000,50000");
}

// Out-of-range percent is held to 0..100 with a warning; a repeated anchor counts once; inverted dates never apply.
{
  const d = clone();
  d.rentRoll.leases[1].coTenancy.alternativeRentPercentOfBaseRent = 150;
  d.rentRoll.leases[2].coTenancy.startDate = "2032-01-01";
  d.rentRoll.leases[2].coTenancy.endDate = "2031-12-31";
  d.rentRoll.leases[3].coTenancy.anchorLeaseIds = ["ANCH", "ANCH"];
  const out = computeAll(d);
  eq("percent above 100 is held to 100 (S1 gives up nothing; S3 unchanged): Y2 relief 24,000", out.cashFlows.annual[1].coTenancyRelief, 24000);
  eq("clamp warning", has(out, "co_tenancy_percent_clamped", "Lease S1"), true);
  eq("inverted dates warn", has(out, "co_tenancy_dates_inverted", "Lease S2"), true);
  eq("duplicate anchor warns", has(out, "co_tenancy_anchor_duplicate", "Lease S3"), true);
}

// A file with no clause carries no coTenancyRelief line and no warning.
{
  const d = clone();
  for (const l of d.rentRoll.leases) delete l.coTenancy;
  const out = computeAll(d);
  eq("no relief line without a clause", "coTenancyRelief" in out.cashFlows.annual[0], false);
  eq("no co-tenancy warning without a clause", codes(out).some((c) => c.startsWith("co_tenancy")), false);
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("co-tenancy golden: all checks passed");
