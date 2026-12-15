// Hand-computed checks for the unit-mix rules. Base deck: 100 units, in-place 900,
// market 1,000, no growth, no expenses. Gross potential rent is 1,200,000 a year; the
// 10,000 a month loss to lease burns off over 12 months and totals 65,000.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computeAll, computePortfolio, lint } from "../../dist/index.js";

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

// Other income stated per unit. Base deck: 100 units, no growth, rent revenue 1,135,000 in year 1.
const oi = (lines, o = {}) => computeAll(deal({ ...o, rentRoll: { otherIncome: lines } }));

test("per-unit other income: units times amount times take rate", () => {
  // 100 units x $75 x 40% = 3,000 a month = 36,000 a year.
  const out = oi([{ category: "parking", amount: 75, amountUnit: "per_unit_per_month", takeRatePercent: 40 }]);
  assert.equal(year(out).otherIncome, 36000);
  assert.equal(year(out).effectiveGrossRevenue, 1171000);
  // The same line stated per year is the same money.
  const yr = oi([{ category: "parking", amount: 900, amountUnit: "per_unit_per_year", takeRatePercent: 40 }]);
  assert.equal(year(yr).otherIncome, 36000);
});

test("per-occupied-unit other income uses occupied units; unit type filters the count", () => {
  const mix = [unit({ unitTypeId: "a", unitCount: 60, occupiedUnits: 54 }), unit({ unitTypeId: "b", unitCount: 40, occupiedUnits: 36 })];
  // 90 occupied x $10 x 12 = 10,800, not subject to general vacancy.
  const occ = oi([{ category: "fee", amount: 10, amountUnit: "per_occupied_unit_per_month", subjectToGeneralVacancy: false }], { mix });
  assert.equal(year(occ).otherIncome, 10800);
  // Type b only: 40 units x $30 x 25% x 12 = 3,600; its occupied units: 36 x $30 x 12 = 12,960.
  assert.equal(year(oi([{ category: "storage", amount: 30, amountUnit: "per_unit_per_month", unitTypeId: "b", takeRatePercent: 25 }], { mix })).otherIncome, 3600);
  assert.equal(year(oi([{ category: "storage", amount: 30, amountUnit: "per_occupied_unit_per_month", unitTypeId: "b", subjectToGeneralVacancy: false }], { mix })).otherIncome, 12960);
});

test("per-unit other income follows the same vacancy and growth rules as a total line", () => {
  // 36,000 a year subject to 10% general vacancy: 1,135,000 + 36,000 = 1,171,000 less 117,100.
  const out = oi([{ category: "parking", amount: 75, amountUnit: "per_unit_per_month", takeRatePercent: 40, growth: 10 }], { ma: { generalVacancyPercent: 10 } });
  assert.equal(year(out).effectiveGrossRevenue, 1053900);
  assert.equal(year(out, 2).otherIncome, 39600);
});

test("lint: per-unit other income basis problems and the double-vacancy warning", () => {
  const run = (lines, mix) => lint(deal({ mix, rentRoll: { otherIncome: lines } }));
  const base = { category: "fee", amount: 5 };
  const codesOf = (r) => r.map((p) => `${p.severity}:${p.code}`);
  assert.deepEqual(codesOf(run([{ ...base, amountUnit: "per_occupied_unit_per_month" }])), ["warning:other_income_occupied_vacancy"]);
  assert.deepEqual(codesOf(run([{ ...base, amountUnit: "per_unit_per_month", unitTypeId: "zz" }])), ["error:other_income_unit_basis"]);
  assert.deepEqual(codesOf(run([{ ...base, amountUnit: "total_per_month", takeRatePercent: 50 }])), ["error:other_income_unit_basis"]);
  assert.deepEqual(codesOf(run([{ ...base, amountUnit: "per_unit_per_month", takeRatePercent: 150 }])), ["error:other_income_unit_basis"]);
  assert.deepEqual(codesOf(run([{ ...base, amountUnit: "per_unit_per_month", takeRatePercent: 50 }])), []);
});

// Lease-up and renovation schedules. Base deck: 100 units at 1,000 a month, no growth, no loss to lease.
const noLtl = { unitMixAssumptions: { lossToLeaseBurnOffMonths: 0 } };
const leaseUp = (o = {}) => unit({ occupiedUnits: 0, inPlaceRentPerUnitPerMonth: 0, leaseUp: { startDate: "2026-01", unitsPerMonth: 10, ...o } });
const reno = (o = {}) => unit({ inPlaceRentPerUnitPerMonth: 1000, renovation: { startDate: "2026-01", unitsPerMonth: 10, totalUnits: 40, downtimeMonths: 2, ...o } });

test("lease-up: units pay rent only once leased, then the full unit mix", () => {
  // 10 more units a month: leased 10, 20, ... 100 (month 10), 100. Unit-months 550 + 100 + 100 = 750, at 1,000 each.
  const out = computeAll(deal({ mix: [leaseUp()], ma: noLtl }));
  assert.equal(year(out, 1).effectiveGrossRevenue, 750000);
  assert.equal(year(out, 2).effectiveGrossRevenue, 1200000);
  assert.ok(!codes(out).includes("unit_mix_vacancy_uncovered"));
});

test("lease-up: stabilized occupancy, free months and general vacancy", () => {
  // Target 90 units, 2 free months each. Collected unit-months: 10, 10, then 20, 30, ... 100 (month 10), 100 = 660.
  // The 10 units above the target are covered by 10% general vacancy: 660,000 x 0.9 = 594,000.
  const out = computeAll(deal({ mix: [leaseUp({ stabilizedOccupancyPercent: 90, concessionMonths: 2 })], ma: { ...noLtl, generalVacancyPercent: 10 } }));
  assert.equal(year(out, 1).effectiveGrossRevenue, 594000);
  assert.equal(year(out, 2).effectiveGrossRevenue, 1080000);
});

test("renovation: offline months lose rent, returned units earn the premium, cost is capital", () => {
  // 10 units start each month for 4 months, 2 months offline: offline unit-months 10+20+20+20+10 = 80 (80,000 lost).
  // Returned unit-months 10+20+30 + 40 x 7 = 340 at a 20% premium on 1,000 = 68,000. Cost 40 x 5,000.
  const out = computeAll(deal({ mix: [reno({ rentPremiumPercent: 20, costPerUnit: 5000 })], ma: noLtl }));
  assert.equal(year(out, 1).effectiveGrossRevenue, 1188000);
  assert.equal(year(out, 2).effectiveGrossRevenue, 1296000);
  assert.equal(year(out, 1).tiCosts, -200000);
  assert.equal(year(out, 2).tiCosts + 0, 0);
  // No downtime and no premium is no change.
  assert.equal(year(computeAll(deal({ mix: [reno({ downtimeMonths: 0 })], ma: noLtl })), 1).effectiveGrossRevenue, 1200000);
});

test("lease-up and renovation never invent a schedule: files without them are unchanged", () => {
  const plain = computeAll(deal({ mix: [unit()] }));
  const stated = computeAll(deal({ mix: [unit({ renovation: { startDate: "2026-01", unitsPerMonth: 1, totalUnits: 1, downtimeMonths: 0 } })] }));
  assert.deepEqual(stated.cashFlows.annual.map((r) => r.noi), plain.cashFlows.annual.map((r) => r.noi));
});

test("lint and schema: whole-month counts and unusable schedules", () => {
  const run = (u) => lint(deal({ mix: [u] })).map((p) => `${p.severity}:${p.code}`);
  assert.deepEqual(run(reno({ downtimeMonths: 1.5 })), ["error:unit_mix_month_count"]);
  assert.deepEqual(run(leaseUp({ concessionMonths: 0.5 })), ["error:unit_mix_month_count"]);
  assert.deepEqual(run(reno({ totalUnits: 101 })), ["error:unit_mix_schedule"]);
  assert.deepEqual(run(unit({ occupiedUnits: 5, leaseUp: { startDate: "2026-01", unitsPerMonth: 5 } })), ["error:unit_mix_schedule"]);
  assert.deepEqual(run({ ...reno(), leaseUp: { startDate: "2026-01", unitsPerMonth: 5 }, occupiedUnits: 0 }), ["error:unit_mix_schedule"]);
  assert.deepEqual(run({ ...reno(), rentRestriction: "affordable" }), ["error:unit_mix_schedule"]);
  assert.deepEqual(run(reno({ startDate: "soon" })), ["error:unit_mix_schedule"]);
  assert.deepEqual(run(reno({ startDate: "2026-13" })), ["error:unit_mix_schedule"]);
  assert.deepEqual(run(leaseUp({ stabilizedOccupancyPercent: 0 })), ["error:unit_mix_schedule"]);
  assert.deepEqual(run(reno()), []);
  assert.deepEqual(run(leaseUp()), []);
  const dir = new URL("../../../spec/schema/", import.meta.url);
  const ajv = new Ajv2020(); addFormats(ajv);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".schema.json"))) ajv.addSchema(JSON.parse(readFileSync(new URL(f, dir), "utf8")));
  const valid = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
  const clean = (mix) => JSON.parse(JSON.stringify({ ...deal({ mix }), expenses: undefined }));
  assert.ok(valid(clean([reno({ rentPremiumPercent: 10, costPerUnit: 100 })])), JSON.stringify(valid.errors));
  assert.ok(valid(clean([leaseUp({ stabilizedOccupancyPercent: 95, concessionMonths: 1 })])), JSON.stringify(valid.errors));
  assert.ok(!valid(clean([reno({ downtimeMonths: 1.5 })])));
  assert.ok(!valid(clean([leaseUp({ stabilizedOccupancyPercent: 0 })])));
  assert.ok(!valid(clean([reno({ startDate: "2026-13" })])));
});

test("renovation: totalUnits above unitCount is capped, charged once, and warned about", () => {
  // The unit type has 100 units: 150 requested renovate 100, so the cost is 100 x 100.
  const out = computeAll(deal({ mix: [reno({ unitsPerMonth: 50, totalUnits: 150, costPerUnit: 100 })], ma: noLtl }));
  assert.equal(year(out, 1).tiCosts, -10000);
  assert.ok(codes(out).includes("unit_mix_renovation_capped"));
});
