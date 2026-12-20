import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { computeAll } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const baseDeal = () => JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));

test("chained fixed renewal options (renewalCount: 2, p = 100%) apply both option terms", () => {
  const deal1 = baseDeal();
  deal1.marketAssumptions.leasingProfiles[Object.keys(deal1.marketAssumptions.leasingProfiles)[0]].renewalProbabilityPercent = 100;
  deal1.valuation.dcf.holdPeriodYears = 15;
  delete deal1.valuation.dcf.holdPeriodMonths;
  const opt1 = deal1.rentRoll.leases[0].options[0];
  opt1.rentBasis = "fixed";
  opt1.fixedRent = 1.0;
  opt1.renewalTermMonths = 60;
  opt1.renewalCount = 1;

  const deal2 = structuredClone(deal1);
  deal2.rentRoll.leases[0].options[0].renewalCount = 2;

  const r1 = computeAll(deal1);
  const r2 = computeAll(deal2);

  assert.equal(
    r2.warnings.some((w) => w.code === "renewal_option_multiple"),
    false,
    "renewal_option_multiple should no longer be emitted",
  );

  // During the first renewal term, both runs match.
  // Once the second option kicks in (years 10-14), fixed $1.00/SF/mo is strictly below market.
  const y12_1 = r1.cashFlows.annual[11].scheduledBaseRent;
  const y12_2 = r2.cashFlows.annual[11].scheduledBaseRent;
  assert.ok(y12_2 < y12_1, `Expected chained fixed renewal Y12 rent (${y12_2}) < market revert (${y12_1})`);
});

test("chained renewal options (p = 50%) blend option 2 at probability p^2", () => {
  const deal = baseDeal();
  const profKey = Object.keys(deal.marketAssumptions.leasingProfiles)[0];
  deal.marketAssumptions.leasingProfiles[profKey].renewalProbabilityPercent = 50;
  deal.valuation.dcf.holdPeriodYears = 15;
  delete deal.valuation.dcf.holdPeriodMonths;
  const opt = deal.rentRoll.leases[0].options[0];
  opt.rentBasis = "fixed";
  opt.fixedRent = 1.0;
  opt.renewalTermMonths = 60;
  opt.renewalCount = 2;

  const r = computeAll(deal);
  const deal1 = structuredClone(deal);
  deal1.rentRoll.leases[0].options[0].renewalCount = 1;
  const r1 = computeAll(deal1);

  assert.ok(
    r.cashFlows.annual[11].scheduledBaseRent < r1.cashFlows.annual[11].scheduledBaseRent,
    "Expected p^2 option-2 blend to reduce Y12 scheduled rent vs renewalCount: 1",
  );
});

test("chained percent_of_market renewal options price option 2 against market at its own exercise date", () => {
  const deal = baseDeal();
  const profKey = Object.keys(deal.marketAssumptions.leasingProfiles)[0];
  deal.marketAssumptions.leasingProfiles[profKey].renewalProbabilityPercent = 100;
  deal.marketAssumptions.leasingProfiles[profKey].renewalRentPercentOfMarket = 100;
  deal.marketAssumptions.growth.marketRent = 4;
  deal.valuation.dcf.holdPeriodYears = 15;
  delete deal.valuation.dcf.holdPeriodMonths;
  const opt = deal.rentRoll.leases[0].options[0];
  opt.rentBasis = "percent_of_market";
  delete opt.fixedRent;
  opt.percentOfMarket = 90;
  opt.renewalTermMonths = 60;
  opt.renewalCount = 2;

  const deal1 = structuredClone(deal);
  deal1.rentRoll.leases[0].options[0].renewalCount = 1;

  const r = computeAll(deal);
  const r1 = computeAll(deal1);

  assert.ok(
    r.cashFlows.annual[11].scheduledBaseRent < r1.cashFlows.annual[11].scheduledBaseRent,
    "Expected 90%-of-market option 2 to sit below 100%-of-market rollover",
  );
});

test("out-of-the-money chained option caps at market at each exercise date", () => {
  const deal = baseDeal();
  const profKey = Object.keys(deal.marketAssumptions.leasingProfiles)[0];
  deal.marketAssumptions.leasingProfiles[profKey].renewalProbabilityPercent = 100;
  deal.marketAssumptions.leasingProfiles[profKey].renewalRentPercentOfMarket = 100;
  deal.valuation.dcf.holdPeriodYears = 15;
  delete deal.valuation.dcf.holdPeriodMonths;
  const opt = deal.rentRoll.leases[0].options[0];
  opt.rentBasis = "percent_of_market";
  delete opt.fixedRent;
  opt.percentOfMarket = 150; // far above market at every exercise date
  opt.renewalTermMonths = 60;
  opt.renewalCount = 2;

  const dealMkt = structuredClone(deal);
  dealMkt.rentRoll.leases[0].options[0].rentBasis = "market";
  delete dealMkt.rentRoll.leases[0].options[0].percentOfMarket;

  const r = computeAll(deal);
  const rMkt = computeAll(dealMkt);

  assert.equal(r.cashFlows.annual[11].scheduledBaseRent, rMkt.cashFlows.annual[11].scheduledBaseRent);
});
