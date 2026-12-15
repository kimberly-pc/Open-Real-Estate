// Ground-rent (property.groundLease) hand-checked cases, built on the single-tenant example.
// 240,000 a year stepping 10% every 60 months, reset to 330,000 at month 60 (2031-06-01 from a
// 2026-06-01 start): monthly 20,000 for months 0-59, then 27,500 (the reset restarts the count).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const load = () => JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));
const run = (deal) => computeAll(deal);

test("a lessee's ground rent is a separate negative line and lowers NOI by exactly that amount", () => {
  const base = run(load());
  const d = load();
  d.property.groundLease = { position: "lessee", amount: 240000, amountUnit: "total_per_year" };
  const r = run(d);
  assert.equal(r.noiBridgeYear1.groundRent, -240000);
  assert.equal(r.noiBridgeYear1.noi, base.noiBridgeYear1.noi - 240000);
  assert.equal(base.noiBridgeYear1.groundRent, undefined);
  assert.equal(r.noiBridgeYear1.effectiveGrossRevenue, base.noiBridgeYear1.effectiveGrossRevenue);
});

test("a lessor receives it, and a reset restarts the escalation count", () => {
  const base = run(load());
  const d = load();
  d.property.groundLease = {
    position: "lessor", amount: 240000, amountUnit: "total_per_year",
    escalation: { type: "fixed_percent", rate: 10, frequencyMonths: 60 },
    resets: [{ effectiveDate: "2031-06-01", amount: 330000, amountUnit: "total_per_year" }],
  };
  const r = run(d);
  assert.equal(r.noiBridgeYear1.groundRent, 240000);
  assert.equal(r.noiBridgeYear1.noi, base.noiBridgeYear1.noi + 240000);
  const rows = r.cashFlows.annual;
  assert.equal(rows[4].groundRent, 240000); // months 48-59 still 20,000 a month
  assert.equal(rows[5].groundRent, 330000); // months 60-71 at 27,500
  assert.equal(rows[9].groundRent, 330000); // the next step would fall at month 120, past the hold
  assert.equal(rows[9].noi - base.cashFlows.annual[9].noi, 330000);
});

test("without a reset the escalation steps at month 60", () => {
  const d = load();
  d.property.groundLease = { position: "lessee", amount: 240000, amountUnit: "total_per_year", escalation: { type: "fixed_percent", rate: 10, frequencyMonths: 60 } };
  const r = run(d);
  assert.equal(r.cashFlows.annual[4].groundRent, -240000);
  assert.equal(r.cashFlows.annual[5].groundRent, -264000);
});

test("a lessor's rent stops after the month containing the term end, with a reversion warning", () => {
  const d = load();
  d.property.groundLease = { position: "lessor", amount: 120000, amountUnit: "total_per_year", termEndsOn: "2028-05-31" };
  const r = run(d);
  assert.equal(r.cashFlows.annual[1].groundRent, 120000); // months 12-23, term ends after month 23
  assert.equal(r.cashFlows.annual[2].groundRent, 0);
  assert.ok(r.warnings.some((w) => w.code === "ground_lease_reversion_not_modeled"));
});

test("a lessee whose term ends inside the hold is warned", () => {
  const d = load();
  d.property.groundLease = { position: "lessee", amount: 120000, amountUnit: "total_per_year", termEndsOn: "2030-05-31" };
  assert.ok(run(d).warnings.some((w) => w.code === "ground_lease_term_ends_in_hold"));
  d.property.groundLease.termEndsOn = "2040-05-31";
  assert.ok(run(d).warnings.some((w) => w.code === "ground_lease_remaining_term"));
});
