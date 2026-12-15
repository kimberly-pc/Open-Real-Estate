import test from "node:test";
import assert from "node:assert/strict";
import { computeAll, lint } from "../dist/index.js";

// 10,000 SF, market $1.00/SF/mo flat, 3 months downtime, then 2 months free on a
// 60-month NNN lease, TI $5/SF, LC 4% of term rent; taxes $12,000/yr recoverable.
const base = () => ({
  formatVersion: "0.1.0",
  property: { name: "Test", propertyType: "industrial", address: { street1: "1 Test St", city: "Test", state: "CA", postalCode: "90000" }, physical: { buildingSF: 10000 } },
  rentRoll: { asOfDate: "2026-01-01", leases: [] },
  expenses: { items: [{ expenseId: "E-TAX", name: "Taxes", category: "real_estate_taxes", amount: 12000, amountUnit: "total_per_year", recoverable: true }] },
  marketAssumptions: {
    growth: { marketRent: 0, expenses: 0 },
    leasingProfiles: { bay: {
      marketRent: { amount: 1, unit: "per_sf_per_month" }, termMonths: 60, downtimeMonths: 3,
      renewalProbabilityPercent: 75, newTenant: { freeRentMonths: 2, tiPerSF: 5, lcPercentOfRent: 4 },
    } },
  },
  valuation: {
    analysisStartDate: "2026-01-01", methods: ["dcf", "direct_cap"], purchasePrice: 1500000,
    directCap: { capRatePercent: 6, noiBasis: "in_place" },
    dcf: { discountRatePercent: 8, holdPeriodYears: 5, terminalValue: { method: "direct_cap", capRatePercent: 6.5 } },
  },
});

const lease = (expirationDate) => ({
  leaseId: "L-1", tenant: { name: "Gone Tenant" }, leasedSF: 10000, commencementDate: "2020-01-01", expirationDate,
  baseRent: { unit: "per_sf_per_month", schedule: [{ startDate: "2020-01-01", amount: 0.9 }] },
  reimbursement: { structure: "gross" },
  options: [{ type: "renewal", rentBasis: "fixed", fixedRent: 0.5, renewalTermMonths: 60 }],
  freeRent: [{ startDate: "2026-02-01", endDate: "2026-03-31" }],
  tenantImprovements: { totalAmount: 25000 },
  leasingCommissions: { totalAmount: 9000 },
});

const without = ({ warnings, ...rest }) => rest;

test("an expired lease gives the same results as the same space entered as vacant", () => {
  const vacant = base();
  vacant.rentRoll.vacantSuites = [{ sf: 10000 }];
  const expected = computeAll(vacant);
  // by hand, year 1: months 0-2 downtime (NOI -1,000), 3-4 free (recoveries only, NOI 0), 5-11 NOI 10,000
  const y1 = expected.cashFlows.annual[0];
  assert.equal(y1.noi, 67000);
  assert.equal(y1.absorptionVacancy, -30000);
  assert.equal(y1.freeRent, -20000);
  assert.equal(y1.tiCosts, -50000);
  assert.equal(y1.lcCosts, -24000); // 4% x 60 months x 10,000
  assert.equal(y1.cashFlow, -7000);

  for (const date of ["2025-12-31", "2023-05-31"]) {
    const deal = base();
    deal.rentRoll.leases = [lease(date)];
    const out = computeAll(deal);
    assert.deepEqual(without(out), without(expected), date);
    assert.equal(out.occupancy.vacantSF, 10000);
    assert.equal(out.rent.inPlaceAnnualBaseRent, 0);
    assert.equal(out.leaseMetrics.waltYearsByRent, null);
    assert.deepEqual(out.warnings.map((w) => w.code), ["lease_expired_before_start"]);
  }
});

test("a lease expiring on the analysis start is still in place", () => {
  const deal = base();
  deal.rentRoll.leases = [lease("2026-01-01")];
  const out = computeAll(deal);
  assert.equal(out.occupancy.occupiedSF, 10000);
  assert.equal(out.rent.inPlaceAnnualBaseRent, 108000);
  assert.ok(!lint(deal).some((p) => p.code === "lease_expired_before_start"));
});

test("fee simple leases up an expired space too, without renewal probability", () => {
  const vacant = base();
  vacant.valuation.interestAppraised = "fee_simple";
  const deal = structuredClone(vacant);
  vacant.rentRoll.vacantSuites = [{ sf: 10000 }];
  deal.rentRoll.leases = [lease("2025-06-30")];
  assert.deepEqual(computeAll(deal).cashFlows, computeAll(vacant).cashFlows);
});
