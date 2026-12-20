// Recovery pools (N8, #130): each pool has its own denominator and each lease its own share of it.
// Base deal: three NNN leases, no vacancy, no growth, no fee. Rent is irrelevant here; the
// assertions are on year-1 expense recoveries, worked by hand below.
//
//   Building A 60,000 SF, building B 40,000 SF; property 100,000 SF.
//   Pools   TAX  areaSF 100,000, whole property         annual recoverable  100,000
//           CAM  areaSF  60,000, building A only        annual recoverable   60,000
//   Unpooled insurance                                  annual recoverable   20,000 (proRata share = SF / 100,000)
//   L1  building A, 30,000 SF, shares {TAX: 25}
//   L2  building A, 30,000 SF, no shares
//   L3  building B, 40,000 SF, no shares
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll, buildModel, lint } from "../dist/index.js";

const base = JSON.parse(readFileSync(new URL("./fee-basis/fee-basis.ore", import.meta.url), "utf8"));

function lease(id, buildingId, sf, reimbursement) {
  return {
    leaseId: id, tenant: { name: id }, buildingId, suite: id, spaceType: "unit", leasedSF: sf,
    commencementDate: "2029-01-01", expirationDate: "2049-12-31",
    baseRent: { unit: "total_per_month", schedule: [{ startDate: "2029-01-01", amount: 10000 }] },
    escalation: { type: "none" },
    reimbursement: { structure: "nnn", ...reimbursement },
  };
}

function deal({ pooled = true } = {}) {
  const d = JSON.parse(JSON.stringify(base));
  d.property.physical = { buildingSF: 100000 };
  d.property.buildings = [
    { buildingId: "A", name: "Building A", buildingSF: 60000 },
    { buildingId: "B", name: "Building B", buildingSF: 40000 },
  ];
  d.marketAssumptions.generalVacancyPercent = 0;
  d.marketAssumptions.leasingProfiles.unit.reimbursementStructure = "nnn";
  d.rentRoll.leases = [lease("L1", "A", 30000, { shares: { TAX: 25 } }), lease("L2", "A", 30000, {}), lease("L3", "B", 40000, {})];
  if (!pooled) d.rentRoll.leases[0].reimbursement = { structure: "nnn" };
  if (pooled) {
    d.property.recoveryPools = [
      { poolId: "TAX", areaSF: 100000 },
      { poolId: "CAM", areaSF: 60000, buildings: ["A"] },
    ];
  }
  d.expenses.items = [
    { expenseId: "E-TAX", name: "Taxes", category: "real_estate_taxes", amount: 100000, amountUnit: "total_per_year", recoverable: true, ...(pooled ? { poolId: "TAX" } : {}) },
    { expenseId: "E-CAM", name: "Common area", category: "cam", amount: 60000, amountUnit: "total_per_year", recoverable: true, ...(pooled ? { poolId: "CAM" } : {}) },
    { expenseId: "E-INS", name: "Insurance", category: "insurance", amount: 20000, amountUnit: "total_per_year", recoverable: true },
  ];
  return d;
}

const recov = (d) => Math.round(computeAll(d).noiBridgeYear1.expenseRecoveries);

test("each lease recovers its own share of each pool", () => {
  const out = computeAll(deal());
  // L1: TAX 25% x 100,000 = 25,000; CAM default 30,000 / 60,000 = 50% x 60,000 = 30,000; insurance 30% x 20,000 = 6,000 -> 61,000
  // L2: TAX 30,000 / 100,000 = 30% = 30,000; CAM 30,000; insurance 6,000 -> 66,000
  // L3: TAX 40,000; CAM 0 (building B is not in the pool); insurance 40% x 20,000 = 8,000 -> 48,000
  assert.equal(out.noiBridgeYear1.expenseRecoveries, 175000);
  // Rent 3 x 120,000 = 360,000; expenses 100,000 + 60,000 + 20,000 = 180,000
  assert.equal(out.noiBridgeYear1.operatingExpenses, -180000);
  assert.equal(out.noiBridgeYear1.noi, 355000); // 360,000 + 175,000 - 180,000
});

test("a pool whose areaSF differs from the building changes the recovery (the point of a pool)", () => {
  // Same leases and expenses with no pools: SF shares 30% / 30% / 40% of all 180,000 = 180,000.
  assert.equal(recov(deal({ pooled: false })), 180000);
  // Pooled: 175,000, because L1 states 25% of taxes (not 30%) and B pays none of the CAM pool.
  assert.equal(recov(deal()), 175000);
});

test("a pool lists parcels through the buildings' parcelApn", () => {
  const d = deal();
  d.property.parcels = [{ apn: "P-1" }, { apn: "P-2" }];
  d.property.buildings[0].parcelApn = "P-1";
  d.property.buildings[1].parcelApn = "P-2";
  d.property.recoveryPools[1] = { poolId: "CAM", areaSF: 60000, parcels: ["P-1"] }; // parcel P-1 = building A
  assert.equal(recov(d), 175000);
});

test("lease exclusions reach pooled items", () => {
  const d = deal();
  d.rentRoll.leases[1].reimbursement.excludedExpenses = ["E-CAM"];
  assert.equal(recov(d), 145000); // 175,000 - L2's 30,000 CAM
});

test("admin fee marks up pooled dollars", () => {
  const d = deal();
  d.rentRoll.leases[2].reimbursement.adminFeePercent = 10;
  assert.equal(recov(d), 179800); // 175,000 + 10% x L3's 48,000 billed
});

test("modified gross: stop compared with the tenant's pooled billing", () => {
  const d = deal();
  d.rentRoll.leases[2].reimbursement = { structure: "mg", expenseStopPerSF: 0.3 };
  // L3 billed 48,000/yr (TAX 40,000 + insurance 8,000); stop 0.30 x 40,000 SF = 12,000/yr -> recovers 36,000
  assert.equal(recov(d), 163000); // 61,000 + 66,000 + 36,000
});

test("a vacant suite leased at market recovers in the pools its building is in", () => {
  const d = deal();
  d.rentRoll.leases[2].leasedSF = 30000; // building B: L3 30,000 SF + V1 10,000 SF
  d.rentRoll.vacantSuites = [{ buildingId: "B", suite: "V1", sf: 10000, spaceType: "unit" }];
  d.marketAssumptions.leasingProfiles.unit.downtimeMonths = 0;
  d.marketAssumptions.leasingProfiles.unit.newTenant = { freeRentMonths: 0 };
  // L3 now 30,000 SF: TAX 30,000 + insurance 6,000 = 36,000, so the three leases recover 61,000 + 66,000 + 36,000 = 163,000.
  // V1 (month 0 start, NNN profile): TAX 10,000 / 100,000 = 10% x 100,000 = 10,000; CAM none (B);
  // insurance (unpooled) 10,000 / 100,000 x 20,000 = 2,000.
  assert.equal(recov(d), 175000); // 163,000 + 12,000
});

test("a defaulted share is disclosed once per pool", () => {
  const w = computeAll(deal()).warnings.filter((x) => x.code === "pool_share_defaulted");
  assert.equal(w.length, 2); // TAX (L2, L3) and CAM (L1, L2, L3)
  assert.match(w.find((x) => x.message.includes('"TAX"')).message, /2 lease\(s\)/);
});

test("a capped lease warns that pooled controllable items are not capped", () => {
  const d = deal();
  d.rentRoll.leases[0].reimbursement.expenseCap = { capPercent: 3 };
  const w = computeAll(d).warnings.filter((x) => x.code === "pool_cap_not_applied");
  assert.equal(w.length, 1); // CAM is controllable and pooled
});

test("a file without pools is unchanged: poolId on an item with no matching pool recovers at the lease share", () => {
  const d = deal({ pooled: false });
  assert.equal(recov(d), 180000);
  assert.ok(lint(d).every((p) => p.severity !== "error"));
  assert.equal(computeAll(d).warnings.some((x) => x.code.startsWith("pool_")), false);
});

test("buildModel recoveries follow the pools month by month", () => {
  const m = buildModel(deal(), 12, { add() {}, list: [] });
  assert.equal(Math.round(m.recoveries[0] * 12), 175000);
});

test("gross-up and monthly growth follow the pool share after exclusions, with admin markup", () => {
  const d = deal();
  d.rentRoll.leases = [d.rentRoll.leases[0]];
  d.marketAssumptions.growthCompounding = "monthly";
  d.marketAssumptions.growth.expenses = 12;
  d.expenses.grossUpOccupancyPercent = 90;
  for (const item of d.expenses.items) item.variable = true;
  Object.assign(d.rentRoll.leases[0].reimbursement, { excludedExpenses: ["E-CAM"], adminFeePercent: 10 });
  const m = buildModel(d, 12, { add() {}, list: [] });
  // 30% occupied, TAX stated 25%, CAM excluded, insurance at the 30% building share.
  const monthly = (100000 * 0.25 + 20000 * 0.30) / 12 * (90 / 30) * 1.1;
  assert.ok(Math.abs(m.recoveries[0] - monthly) < 1e-6);
  assert.ok(Math.abs(m.recoveries[6] - monthly * Math.sqrt(1.12)) < 1e-6);
});
