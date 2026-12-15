#!/usr/bin/env node
// Load-factor conformance (issue 49): lease.loadFactor.
//   node engine/golden/load-factor/run-load-factor.mjs
//
// Base file: load-factor.ore (synthetic: three office suites on gross leases, no
// expenses, no rent growth, analysis start 2030-01-01, all expire 2030-12-31, so
// each re-lets in year 2 after 6 months of downtime at market rent $36/SF/yr on a
// 60-month term). Every expectation is worked out by hand, in whole dollars.
//
//   A  11,500 rentable SF = 10,000 usable x 1.15; market load 10%, so it re-lets
//      on 10,000 x 1.10 = 11,000 rentable SF
//   B  same space, no market load stated: re-lets on 11,500 SF
//   C  5,000 SF, no loadFactor block: re-lets on 5,000 SF
//
//   year 1 (in place, $30/SF/yr on the lease's own area): 345,000 + 345,000 + 150,000 = 840,000
//   year 2 (6 months at market):  A 36 x 11,000 / 2 = 198,000
//                                 B 36 x 11,500 / 2 = 207,000
//                                 C 36 x  5,000 / 2 =  90,000   total 495,000
//   year 3 (12 months):           396,000 + 414,000 + 180,000 = 990,000
//   Without the market load A would re-let on 11,500 SF: year 2 = 207,000 + 207,000 + 90,000 = 504,000.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "load-factor.ore"), "utf8"));
const clone = () => JSON.parse(JSON.stringify(base));
let failures = 0;
function eq(label, got, want) {
  if (got === want) { console.log(`PASS  ${label}`); return; }
  failures++;
  console.error(`FAIL  ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const codes = (out) => out.warnings.map((w) => w.code);

{
  const out = computeAll(clone());
  const [y1, y2, y3] = out.cashFlows.annual;
  eq("Y1 base rent (in place, lease areas)", y1.scheduledBaseRent, 840000);
  eq("Y2 base rent (A on 11,000 SF, B 11,500, C 5,000)", y2.scheduledBaseRent, 495000);
  eq("Y3 base rent", y3.scheduledBaseRent, 990000);
  eq("warning: A is re-let on a different area", out.warnings.some((w) => w.code === "load_factor_rollover_area" && w.message.includes("Lease A")), true);
  eq("no such warning for B or C", out.warnings.filter((w) => w.code === "load_factor_rollover_area").length, 1);
}

// Without the market load, A re-lets on its lease area.
{
  const d = clone();
  delete d.rentRoll.leases[0].loadFactor.marketLoadFactorPercent;
  const out = computeAll(d);
  eq("Y2 base rent with no market load on A", out.cashFlows.annual[1].scheduledBaseRent, 504000);
  eq("Y1 unchanged without the market load", out.cashFlows.annual[0].scheduledBaseRent, 840000);
  eq("no rollover-area warning", codes(out).includes("load_factor_rollover_area"), false);
}

// A market load equal to the lease's own load changes nothing and warns nothing.
{
  const d = clone();
  d.rentRoll.leases[0].loadFactor.marketLoadFactorPercent = 15;
  const out = computeAll(d);
  eq("Y2 base rent when the market load equals the lease load", out.cashFlows.annual[1].scheduledBaseRent, 504000);
  eq("no rollover-area warning when areas agree", codes(out).includes("load_factor_rollover_area"), false);
}

// A higher market load re-lets the same usable space on more rentable SF (20%: 12,000 SF).
{
  const d = clone();
  d.rentRoll.leases[0].loadFactor.marketLoadFactorPercent = 20;
  const out = computeAll(d);
  eq("Y2 base rent at a 20% market load (36 x 12,000 / 2 = 216,000)", out.cashFlows.annual[1].scheduledBaseRent, 216000 + 207000 + 90000);
}

// A block with no market load never moves a file: removing every block gives the same output.
{
  const d = clone();
  for (const l of d.rentRoll.leases) delete l.loadFactor?.marketLoadFactorPercent;
  const a = JSON.stringify(computeAll(d).cashFlows);
  for (const l of d.rentRoll.leases) delete l.loadFactor;
  eq("blocks without a market load are inert", JSON.stringify(computeAll(d).cashFlows), a);
}

// Unusable values (schema-invalid) are treated as not stated: the lease area is used and the engine warns.
{
  const d = clone();
  d.rentRoll.leases[0].loadFactor.usableSF = -5;
  const out = computeAll(d);
  eq("Y2 base rent with a non-positive usableSF (falls back to leasedSF)", out.cashFlows.annual[1].scheduledBaseRent, 504000);
  eq("warning: load factor ignored", codes(out).includes("load_factor_ignored"), true);
  const e = clone();
  e.rentRoll.leases[0].loadFactor.marketLoadFactorPercent = -100;
  eq("Y2 base rent with a -100% market load", computeAll(e).cashFlows.annual[1].scheduledBaseRent, 504000);
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("load-factor golden: all checks passed");
