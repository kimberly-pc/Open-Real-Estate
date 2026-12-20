// Renewal rent floor (issue 124, N2): options[].rentFloor, and the renewal_below_in_place lint.
//   node --test engine/golden/renewal-floor.test.mjs
//
// The coverage fixture engine/golden/coverage/renewal-floor.ore has its own hand
// calculations (check-coverage.mjs). These tests pin the rule on small deals: the
// floor is max(floor, market x renewal %), "last_payable_rent" is the contract rent
// of the final month, a number is in the lease's unit, and the lint agrees with the
// engine. Each test is proven against a copy-based mutant of dist/index.js.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as engine from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const distFile = join(here, "..", "dist", "index.js");
const base = () => JSON.parse(readFileSync(join(here, "coverage", "renewal-floor.ore"), "utf8"));

// One 10,000 SF lease, rent flat 2.00/SF/month = 20,000/month through 2027-05-31,
// market flat 1.50 = 15,000/month, renewal always at the profile's renewal %.
// Analysis starts 2026-06-01, so renewal begins month 12 (Jun 2027); year 2 is all renewal.
function single({ renewalPct = 100, option, unit = "per_sf_per_month", amount = 2 }) {
  const d = base();
  d.property.physical.buildingSF = 10000;
  const l = d.rentRoll.leases[0];
  Object.assign(l, { leaseId: "L-1", leasedSF: 10000, commencementDate: "2024-06-01", expirationDate: "2027-05-31" });
  l.baseRent = { unit, schedule: [{ startDate: "2024-06-01", amount }] };
  if (option) l.options = [option]; else delete l.options;
  d.rentRoll.leases = [l];
  d.marketAssumptions.leasingProfiles.warehouse.renewalRentPercentOfMarket = renewalPct;
  return d;
}
const year2Rent = (eng, d) => eng.computeAll(d).cashFlows.annual[1].scheduledBaseRent;

function loadMutant(from, to) {
  const src = readFileSync(distFile, "utf8");
  assert.ok(src.includes(from), `mutation anchor missing: ${from}`);
  const file = join(here, "..", "dist", "__mutant_renewal_floor.js");
  writeFileSync(file, src.replace(from, to));
  return import(pathToFileURL(file).href + "?" + Math.random()).finally(() => rmSync(file, { force: true }));
}

// Hand calculations (monthly rent = 10,000 SF x $/SF):
//  no option: renewal at market 15,000 -> year 2 = 12 x 15,000 = 180,000
//  last_payable_rent: floor = 20,000 (2.00 x 10,000) beats 15,000 -> 12 x 20,000 = 240,000
//  number floor 1.80 per SF/mo: 18,000 -> 216,000
//  number floor 1.20: below market 15,000 -> 180,000 (floor does not bind)
//  renewal 90% of market: base 13,500; floor 1.40 = 14,000 binds -> 168,000 (floor sits between 90% and 100% of market)
//  per_sf_per_year unit: floor 21.6 per SF/yr = 21,600 x 10,000 / 12... = 216,000/12 = 18,000/month -> 216,000
test("rentFloor prices the renewal at max(floor, market x renewal %)", () => {
  assert.equal(year2Rent(engine, single({})), 180000);
  assert.equal(year2Rent(engine, single({ option: { type: "renewal", rentFloor: "last_payable_rent" } })), 240000);
  assert.equal(year2Rent(engine, single({ option: { type: "renewal", rentBasis: "market", rentFloor: 1.8 } })), 216000);
  assert.equal(year2Rent(engine, single({ option: { type: "renewal", rentFloor: 1.2 } })), 180000);
  assert.equal(year2Rent(engine, single({ renewalPct: 90, option: { type: "renewal", rentFloor: 1.4 } })), 168000);
  assert.equal(year2Rent(engine, single({ renewalPct: 90, option: { type: "renewal", rentFloor: 1.2 } })), 162000);
  assert.equal(year2Rent(engine, single({ unit: "per_sf_per_year", amount: 24, option: { type: "renewal", rentFloor: 21.6 } })), 216000);
});

test("last_payable_rent is the contract rent of the final month, escalated", () => {
  // Rent 2.00 steps up 5% on each anniversary of 2024-06-01 (the schedule's last step):
  // final month is May 2027, 35 months after the step start, so k = 2 -> 2.00 x 1.05^2 = 2.205 -> 22,050/month.
  const d = single({ option: { type: "renewal", rentFloor: "last_payable_rent" } });
  d.rentRoll.leases[0].escalation = { type: "fixed_percent", rate: 5, frequencyMonths: 12 };
  assert.ok(Math.abs(year2Rent(engine, d) - 12 * 22050) <= 1);
});

test("a floor that binds warns; one that does not stays silent", () => {
  const codes = (d) => engine.computeAll(d).warnings.map((w) => w.code);
  assert.ok(codes(single({ option: { type: "renewal", rentFloor: "last_payable_rent" } })).includes("renewal_floor_binds"));
  assert.ok(!codes(single({ option: { type: "renewal", rentFloor: 1.2 } })).includes("renewal_floor_binds"));
  assert.ok(!codes(single({})).includes("renewal_floor_binds"));
});

test("rentFloor is rejected on a non-renewal option", () => {
  const d = single({ option: { type: "termination", rentFloor: 1.5 } });
  const issue = engine.lint(d).find((p) => p.code === "option_field_mismatch");
  assert.ok(issue, "option_field_mismatch expected");
  assert.equal(issue.path, "/rentRoll/leases/0/options/0/rentFloor");
});

test("renewal_below_in_place fires exactly when the unfloored renewal is below the last rent", () => {
  const fires = (d) => engine.lint(d).some((p) => p.code === "renewal_below_in_place");
  assert.equal(fires(single({})), true);                                              // 15,000 < 20,000
  assert.equal(fires(single({ amount: 1.2 })), false);                                // 15,000 > 12,000
  assert.equal(fires(single({ option: { type: "renewal", rentFloor: "last_payable_rent" } })), false);
  assert.equal(fires(single({ option: { type: "renewal", rentFloor: 1.2 } })), false); // any floor states the clause
  assert.equal(fires(single({ option: { type: "renewal", rentBasis: "fixed", fixedRent: 1.2 } })), false); // option sets the rent
  const never = single({}); never.marketAssumptions.leasingProfiles.warehouse.renewalProbabilityPercent = 0;
  assert.equal(fires(never), false);                                                  // the lease never renews
  const sev = engine.lint(single({})).find((p) => p.code === "renewal_below_in_place");
  assert.equal(sev.severity, "warning");
  assert.equal(sev.path, "/rentRoll/leases/0/expirationDate");
});

test("mutants: dropping the floor, or ignoring a market-basis floor, fails these tests", async () => {
  const noFloor = await loadMutant("if (Number.isFinite(floorRent) && floorRent > rate0 + 1e-6) {", "if (false) {");
  assert.notEqual(year2Rent(noFloor, single({ option: { type: "renewal", rentFloor: "last_payable_rent" } })), 240000);
  const noMarketBasis = await loadMutant('if (basis === "market" && floor == null)', 'if (basis === "market")');
  assert.notEqual(year2Rent(noMarketBasis, single({ option: { type: "renewal", rentFloor: 1.8 } })), 216000);
  const wrongMonth = await loadMutant("contractRate(lease, expiry - 1, ctx)", "contractRate(lease, expiry - 13, ctx)");
  const d = single({ option: { type: "renewal", rentFloor: "last_payable_rent" } });
  d.rentRoll.leases[0].escalation = { type: "fixed_percent", rate: 5, frequencyMonths: 12 };
  assert.ok(Math.abs(year2Rent(wrongMonth, d) - 12 * 22050) > 1);
  const lintOff = await loadMutant("if (!(renewalRent < lastRent - 0.005))", "if (true)");
  assert.equal(lintOff.lint(single({})).some((p) => p.code === "renewal_below_in_place"), false);
});

test("renewal_floor_binds is silent when the profile never renews (probability 0)", () => {
  const codes = (d) => engine.computeAll(d).warnings.map((w) => w.code);
  const d = single({ option: { type: "renewal", rentFloor: "last_payable_rent" } });
  assert.ok(codes(d).includes("renewal_floor_binds"));                 // p = 100: the floor binds and warns
  d.marketAssumptions.leasingProfiles.warehouse.renewalProbabilityPercent = 0;
  assert.ok(!codes(d).includes("renewal_floor_binds"));                // p = 0: no renewal branch, no warning
});

test("renewal_below_in_place skips a lease that expires past the modelled horizon", () => {
  const fires = (d) => engine.lint(d).some((p) => p.code === "renewal_below_in_place");
  // Analysis starts 2026-06-01; hold 5 years = 60 months, horizon = max(60 + 36, 48) = 96 months,
  // so months 0..95 run to 2034-05. Expiry month = (months from start) + 1.
  // 2033-05-31 -> index 83, expiry 84 < 96: inside the horizon, fires.
  // 2040-05-31 -> index 167, expiry 168 >= 96: beyond it, silent.
  const inside = single({}); inside.rentRoll.leases[0].expirationDate = "2033-05-31";
  const beyond = single({}); beyond.rentRoll.leases[0].expirationDate = "2040-05-31";
  assert.equal(inside.valuation.dcf.holdPeriodYears, 5);
  assert.equal(fires(inside), true);
  assert.equal(fires(beyond), false);
});

test("a non-finite rentFloor is ignored by the engine and capped by the schema", () => {
  const d = single({ option: { type: "renewal", rentFloor: 1e308 } });
  const rent = year2Rent(engine, d);
  assert.ok(Number.isFinite(rent));
  assert.equal(rent, 180000);                                          // same as no floor: 12 x 15,000
  const schema = JSON.parse(readFileSync(join(here, "..", "..", "spec", "schema", "rentRoll.schema.json"), "utf8"));
  const num = schema.$defs.leaseOption.properties.rentFloor.oneOf.find((b) => b.type === "number");
  assert.ok(Number.isFinite(num.maximum) && num.maximum < 1e308);
});

test("mutants: the probability, horizon and finiteness guards are each load-bearing", async () => {
  const codes = (e, d) => e.computeAll(d).warnings.map((w) => w.code);
  const noP = await loadMutant("if ((profile.renewalProbabilityPercent ?? 0) > 0)\n                ctx.warnings.add(\"renewal_floor_binds\"", "if (true)\n                ctx.warnings.add(\"renewal_floor_binds\"");
  const zero = single({ option: { type: "renewal", rentFloor: "last_payable_rent" } });
  zero.marketAssumptions.leasingProfiles.warehouse.renewalProbabilityPercent = 0;
  assert.ok(codes(noP, zero).includes("renewal_floor_binds"));
  const noHorizon = await loadMutant("if (expiry >= Math.max(holdMonths + 36, 48))\n            return null;", "");
  const beyond = single({}); beyond.rentRoll.leases[0].expirationDate = "2040-05-31";
  assert.equal(noHorizon.lint(beyond).some((p) => p.code === "renewal_below_in_place"), true);
  const noFinite = await loadMutant("Number.isFinite(floorRent) && floorRent > rate0", "floorRent > rate0");
  assert.ok(!Number.isFinite(year2Rent(noFinite, single({ option: { type: "renewal", rentFloor: 1e308 } }))));
});
