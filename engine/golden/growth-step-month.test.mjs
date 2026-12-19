// Growth step month (#126): growth.stepMonth and expenses.items[].growthStepMonth.
// The default (no field) must reproduce the anniversary behavior, so every figure below is
// either compared with an unchanged run or worked by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { computeAll } from "../dist/index.js";

const root = new URL("../../", import.meta.url);
const read = (rel) => JSON.parse(readFileSync(new URL(rel, root), "utf8"));
const fixture = () => read("engine/golden/coverage/growth-step-month.ore");
const startMonthOf = (deal) => Number((deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate).split("-")[1]);

// Every shipped example, with stepMonth set to the month of its analysis start (and each expense
// item given the same growthStepMonth), is identical to the same file with neither field.
test("a step month equal to the analysis start month reproduces the anniversary result, on every example", () => {
  const dir = new URL("examples/", root);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ore"))) {
    const base = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    if (!base.marketAssumptions) continue;
    const declared = structuredClone(base);
    const sm = startMonthOf(base);
    declared.marketAssumptions.growth.stepMonth = sm;
    for (const it of declared.expenses?.items ?? []) it.growthStepMonth = sm;
    assert.deepEqual(computeAll(declared), computeAll(base), f);
  }
});

// Hand calculation. Start April 2030, one expense line of 12,000 a year, expense curve 5%
// (flat), growth.stepMonth 1 (January). Month 0 is April. Months 0..8 are April to December 2030,
// before the first January, at 1,000 a month. January 2031 is month 9, the first step: x 1.05.
// Year 1 (months 0..11) = 9 x 1,000 + 3 x 1,050 = 12,150. Year 2 (months 12..23): January 2032 is
// month 21, the second step (x 1.05^2 = 1.1025): 9 x 1,050 + 3 x 1,102.5 = 12,757.50.
// Under the anniversary default the steps are months 12 and 24: year 1 = 12,000, year 2 = 12,600.
test("expenses step in the calendar month, by hand", () => {
  const deal = fixture();
  deal.expenses.items = [{ expenseId: "E-X", name: "X", category: "cam", amount: 12000, amountUnit: "total_per_year", recoverable: false }];
  deal.marketAssumptions.growth = { marketRent: 0, expenses: 5, stepMonth: 1 };
  const yr = (d, y) => -computeAll(d).cashFlows.annual[y - 1].operatingExpenses;
  assert.equal(yr(deal, 1), 12150);
  assert.ok(Math.abs(yr(deal, 2) - 12757.5) <= 1); // reported to the whole dollar
  delete deal.marketAssumptions.growth.stepMonth;
  assert.equal(yr(deal, 1), 12000);
  assert.equal(yr(deal, 2), 12600);
});

// A start month right before the step month steps one month in: start December, stepMonth 1,
// the first step is month 1 (January). A start month equal to the step month waits a full year.
test("first step is 1 to 12 months after the start", () => {
  const deal = fixture();
  deal.rentRoll.asOfDate = deal.valuation.analysisStartDate = "2030-12-01";
  deal.expenses.items = [{ expenseId: "E-X", name: "X", category: "cam", amount: 12000, amountUnit: "total_per_year", recoverable: false }];
  deal.marketAssumptions.growth = { marketRent: 0, expenses: 10, stepMonth: 1 };
  // month 0 = 1,000; months 1..11 = 1,100: 1,000 + 11 x 1,100 = 13,100
  assert.equal(-computeAll(deal).cashFlows.annual[0].operatingExpenses, 13100);
  deal.marketAssumptions.growth.stepMonth = 12; // the start month itself: first step at month 12
  assert.equal(-computeAll(deal).cashFlows.annual[0].operatingExpenses, 12000);
  assert.equal(-computeAll(deal).cashFlows.annual[1].operatingExpenses, 13200);
});

// An item's own growthStepMonth beats growth.stepMonth, and works on growthOverridePercent.
// Start April; item override 10%, growthStepMonth 7 (July, month 3) while growth.stepMonth is 1.
// Year 1: 3 x 1,000 + 9 x 1,100 = 12,900.
test("item growthStepMonth overrides the global step month, on an override rate", () => {
  const deal = fixture();
  deal.expenses.items = [{ expenseId: "E-X", name: "X", category: "cam", amount: 12000, amountUnit: "total_per_year", recoverable: false, growthOverridePercent: 10, growthStepMonth: 7 }];
  deal.marketAssumptions.growth = { marketRent: 0, expenses: 0, stepMonth: 1 };
  assert.equal(-computeAll(deal).cashFlows.annual[0].operatingExpenses, 12900);
  delete deal.expenses.items[0].growthStepMonth; // falls back to January (month 9): 9 x 1,000 + 3 x 1,100 = 12,300
  assert.equal(-computeAll(deal).cashFlows.annual[0].operatingExpenses, 12300);
});

// Market rent steps in stepMonth too. Vacant suite, 10,000 SF, market $1.00/SF/month, 4% a year,
// no downtime, start April, stepMonth 1: a lease starting in month 0 is struck at $10,000 a month
// and a lease struck in month 21 (January 2032, after the second step) at 10,000 x 1.04^2.
// (Anniversary default: month 21 has had one step, 10,000 x 1.04.)
test("market rent struck after the second January step is grown twice", () => {
  const deal = fixture();
  const at21 = (d) => computeAll(d).cashFlows.annual[1].scheduledBaseRent; // year 2: 9 months at 10,000, 3 at market
  assert.equal(at21(deal), 90000 + 3 * Math.round(10000 * 1.04 ** 2));
  delete deal.marketAssumptions.growth.stepMonth;
  assert.equal(at21(deal), 90000 + 3 * Math.round(10000 * 1.04));
});

// Reversion tax load: the seller's terminal-year tax steps in the tax item's own month.
// Fixture, tax 40,000 (price 4,000,000 x 1.00% rate, so reassessment leaves it unchanged),
// growthStepMonth 7 (July = month 3, 15, 27, ...), expense curve 5% then 3%. Hold 60 months,
// forward year = months 60..71. The step count for month m is the number of July crossings in 1..m;
// the k-th step is +5% for k = 1 and +3% after.
test("reversion tax load follows the item's step month", () => {
  const deal = fixture();
  Object.assign(deal.valuation, { purchasePrice: 4000000, taxReassessment: { effectiveTaxRatePercent: 1 } });
  deal.valuation.dcf.terminalValue = { method: "direct_cap", capRatePercent: 7, sellingCostsPercent: 0 };
  const out = computeAll(deal);
  const cal = (m) => ((m + 3) % 12) + 1;
  const steps = (T, m) => { let k = 0; for (let i = 1; i <= m; i++) if (cal(i) === T) k++; return k; };
  const cf = (T, m) => { let f = 1; for (let k = 1; k <= steps(T, m); k++) f *= 1 + (k === 1 ? 0.05 : 0.03); return f; };
  let noi = 0, sellerTax = 0;
  for (let m = 60; m < 72; m++) {
    const rent = 10000 * 1.04 ** steps(1, m);
    const opex = 5000 * cf(1, m) + (40000 / 12) * cf(7, m) + 1000 * 1.1 ** steps(10, m);
    noi += rent - opex;
    sellerTax += (40000 / 12) * cf(7, m);
  }
  const want = (noi + sellerTax) / (0.07 + 0.01);
  assert.ok(Math.abs(out.dcf.terminalGross - want) <= 1, `${out.dcf.terminalGross} vs ${want}`);
});
