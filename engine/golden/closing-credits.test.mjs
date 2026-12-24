// Seller closing credits (creditedAtClosing on freeRent, tenantImprovements, leasingCommissions).
// Fixture: engine/golden/coverage/closing-credits.ore (hand calculation in coverage/check-coverage.mjs).
// This suite pins the behaviours around it, each with its own hand calculation.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModel, computeAll } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = () => JSON.parse(readFileSync(join(here, "coverage", "closing-credits.ore"), "utf8"));

test("credited items leave the hold exactly as if they were deleted, and are reported", () => {
  // Graham's workaround was to delete the credited items. The hold cash flow must equal that, and the
  // deleted amounts must come back as closingCredits: 12,000 + 6,000 free rent, 20,000 TI, 6,000 LC.
  const credited = computeAll(fixture());
  const deleted = fixture();
  delete deleted.rentRoll.leases[0].freeRent;
  delete deleted.rentRoll.leases[0].tenantImprovements;
  delete deleted.rentRoll.leases[0].leasingCommissions;
  deleted.rentRoll.leases[1].freeRent = [{ startDate: "2030-03-01", endDate: "2030-03-31" }];
  const d = computeAll(deleted);
  assert.deepEqual(credited.cashFlows.annual, d.cashFlows.annual);
  assert.equal(credited.directCap.indicatedValue, d.directCap.indicatedValue);
  assert.equal(credited.dcf.indicatedValue, d.dcf.indicatedValue);
  assert.equal(d.closingCredits, undefined);
  assert.equal(credited.closingCredits.total, 44000);
});

test("without the flags the same items hit the hold and nothing is reported", () => {
  // Unflagged: A free rent 12,000; B 50% in Jan, Feb, Apr = 3 x 2,000 = 6,000, and March 100% = 4,000.
  // Year 1 scheduled rent = 116,000 - 12,000 (A) - 6,000 (B, Jan/Feb/Apr at 50%) = 98,000;
  // free rent -(12,000 + 6,000 + 4,000) = -22,000; NOI = 98,000 - 40,000 = 58,000;
  // TI 20,000 + 10,000 = 30,000 and LC 6,000 + 3,000 = 9,000, so cash flow = 58,000 - 39,000 = 19,000.
  const deal = fixture();
  for (const l of deal.rentRoll.leases) {
    for (const f of l.freeRent ?? []) delete f.creditedAtClosing;
    if (l.tenantImprovements) delete l.tenantImprovements.creditedAtClosing;
    if (l.leasingCommissions) delete l.leasingCommissions.creditedAtClosing;
  }
  const r = computeAll(deal);
  assert.equal(r.closingCredits, undefined);
  const y1 = r.cashFlows.annual[0];
  assert.equal(y1.scheduledBaseRent, 98000);
  assert.equal(y1.freeRent, -22000);
  assert.equal(y1.noi, 58000);
  assert.equal(y1.tiCosts, -30000);
  assert.equal(y1.lcCosts, -9000);
  assert.equal(y1.cashFlow, 19000);
});

test("a credited abatement still abates reimbursements: the credit covers base rent only", () => {
  // One NNN lease, 10,000 SF at 100% share, rent 10,000/mo, recoverable expenses 120,000/yr (10,000/mo),
  // Jan-Mar 2030 free rent creditedAtClosing with abatesReimbursements.
  // Credit = 3 x 10,000 = 30,000 (base rent). Hold: rent 120,000 in full; recoveries 9 x 10,000 = 90,000
  // (three months abated, not credited); NOI = 120,000 + 90,000 - 120,000 = 90,000.
  const deal = fixture();
  deal.rentRoll.leases = [{
    leaseId: "N", tenant: { name: "Tenant N" }, leasedSF: 10000,
    commencementDate: "2029-01-01", expirationDate: "2049-12-31",
    baseRent: { unit: "total_per_month", schedule: [{ startDate: "2029-01-01", amount: 10000 }] },
    escalation: { type: "none" }, reimbursement: { structure: "nnn", proRataSharePercent: 100 },
    freeRent: [{ startDate: "2030-01-01", endDate: "2030-03-31", abatesReimbursements: true, creditedAtClosing: true }],
  }];
  deal.expenses.items = [{ expenseId: "E", name: "Opex", category: "cam", amount: 120000, amountUnit: "total_per_year", recoverable: true }];
  const r = computeAll(deal);
  assert.equal(r.closingCredits.freeRent, 30000);
  const y1 = r.cashFlows.annual[0];
  assert.equal(y1.scheduledBaseRent, 120000);
  assert.equal(y1.expenseRecoveries, 90000);
  assert.equal(y1.noi, 90000);
});

test("a percent-of-rent LC can be credited and leaves the hold", () => {
  // LC percentOfTotalRent credited: 5% of the rent over the term. One lease, 1,000/mo, 2030-01 to 2030-12:
  // 12 x 1,000 = 12,000 x 5% = 600. Funded Feb 2030; credited, so year-1 LC cost is 0.
  const deal = fixture();
  deal.rentRoll.leases = [{
    leaseId: "P", tenant: { name: "Tenant P" }, leasedSF: 1000,
    commencementDate: "2030-01-01", expirationDate: "2030-12-31",
    baseRent: { unit: "total_per_month", schedule: [{ startDate: "2030-01-01", amount: 1000 }] },
    escalation: { type: "none" }, reimbursement: { structure: "gross" },
    leasingCommissions: { percentOfTotalRent: 5, fundingDate: "2030-02-01", creditedAtClosing: true },
  }];
  const r = computeAll(deal);
  assert.equal(r.closingCredits.leasingCommissions, 600);
  assert.equal(r.closingCredits.total, 600);
  assert.ok(r.cashFlows.annual[0].lcCosts === 0); // -0 === 0
});

const oneLease = (extra) => {
  const deal = fixture();
  deal.rentRoll.leases = [{
    leaseId: "Q", tenant: { name: "Tenant Q" }, leasedSF: 1000,
    commencementDate: "2029-01-01", expirationDate: "2049-12-31",
    baseRent: { unit: "total_per_month", schedule: [{ startDate: "2029-01-01", amount: 10000 }] },
    escalation: { type: "none" }, reimbursement: { structure: "gross" }, ...extra,
  }];
  return deal;
};

test("overlapping abatements multiply: a credited 50% over a buyer-borne 50% in the same month", () => {
  // Rent 10,000 in Jan 2030. The buyer bears 50%, so it collects 10,000 x 0.5 = 5,000. Both periods
  // together leave 0.5 x 0.5 = 0.25 of the rent, so the credit is 10,000 x (0.5 - 0.25) = 2,500.
  // (An additive rule, 1 - 0.5 - 0.5 = 0, would credit 5,000.)
  const r = computeAll(oneLease({ freeRent: [
    { startDate: "2030-01-01", endDate: "2030-01-31", percentAbated: 50, creditedAtClosing: true },
    { startDate: "2030-01-01", endDate: "2030-01-31", percentAbated: 50 },
  ] }));
  assert.equal(r.closingCredits.freeRent, 2500);
  const y1 = r.cashFlows.annual[0];
  assert.equal(y1.freeRent, -5000);
  assert.equal(y1.scheduledBaseRent, 115000); // 11 x 10,000 + 5,000
});

test("a TI funded beyond the modelled horizon is neither charged nor credited", () => {
  // Hold 5 years, so the horizon is max(60 + 36, 48) = 96 months from 2030-01; 2040-01 is month 120.
  const r = computeAll(oneLease({ tenantImprovements: { totalAmount: 50000, fundingDate: "2040-01-01", creditedAtClosing: true } }));
  assert.equal(r.closingCredits, undefined);
});

test("an LC funded beyond the modelled horizon is neither charged nor credited", () => {
  const r = computeAll(oneLease({ leasingCommissions: { totalAmount: 7000, fundingDate: "2040-01-01", creditedAtClosing: true } }));
  assert.equal(r.closingCredits, undefined);
});

test("a seller credit restores base rent but leaves abated recoveries and their gross-up at zero", () => {
  const deal = JSON.parse(readFileSync(join(here, "../../excel/fixtures/stress-credited-gross-up.ore"), "utf8"));
  const model = buildModel(deal, 12, { add() {} });
  // $2,000 of monthly variable expense at 60% occupancy: $1,200 of base recovery plus $600 to the 90% target.
  assert.deepEqual(model.recoveries.slice(0, 3), [1800, 0, 1800]);
  assert.equal(model.sched[1], 19000);
  assert.equal(computeAll(deal).closingCredits.freeRent, 19000);
  deal.rentRoll.leases[0].freeRent[0].abatesReimbursements = false;
  assert.equal(buildModel(deal, 12, { add() {} }).recoveries[1], 1800);
});
