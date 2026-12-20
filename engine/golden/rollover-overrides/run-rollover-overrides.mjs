#!/usr/bin/env node
// Per-lease rollover overrides (issue 26): lease.rollover replaces the leasing profile's
// renewal probability, downtime and renewal rent for that lease's FIRST rollover only.
//   node engine/golden/rollover-overrides/run-rollover-overrides.mjs
//
// Base file: rollover-overrides.ore (synthetic). Three 10,000 SF gross leases, flat
// in-place rent of $9,000/month each, all expiring 2030-12-31 (rollover at month 12).
// One profile: market $10,000/month per suite (no growth), 60-month term, 9 months
// downtime, 50% renewal at 100% of market, no TI/LC/free rent, no vacancy allowances.
//   A  override: 90% renewal, 4 months downtime, renewal at 95% of market
//   B  override: vacate, 3 months downtime
//   C  no override (control)
// Every expected figure below is worked by hand (scheduled base rent, whole dollars):
//
// Year 2 (months 12-23), one suite, rollover at month 12:
//   A  renewal 0.9 x (12 x 9,500) = 102,600; new tenant 0.1 x (8 x 10,000) = 8,000   -> 110,600
//   B  no renewal; downtime 12-14, rent 15-23: 9 x 10,000                            ->  90,000
//   C  renewal 0.5 x 120,000 = 60,000; new 0.5 x (3 x 10,000) = 15,000               ->  75,000
//   all three (the file's year 2)                                                    -> 275,600
//   no overrides at all: 3 x 75,000                                                  -> 225,000
// Year 7 (months 72-83): the second rollover, which reverts to the profile (50%, 9 months):
//   A  renewal branch (0.9): lease 12-71, rolls at 72: 0.5 x 120,000 + 0.5 x 30,000 = 75,000 -> 67,500
//      new-tenant branch (0.1): lease 16-75 (4 x 10,000), rolls at 76: 0.5 x 80,000 -> 40,000 + 40,000 = 80,000 -> 8,000
//      total 75,500
//   B  lease 15-74 (3 x 10,000 = 30,000), rolls at 75: 0.5 x (9 x 10,000)           -> 30,000 + 45,000 = 75,000
//   C  renewal (0.5): rolls at 72 -> 75,000 x 0.5 = 37,500; new (0.5): lease 21-80 (9 x 10,000 = 90,000),
//      rolls at 81: 0.5 x 30,000 = 15,000 -> 105,000 x 0.5 = 52,500                  ->  90,000
//   all three                                                                       -> 240,500
// Year 1 is in place: 3 x 108,000 = 324,000 (the override changes nothing before expiry).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, lint } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "rollover-overrides.ore"), "utf8"));

const clone = (x) => JSON.parse(JSON.stringify(x));
function deal({ only, strip = false, patch } = {}) {
  const d = clone(base);
  if (only) d.rentRoll.leases = d.rentRoll.leases.filter((l) => l.leaseId === only);
  if (strip) for (const l of d.rentRoll.leases) delete l.rollover;
  if (patch) patch(d);
  return d;
}
const rent = (d) => {
  const r = computeAll(d);
  return { years: r.cashFlows.annual.map((a) => a.scheduledBaseRent), warnings: r.warnings.map((w) => w.code) };
};

let failures = 0;
function check(name, got, want) {
  if (Math.abs(got - want) <= 1) console.log(`PASS  ${name} (${got})`);
  else { failures++; console.error(`FAIL  ${name}: engine ${got}, expected ${want}`); }
}

const all = rent(deal());
check("all leases, year 1 (in place)", all.years[0], 324000);
check("all leases, year 2 (first rollover with overrides)", all.years[1], 275600);
check("all leases, year 7 (second rollover reverts to the profile)", all.years[6], 240500);

const none = rent(deal({ strip: true }));
check("overrides stripped, year 2 (the profile alone)", none.years[1], 225000);
check("overrides stripped, year 1", none.years[0], 324000);

for (const [id, y2, y7] of [["A", 110600, 75500], ["B", 90000, 75000], ["C", 75000, 90000]]) {
  const r = rent(deal({ only: id }));
  check(`lease ${id} alone, year 2`, r.years[1], y2);
  check(`lease ${id} alone, year 7`, r.years[6], y7);
}

// An override that restates the profile's own values changes nothing.
{
  const same = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].rollover = { renewalProbabilityPercent: 50, downtimeMonths: 9, renewalRentPercentOfMarket: 100 }; } }));
  const plain = rent(deal({ only: "C" }));
  check("override equal to the profile, year 2", same.years[1], plain.years[1]);
  check("override equal to the profile, year 7", same.years[6], plain.years[6]);
}

// vacate: false is no override at all.
{
  const r = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].rollover = { vacate: false }; } }));
  check("vacate false, year 2", r.years[1], 75000);
}

// 100% renewal: the new-tenant branch disappears (year 2 = 12 x 9,500 at 95%).
{
  const r = rent(deal({ only: "A", patch: (d) => { d.rentRoll.leases[0].rollover = { renewalProbabilityPercent: 100, renewalRentPercentOfMarket: 95 }; } }));
  check("certain renewal at 95%, year 2", r.years[1], 114000);
}

// vacate suppresses a renewal option entirely: B with a 90%-of-market option still re-lets.
{
  const opt = { type: "renewal", rentBasis: "percent_of_market", percentOfMarket: 90, renewalTermMonths: 24 };
  const r = rent(deal({ only: "B", patch: (d) => { d.rentRoll.leases[0].options = [opt]; } }));
  check("vacate with a renewal option, year 2 (option not exercised)", r.years[1], 90000);
  if (r.warnings.includes("renewal_option_below_market")) { failures++; console.error("FAIL  vacate raised a renewal-option warning"); }
  // Without vacate the option governs the renewal branch: 0.5 x (12 x 9,000) + 0.5 x (3 x 10,000) = 69,000.
  const o = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].options = [opt]; } }));
  check("option on a profile-only lease, year 2", o.years[1], 69000);
  // A renewal-rent override does not beat a stated option rent; the engine says so.
  const w = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].options = [opt]; d.rentRoll.leases[0].rollover = { renewalRentPercentOfMarket: 80 }; } }));
  check("option rent governs a renewal-rent override, year 2", w.years[1], 69000);
  if (!w.warnings.includes("rollover_renewal_rent_option_governs")) { failures++; console.error("FAIL  no rollover_renewal_rent_option_governs warning"); }
  // The probability override does apply to an option lease: 0.9 x 108,000 + 0.1 x 30,000 = 100,200.
  const p = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].options = [opt]; d.rentRoll.leases[0].rollover = { renewalProbabilityPercent: 90 }; } }));
  check("probability override on an option lease, year 2", p.years[1], 100200);
}

// A lease whose rollover is empty behaves as before.
{
  const r = rent(deal({ only: "C", patch: (d) => { d.rentRoll.leases[0].rollover = {}; } }));
  check("empty rollover block, year 2", r.years[1], 75000);
}

// The shipped fixture lints clean; out-of-range values are caught by lint.
{
  const errs = lint(deal()).filter((p) => p.severity === "error");
  if (errs.length) { failures++; console.error("FAIL  base file lints with errors", errs); } else console.log("PASS  base file lints clean");
  const bad = lint(deal({ patch: (d) => { d.rentRoll.leases[0].rollover.renewalProbabilityPercent = 101; } })).map((p) => p.code);
  if (bad.includes("rollover_value_range")) console.log("PASS  lint catches renewalProbabilityPercent 101"); else { failures++; console.error("FAIL  lint missed 101"); }
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("rollover overrides: all checks passed");
