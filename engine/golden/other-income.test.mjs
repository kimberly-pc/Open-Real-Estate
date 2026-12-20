import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll } from "../dist/index.js";
import { validate } from "../../validator/ore-validate-standalone.mjs";

const load = () => JSON.parse(readFileSync(new URL("../../examples/single-tenant-nnn.ore", import.meta.url), "utf8"));
const withItems = (items) => { const d = load(); d.rentRoll.otherIncome = { items }; return d; };

test("other income lives at rentRoll.otherIncome.items[] (#23)", () => {
  const d = withItems([{ category: "laundry", amount: 1500, amountUnit: "total_per_month" }]);
  assert.equal(validate(d).schemaValid, true);
  // the first shape tried, a bare array on the rent roll, is not the format
  const bare = load(); bare.rentRoll.otherIncome = [{ category: "laundry", amount: 1500, amountUnit: "total_per_month" }];
  assert.equal(validate(bare).schemaValid, false);
});

test("annual other income by hand (#23)", () => {
  const d = load();
  const start = d.valuation.analysisStartDate;
  d.rentRoll.otherIncome = { items: [
    { category: "laundry", amount: 1500, amountUnit: "total_per_month", growth: 3 },
    { category: "parking", amount: 24000, amountUnit: "total_per_year", subjectToGeneralVacancy: false },
    { category: "storage", amount: 900, amountUnit: "total_per_month", endsOn: start },
  ] };
  const rows = computeAll(d).cashFlows.annual;
  // Y1: laundry 1500 x 12 = 18,000; parking 24,000; storage 900 for the one month it ends in. Total 42,900.
  assert.equal(rows[0].otherIncome, 42900);
  // Y2: laundry grows 3% once a year: 18,000 x 1.03 = 18,540; parking flat 24,000; storage over. Total 42,540.
  assert.equal(rows[1].otherIncome, 42540);
});

test("a file without other income prints no otherIncome column", () => {
  const rows = computeAll(load()).cashFlows.annual;
  assert.equal("otherIncome" in rows[0], false);
});
