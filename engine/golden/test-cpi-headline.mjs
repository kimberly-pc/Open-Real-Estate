// CPI steps that are already running at month 0 must reach the headline
// figures: in-place rent, the rent weights behind WALT and roll-over share,
// and a portfolio's expiring rent. Run:  node --test engine/golden/test-cpi-headline.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { computeAll, computePortfolio } from "../dist/index.js";

const example = () => JSON.parse(readFileSync(new URL("../../examples/single-tenant-nnn.ore", import.meta.url), "utf8"));
const SF = 45120;
const BASE = 1.42; // $/SF/month, last schedule step 2023-09-01; analysis starts 2026-06-01 (33 months later)

function cpiDeal({ cpi = 10, floor, cap, startDate = "2023-09-01" } = {}) {
  const d = example();
  const lease = d.rentRoll.leases[0];
  lease.baseRent.schedule[0].startDate = startDate;
  lease.escalation = { type: "cpi", frequencyMonths: 12 };
  if (floor != null) lease.escalation.cpiFloorPercent = floor;
  if (cap != null) lease.escalation.cpiCapPercent = cap;
  if (cpi == null) delete d.marketAssumptions.growth.cpi;
  else d.marketAssumptions.growth.cpi = cpi;
  return d;
}
const annual = (psf) => Math.round(psf * SF * 12);
const codes = (out) => out.warnings.map((w) => w.code);

test("in-place rent carries the CPI steps already running at month 0", () => {
  const out = computeAll(cpiDeal());
  // 33 months since the last step: two annual CPI steps at 10%
  assert.equal(out.rent.inPlaceAnnualBaseRent, annual(BASE * 1.1 ** 2));
  assert.equal(out.rent.inPlaceWARentPerSFPerMonth, Math.round(BASE * 1.1 ** 2 * 100) / 100);
  assert.ok(!codes(out).includes("cpi_assumption_missing"));
});

test("the headline applies the lease's CPI floor and cap", () => {
  assert.equal(computeAll(cpiDeal({ cap: 5 })).rent.inPlaceAnnualBaseRent, annual(BASE * 1.05 ** 2));
  assert.equal(computeAll(cpiDeal({ cpi: 2, floor: 4 })).rent.inPlaceAnnualBaseRent, annual(BASE * 1.04 ** 2));
});

test("a lease still inside its first CPI step is unchanged", () => {
  const out = computeAll(cpiDeal({ startDate: "2025-09-01" }));
  assert.equal(out.rent.inPlaceAnnualBaseRent, annual(BASE));
});

test("with no growth.cpi the headline assumes 0% and says so", () => {
  const out = computeAll(cpiDeal({ cpi: null }));
  assert.equal(out.rent.inPlaceAnnualBaseRent, annual(BASE));
  assert.ok(codes(out).includes("cpi_assumption_missing"));
});

test("WALT and roll-over weights use the CPI rent", () => {
  // Two same-size leases: A escalates on CPI, B is flat. Different expirations.
  const mk = (expA, expB) => {
    const d = cpiDeal();
    const a = d.rentRoll.leases[0];
    a.expirationDate = expA;
    const b = JSON.parse(JSON.stringify(a));
    b.leaseId = "L-002";
    b.expirationDate = expB;
    b.escalation = { type: "none" };
    d.rentRoll.leases.push(b);
    return d;
  };
  const alone = (exp) => {
    const d = cpiDeal();
    d.rentRoll.leases[0].expirationDate = exp;
    return computeAll(d).leaseMetrics.waltYearsBySF; // one lease: its remaining years
  };
  const ra = alone("2027-05-31"), rb = alone("2029-05-31");
  const rentA = BASE * 1.1 ** 2, rentB = BASE;
  const want = (ra * rentA + rb * rentB) / (rentA + rentB);
  const got = computeAll(mk("2027-05-31", "2029-05-31")).leaseMetrics.waltYearsByRent;
  assert.ok(Math.abs(got - want) < 0.011, `WALT by rent ${got}, expected ${want}`);
  // A rolls inside 12 months here; its share of rent is its CPI-lifted share
  const roll = computeAll(mk("2026-12-31", "2029-05-31")).leaseMetrics.rollNext12ByRentPercent;
  assert.ok(Math.abs(roll - (100 * rentA) / (rentA + rentB)) < 0.011, `roll share ${roll}`);
});

test("a portfolio's expiring rent is the rent at expiry, CPI steps included", () => {
  const out = computePortfolio([{ label: "cpi", deal: cpiDeal() }]);
  // lease ends 2028-08-31: 26 months after the start, 59 since the last step, four CPI steps
  const row = out.leaseExpirations.find((r) => r.year === 2028);
  assert.equal(row.expiringAnnualRent, annual(BASE * 1.1 ** 4));
});
