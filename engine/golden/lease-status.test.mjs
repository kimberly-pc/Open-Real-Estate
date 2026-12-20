// Lease status (#128): rent by status and a lint warning; no valuation effect.
//   node --test engine/golden/lease-status.test.mjs
// Hand calculations for the fixture's figures are in engine/golden/coverage/check-coverage.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll, lint } from "../dist/index.js";

const load = () => JSON.parse(readFileSync(new URL("./coverage/lease-status.ore", import.meta.url), "utf8"));

test("a file whose leases are all executed has no leaseStatus block", () => {
  const deal = load();
  for (const l of deal.rentRoll.leases) delete l.status;
  assert.equal("leaseStatus" in computeAll(deal), false);
  for (const l of deal.rentRoll.leases) l.status = "executed";
  assert.equal("leaseStatus" in computeAll(deal), false);
});

test("rent and area are reported by status", () => {
  const r = computeAll(load()).leaseStatus;
  const row = (s) => r.byStatus.find((x) => x.status === s);
  // A (no status) 4,000 SF x $1/SF/mo x 12 = 48,000; B 3,000 x 12 = 36,000; C 2,000 x 12 + D 1,000 x $2 x 12 = 48,000
  assert.equal(row("executed").annualRent, 48000);
  assert.equal(row("out_for_signature").annualRent, 36000);
  assert.equal(row("in_negotiation").annualRent, 48000);
  assert.equal(row("in_negotiation").leaseCount, 2);
  assert.equal(r.nonExecutedLeaseCount, 3);
  assert.equal(r.nonExecutedPercentOfInPlaceRent, 63.64); // 84,000 / 132,000
});

test("lease.status moves no figure: every lease is still counted", () => {
  const withS = computeAll(load());
  const deal = load();
  for (const l of deal.rentRoll.leases) delete l.status;
  const bare = computeAll(deal);
  for (const k of ["noi", "directCap", "dcf", "cashFlows", "returns", "concluded", "rent", "occupancy", "leaseMetrics"]) {
    assert.deepEqual(withS[k], bare[k], k);
  }
});

test("lint lists each non-executed lease, in file order, and not executed ones", () => {
  const issues = lint(load()).filter((p) => p.code === "lease_not_executed");
  assert.deepEqual(issues.map((p) => p.path), ["/rentRoll/leases/1/status", "/rentRoll/leases/2/status", "/rentRoll/leases/3/status"]);
  assert.ok(issues.every((p) => p.severity === "warning"));
});

test("lint rejects an unknown status", () => {
  const deal = load();
  deal.rentRoll.leases[1].status = "signed";
  assert.ok(lint(deal).some((p) => p.code === "enum_value_unknown" && p.path === "/rentRoll/leases/1/status"));
});
