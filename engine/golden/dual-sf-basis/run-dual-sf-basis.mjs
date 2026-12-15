#!/usr/bin/env node
// Dual SF basis conformance (issue 15): a lease can be written on one area (leasedSF,
// the contract area) and re-let at another (rolloverSF, the market-lettable area).
//   node engine/golden/dual-sf-basis/run-dual-sf-basis.mjs
//
// Base file: dual-sf-basis.ore (synthetic: 10,000 SF building; one lease on 12,500 SF at
// $12/SF/yr = $150,000/yr; $20,000/yr recoverable tax; market $10/SF/yr; expires after
// year 1; no growth). Expectations are worked out by hand here.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "dual-sf-basis.ore"), "utf8"));
const clone = () => JSON.parse(JSON.stringify(base));

let failures = 0;
function check(name, got, want, tol = 1) {
  if (Math.abs(got - want) <= tol) console.log(`PASS  ${name} (${got})`);
  else { failures++; console.error(`FAIL  ${name}: engine ${got}, expected ${want}`); }
}

// Both bases stated.
const dual = computeAll(clone());
const y = dual.cashFlows.annual;
check("year 1 base rent is paid on the contract area (12,500 x 12)", y[0].scheduledBaseRent, 150000);
check("year 1 recoveries use the lettable share (100% of 20,000)", y[0].expenseRecoveries, 20000);
check("year 2 rolls to market on the lettable area (10,000 x 10)", y[1].scheduledBaseRent, 100000);
check("occupied SF is the lettable area", dual.occupancy.occupiedSF, 10000);
check("occupancy is 100%, not 125%", dual.occupancy.occupancyPercent, 100);
check("in-place rent per SF per month is on the lettable area (150,000 / 10,000 / 12)", dual.rent.inPlaceWARentPerSFPerMonth, 1.25, 0.005);
if (!dual.warnings.some((w) => w.code === "dual_sf_basis") || dual.warnings.some((w) => w.code === "sf_mismatch")) {
  failures++; console.error("FAIL  expected a dual_sf_basis warning and no sf_mismatch");
} else console.log("PASS  dual_sf_basis warning, no sf_mismatch");

// rolloverSF equal to leasedSF, or absent, is the same file: results identical.
{
  const a = clone(); a.rentRoll.leases[0].leasedSF = 10000; a.rentRoll.leases[0].baseRent.schedule[0].amount = 15;
  const b = JSON.parse(JSON.stringify(a)); b.rentRoll.leases[0].rolloverSF = 10000;
  const strip = (r) => JSON.stringify({ ...r, warnings: undefined });
  if (strip(computeAll(a)) === strip(computeAll(b))) console.log("PASS  rolloverSF equal to leasedSF changes nothing");
  else { failures++; console.error("FAIL  rolloverSF equal to leasedSF changed a result"); }
}

// Without rolloverSF the engine has one basis: occupancy 125%, roll at 12,500 SF.
{
  const d = clone(); delete d.rentRoll.leases[0].rolloverSF;
  const r = computeAll(d);
  check("single basis: occupancy reads 125%", r.occupancy.occupancyPercent, 125);
  check("single basis: rolls at the contract area (12,500 x 10)", r.cashFlows.annual[1].scheduledBaseRent, 125000);
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
