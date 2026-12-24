import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildModel, computeAll } from "../dist/index.js";

const fixture = (kind) => JSON.parse(readFileSync(
  new URL(`../../excel/fixtures/stress-ore002-${kind}-pools.ore`, import.meta.url),
  "utf8",
));

// Integer calendar months from January 2030. Deductions are positive magnitudes.
// Amounts come from the branch and recovery calculations worked by hand.
// The occupancy column is in square feet.
const columns = ["scheduled rent", "concessions", "downtime", "general vacancy", "recoveries", "NOI", "occupancy"];
const optionMonths = [
  [10000,    0,    0, 1110, 1100,   8790, 10000], // January contract terms
  [ 6000, 2500, 3000,    0,  737.5, 5537.5, 8000], // First option or downtime
  [ 8500,    0, 3000,    0,  737.5, 8037.5, 8000],
  [ 8500, 3000,    0,    0, 1100,   8400, 10000], // First new tenant commences
  [ 9000, 1250, 1500,    0,  900,    8700,  9000], // Second option or downtime
  [10250,    0, 1500,    0,  900,    9950,  9000],
  [10250, 1500,    0,    0, 1100,  10150, 10000], // New tenant after second decline
  ...Array(5).fill([12500, 0, 0, 1360, 1100, 11040, 10000]), // Later profile
];
const overrideMonths = [
  optionMonths[0],
  [ 6000, 3750, 1500,    0,  900,  5700,  9000], // First event uses the contract override
  [ 9750, 1500,    0,    0, 1100,  9650, 10000],
  [11250,    0,    0, 1235, 1100,  9915, 10000],
  [ 7500, 1875, 2250,    0, 13900 / 17, 121000 / 17, 8500], // Second event returns to the profile
  [ 9375,    0, 2250,    0, 13900 / 17, 152875 / 17, 8500],
  [ 9375, 2250,    0,    0, 1100,  9275, 10000],
  ...Array(5).fill([12750, 0, 0, 1385, 1100, 11265, 10000]),
];
const downtimeMonth = [6000, 0, 6000, 0, 450, 5250, 6000];
const feeSimpleMonths = [
  [ 6000, 3000, 3000,    0,  800,  5600,  8000], // Market renewal weight, no gross-up
  [ 9000,    0, 3000,    0,  800,  8600,  8000],
  [ 9000, 3000,    0,    0, 1200,  9000, 10000], // Market new tenant free rent
  ...Array(9).fill([12000, 0, 0, 1320, 1200, 10680, 10000]),
];

function checkMonths(deal, expectedMonths) {
  const model = buildModel(deal, 48, { add() {}, list: [] });
  for (const [m, expected] of expectedMonths.entries()) {
    const actual = [
      model.sched[m],
      model.free[m],
      model.pot[m] - model.sched[m] - model.free[m],
      model.generalVacancyLoss[m],
      model.recoveries[m],
      model.noi[m],
      model.occSF[m],
    ];
    for (const [i, value] of actual.entries()) {
      // Allow floating-point error from share and percentage arithmetic only.
      assert.ok(Math.abs(value - expected[i]) < 1e-8,
        `month ${m + 1} ${columns[i]}: expected ${expected[i]}, got ${value}`);
    }
  }
}

function checkYearOne(deal, expected) {
  const year = computeAll(deal).cashFlows.annual[0];
  assert.equal(year.months, 12);
  assert.deepEqual([
    year.scheduledBaseRent,
    -year.freeRent || 0,
    -year.absorptionVacancy || 0,
    -year.generalVacancy || 0,
    year.expenseRecoveries,
    year.noi,
    year.operatingExpenses,
  ], [...expected, -14400]);
}

test("both option cycles contribute free rent and pooled recovery on occupied branches", () => {
  const deal = fixture("option");
  checkMonths(deal, optionMonths);
  checkYearOne(deal, [125000, 8250, 9000, 7910, 12075, 114765]);
});

test("a first-event override does not carry into the next option cycle", () => {
  const deal = fixture("option-override");
  checkMonths(deal, overrideMonths);
  checkYearOne(deal, [127000, 9375, 6000, 9270, 12435, 115765]);
});

test("the vacate override keeps downtime and pooled gross-up until the new tenant commences", () => {
  const deal = fixture("downtime");
  checkMonths(deal, [
    optionMonths[0],
    ...Array(36).fill(downtimeMonth),
    [6000, 6000, 0, 0, 1100, 5900, 10000], // February 2033 new-tenant free rent
    ...Array(10).fill([12000, 0, 0, 1310, 1100, 10590, 10000]),
  ]);
  checkYearOne(deal, [76000, 0, 66000, 1110, 6050, 66540]);
});

test("fee simple uses the market downtime and pool shares from the first month", () => {
  const deal = fixture("fee-simple");
  checkMonths(deal, feeSimpleMonths);
  checkYearOne(deal, [132000, 6000, 6000, 11880, 13600, 119320]);
});
