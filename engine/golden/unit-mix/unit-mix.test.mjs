// Hand-computed checks for the unit-mix rules. Base deck: 100 units, in-place 900,
// market 1,000, no growth, no expenses. Gross potential rent is 1,200,000 a year; the
// 10,000 a month loss to lease burns off over 12 months and totals 65,000.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computeAll, computePortfolio } from "../../dist/index.js";

const unit = (o = {}) => ({ unitTypeId: "a", name: "A", unitCount: 100, occupiedUnits: 100, averageUnitSF: 900,
  inPlaceRentPerUnitPerMonth: 900, marketRentPerUnitPerMonth: 1000, ...o });
const deal = ({ mix = [unit()], ma = {}, valuation = {}, rentRoll = {}, growth = 0, sf = 90000 } = {}) => ({
  formatVersion: "0.1.0",
  property: { name: "x", propertyType: "multifamily", address: { street1: "1 Test Way", city: "c", state: "CA", postalCode: "90000" }, physical: { buildingSF: sf } },
  rentRoll: { asOfDate: "2026-01-01", unitMix: mix, ...rentRoll },
  expenses: { items: [] },
  marketAssumptions: { growth: { marketRent: growth, expenses: 0 }, ...ma },
  valuation: { analysisStartDate: "2026-01-01", methods: ["dcf"], dcf: { holdPeriodYears: 5, discountRatePercent: 8, terminalValue: { method: "direct_cap", capRatePercent: 6 } }, ...valuation },
});
const year = (out, n = 1) => out.cashFlows.annual[n - 1];
const codes = (out) => out.warnings.map((w) => w.code);

test("vacant units earn rent, and the file is told when general vacancy does not cover them", () => {
  const at = (gv) => computeAll(deal({ mix: [unit({ occupiedUnits: 90 })], ma: { generalVacancyPercent: gv } }));
  assert.equal(year(at(0)).effectiveGrossRevenue, 1135000);
  assert.ok(codes(at(0)).includes("unit_mix_vacancy_uncovered"));
  assert.match(at(5).warnings.find((w) => w.code === "unit_mix_vacancy_uncovered").message, /physical vacancy 10%.*is 5%/);
  assert.equal(year(at(10)).effectiveGrossRevenue, 1021500); // 1,135,000 less 10% of 1,135,000
  assert.ok(!codes(at(10)).includes("unit_mix_vacancy_uncovered"));
});

for (const rentRestriction of ["affordable", "rent_controlled"]) {
  test(`${rentRestriction} units stay at in-place rent, grown on the market curve`, () => {
    const out = computeAll(deal({ growth: 10, mix: [unit({ inPlaceRentPerUnitPerMonth: 500, rentRestriction })],
      valuation: { directCap: { noiBasis: "stabilized_at_market", capRatePercent: 6 } } }));
    assert.equal(year(out, 1).effectiveGrossRevenue, 600000);
    assert.equal(year(out, 2).effectiveGrossRevenue, 660000);
    assert.equal(out.directCap.basisNOI, 600000);
    assert.ok(codes(out).includes("unit_mix_rent_restricted"));
  });
}

test("concessions and non-revenue units add to general vacancy", () => {
  const out = computeAll(deal({ ma: { generalVacancyPercent: 5, unitMixAssumptions: { lossToLeaseBurnOffMonths: 0, concessionsPercent: 2, nonRevenueUnitsPercent: 1 } } }));
  assert.equal(year(out).effectiveGrossRevenue, 1104000); // 1,200,000 x (1 - .02 - .01 - .05)
});

test("vacant commercial space does not offset the allowance on the units", () => {
  const profile = { marketRent: { amount: 1, unit: "per_sf_per_month" }, termMonths: 60, downtimeMonths: 12, renewalProbabilityPercent: 0 };
  const out = computeAll(deal({ sf: 110000, rentRoll: { leases: [], vacantSuites: [{ sf: 20000 }] },
    ma: { generalVacancyPercent: 10, leasingProfiles: { retail: profile }, unitMixAssumptions: { lossToLeaseBurnOffMonths: 0 } } }));
  assert.equal(year(out).generalVacancy, -120000);        // units only; retail downtime absorbs its own 24,000
  assert.equal(year(out).effectiveGrossRevenue, 1080000);
});

test("near-term downtime adjustment leaves unit-mix deductions alone", () => {
  const out = computeAll(deal({ ma: { unitMixAssumptions: { concessionsPercent: 2 } },
    valuation: { directCap: { noiBasis: "year1", capRatePercent: 6, nearTermAdjustments: { periodMonths: 12 } } } }));
  assert.deepEqual(out.directCap.adjustmentsApplied, []);
});

test("missing averageUnitSF: occupancy by units, no per-SF in-place rent, a warning", () => {
  const out = computeAll(deal({ mix: [unit({ averageUnitSF: undefined, occupiedUnits: 90 })] }));
  assert.equal(out.occupancy.occupancyPercent, 90);
  assert.equal(out.rent.inPlaceWARentPerSFPerMonth, null);
  assert.equal(out.rent.inPlaceVsMarketPercent, null);
  assert.ok(codes(out).includes("unit_mix_sf_missing"));
});

test("purchase price per unit", () => {
  assert.equal(computeAll(deal({ valuation: { purchasePrice: 15000000 } })).unitMetrics.purchasePricePerUnit, 150000);
});

test("leasingProfiles is required unless the file is unit-mix only", () => {
  const ajv = new Ajv2020();
  addFormats(ajv);
  const dir = new URL("../../../spec/schema/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".schema.json"))) ajv.addSchema(JSON.parse(readFileSync(new URL(f, dir), "utf8")));
  const valid = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
  const clean = (rentRoll) => JSON.parse(JSON.stringify({ ...deal({ rentRoll }), expenses: undefined }));
  assert.equal(valid(clean({})), true);
  assert.equal(valid(clean({ leases: [] })), true);
  assert.equal(valid(clean({ vacantSuites: [{ sf: 100 }] })), false);
  const leaseOnly = JSON.parse(readFileSync(new URL("../../../examples/single-tenant-nnn.ore", import.meta.url), "utf8"));
  delete leaseOnly.marketAssumptions.leasingProfiles;
  assert.equal(valid(leaseOnly), false);
});

for (const [label, o] of [["no occupied units", { occupiedUnits: 0 }], ["occupied units but no in-place rent", {}]]) {
  test(`restricted type with ${label} is priced at market, with a warning`, () => {
    const out = computeAll(deal({ mix: [unit({ rentRestriction: "affordable", inPlaceRentPerUnitPerMonth: 0, ...o })],
      ma: { generalVacancyPercent: 10 }, valuation: { directCap: { noiBasis: "stabilized_at_market", capRatePercent: 6 } } }));
    assert.equal(year(out).effectiveGrossRevenue, 1080000); // 1,200,000 less 10%
    assert.equal(out.directCap.basisNOI, 1080000);
    assert.equal(out.unitMetrics.lossToLeasePercent, 0);
    assert.ok(codes(out).includes("unit_mix_restricted_no_rent"));
    assert.ok(!codes(out).includes("unit_mix_rent_restricted"));
  });
}

test("allowances on restricted units are charged on held rent, so revenue stays positive", () => {
  const at = (ma) => computeAll(deal({ mix: [unit({ inPlaceRentPerUnitPerMonth: 400, rentRestriction: "affordable" })], ma,
    valuation: { directCap: { noiBasis: "stabilized_at_market", capRatePercent: 6 } } }));
  const half = at({ generalVacancyPercent: 50 });
  assert.equal(year(half).generalVacancy, -240000);       // 50% of 480,000 held rent
  assert.equal(year(half).effectiveGrossRevenue, 240000);
  assert.equal(half.directCap.basisNOI, 240000);
  const stacked = at({ generalVacancyPercent: 10, creditLossPercent: 10, unitMixAssumptions: { concessionsPercent: 50 } });
  assert.equal(year(stacked).effectiveGrossRevenue, 172800); // 480,000 x (1 - .5 - .1) x (1 - .1)
  assert.equal(stacked.directCap.basisNOI, 172800);
});

test("portfolio occupancy without unit SF agrees with the one deal, or is left out", () => {
  const noSF = deal({ mix: [unit({ averageUnitSF: undefined, occupiedUnits: 95 })] });
  const run = (...d) => computePortfolio(d.map((x, i) => ({ label: `d${i}`, deal: x }))).totals.occupancyPercent;
  assert.equal(run(noSF), 95);
  assert.equal(run(noSF, deal()), null);
  assert.equal(run(deal(), deal()), 100);
});
