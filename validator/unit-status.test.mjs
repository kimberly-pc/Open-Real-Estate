// Unit status (issue 72): behaviour the goldens do not cover.
//   node --test validator/unit-status.test.mjs   (after `npm run build`)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll, computePortfolio, rentRollView } from "../engine/dist/index.js";

const load = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
const example = () => load("../examples/unit-status-multifamily.ore");
const allNonRevenue = () => load("../excel/fixtures/stress-all-non-revenue.ore");
const clone = (v) => JSON.parse(JSON.stringify(v));

/** Fail on NaN or Infinity anywhere. Checked before JSON, which would write them as null. */
function assertFinite(value, path = "out") {
  if (typeof value === "number") assert.ok(Number.isFinite(value), `${path} is ${value}`);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) assertFinite(v, `${path}.${k}`);
}

test("editing a deal in place and recomputing sees the edit", () => {
  const deal = example();
  const before = computeAll(deal);

  deal.rentRoll.leases.splice(0, 3);
  const afterRemoval = computeAll(deal);
  assert.equal(rentRollView(deal).leases.length, before.occupancy.units.occupied - 3);
  assert.notEqual(afterRemoval.noi.year1NOI, before.noi.year1NOI);
  assert.deepEqual(afterRemoval, computeAll(clone(deal)));

  deal.rentRoll.leases[0].status = "down";
  const afterStatus = computeAll(deal);
  assert.equal(afterStatus.occupancy.units.nonRevenue, afterRemoval.occupancy.units.nonRevenue + 1);
  assert.deepEqual(afterStatus, computeAll(clone(deal)));
});

test("a building with no rentable unit computes with blanks, not NaN", () => {
  const deal = allNonRevenue();
  const out = computeAll(deal);
  assertFinite(out);
  assert.equal(out.occupancy.nonRevenueSF, deal.property.physical.buildingSF);
  assert.equal(out.occupancy.occupancyPercent, null);
  assert.equal(out.occupancy.units.occupancyPercent, null);
  assert.equal(out.rent.marketRentPerSFPerMonth, null);
  assert.equal(out.rent.inPlaceAnnualBaseRent, 0);
  assert.equal(out.noiBridgeYear1.scheduledBaseRent, 0);
  assert.equal(out.noiBridgeYear1.expenseRecoveries, 0);
  assert.equal(out.noiBridgeYear1.noi, -60000); // the fixed expenses, nothing else
  assert.equal(out.noi.stabilizedAtMarketNOI, -60000); // no market rent for non-revenue area
});

test("non-revenue area above building SF gives no negative occupancy or rent", () => {
  const deal = example();
  deal.rentRoll.vacantSuites[0].sf = deal.property.physical.buildingSF * 2;
  const out = computeAll(deal);
  assertFinite(out);
  assert.equal(out.occupancy.occupancyPercent, null);
  assert.equal(out.rent.marketRentPerSFPerMonth, null);
  assert.ok(out.warnings.some((w) => w.code === "sf_mismatch"));
});

test("an empty rent roll computes without NaN", () => {
  const deal = example();
  deal.rentRoll.leases = [];
  delete deal.rentRoll.vacantSuites;
  assertFinite(computeAll(deal));
});

test("two rows with the same leaseId are two units", () => {
  const deal = example();
  deal.rentRoll.leases[1].leaseId = deal.rentRoll.leases[0].leaseId;
  assert.deepEqual(computeAll(deal).occupancy, computeAll(example()).occupancy);
});

test("portfolio totals leave out a building with no rentable unit", () => {
  const alone = computePortfolio([{ label: "down", deal: allNonRevenue() }]);
  assertFinite(alone);
  assert.equal(alone.totals.occupancyPercent, null);
  assert.equal(alone.totals.marketWARentPerSFPerMonth, null);

  const other = computePortfolio([{ label: "up", deal: example() }]).totals;
  const both = computePortfolio([{ label: "up", deal: example() }, { label: "down", deal: allNonRevenue() }]).totals;
  assert.equal(both.occupancyPercent, other.occupancyPercent);
  assert.equal(both.marketWARentPerSFPerMonth, other.marketWARentPerSFPerMonth);
});
