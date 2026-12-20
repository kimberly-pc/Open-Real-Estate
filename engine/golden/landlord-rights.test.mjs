// Landlord rights (#127): disclosure plus a terminable-SF schedule, no valuation effect.
//   node --test engine/golden/landlord-rights.test.mjs
// Hand calculations for the fixture's figures are in engine/golden/coverage/check-coverage.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll, lint } from "../dist/index.js";

const load = () => JSON.parse(readFileSync(new URL("./coverage/landlord-rights.ore", import.meta.url), "utf8"));

test("a file with no landlordRights has no landlordRights block", () => {
  const deal = load();
  for (const l of deal.rentRoll.leases) delete l.landlordRights;
  assert.equal("landlordRights" in computeAll(deal), false);
});

test("a termination right falls in the analysis year it takes effect", () => {
  // B: 365 days' notice from the 2030-01-01 start -> effective 2031-01-01, month 12, analysis year 2.
  const out = computeAll(load()).landlordRights;
  assert.equal(out.schedule[0].cumulativeTerminableSF, 0);
  assert.equal(out.schedule[1].cumulativeTerminableSF, 3000);
  // A: exercisable from 2032-03-01, 180 days' notice -> 2032-08-28, month 31, analysis year 3.
  assert.equal(out.schedule[2].cumulativeTerminableSF, 7000);
  assert.equal(out.leases[0].earliestBreakDate, "2032-08-28");
});

test("a right that takes effect after expiry is not a break; relocation is not a break", () => {
  const out = computeAll(load()).landlordRights;
  assert.equal(out.leases[2].earliestBreakDate, null); // C: 2049-10-15 + 120 days is after 2049-12-31
  assert.equal(out.terminableLeaseCount, 2);
  assert.equal(out.relocationSF, 4000);
});

test("weighted average lease to break is shorter than WALT only by the break leases", () => {
  const out = computeAll(load());
  // by SF: (4000 x 32/12 + 3000 x 13/12 + 2000 x 20 + 1000 x 20) / 10,000 = 7.39
  assert.equal(out.landlordRights.weightedAverageLeaseToBreakYearsBySF, 7.39);
  assert.ok(out.landlordRights.weightedAverageLeaseToBreakYearsBySF < out.leaseMetrics.waltYearsBySF);
});

test("landlordRights moves no valuation figure", () => {
  const withR = computeAll(load());
  const deal = load();
  for (const l of deal.rentRoll.leases) delete l.landlordRights;
  const bare = computeAll(deal);
  for (const k of ["noi", "directCap", "dcf", "cashFlows", "returns", "concluded", "rent", "leaseMetrics"]) {
    assert.deepEqual(withR[k], bare[k], k);
  }
});

test("lint warns when a right cannot be exercised before the lease expires", () => {
  const deal = load();
  deal.rentRoll.leases[0].landlordRights[0].earliestExerciseDate = "2050-01-01";
  const issues = lint(deal).filter((p) => p.code === "landlord_right_after_expiry");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].severity, "warning");
  assert.equal(issues[0].path, "/rentRoll/leases/0/landlordRights/0/earliestExerciseDate");
});

test("lint rejects an unknown landlord right type", () => {
  const deal = load();
  deal.rentRoll.leases[0].landlordRights[0].type = "redevelopment";
  assert.ok(lint(deal).some((p) => p.code === "enum_value_unknown" && p.path === "/rentRoll/leases/0/landlordRights/0/type"));
});
