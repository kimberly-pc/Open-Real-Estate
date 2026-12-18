import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll } from "../dist/index.js";

const load = () => JSON.parse(readFileSync(new URL("../../examples/single-tenant-nnn.ore", import.meta.url), "utf8"));

test("a 0% amortizing loan pays principal in equal parts (#78)", () => {
  const deal = load();
  Object.assign(deal.debt, { interestRatePercent: 0, amortizationMonths: 360, interestOnlyMonths: 0 });
  const out = computeAll(deal);
  const { debt, returns } = out;

  // Hand arithmetic (price 14,100,000, 55% LTV, 1% origination fee, 0% rate, 360-month amortization):
  assert.equal(debt.loanAmount, 7755000); // 14,100,000 x 55%
  assert.equal(debt.netProceeds, 7677450); // 7,755,000 x (1 - 1%)
  assert.equal(debt.year1DebtService, 258500); // 7,755,000 / 360 x 12
  assert.equal(out.noi.year1NOI, 783929);
  assert.equal(debt.dscrYear1, 3.03); // 783,929 / 258,500 = 3.0326

  // Equity is price plus acquisition costs less net loan proceeds; the rate does not enter.
  assert.equal(returns.levered.initialEquity, 6493050); // 14,100,000 x 1.005 - 7,677,450
  // With a 0% rate the only financing cost is the 77,550 fee (1% of the loan), so
  // levered profit is exactly unlevered profit less that fee.
  assert.equal(returns.unlevered.totalProfit, 12833628);
  assert.equal(returns.levered.totalProfit, returns.unlevered.totalProfit - 77550);
  assert.equal(returns.levered.equityMultiple, 2.96); // (6,493,050 + 12,756,078) / 6,493,050 = 2.9646

  // Free leverage must lift the return above the unlevered 8.11%.
  assert.ok(Number.isFinite(returns.levered.irrPercent));
  assert.ok(returns.levered.irrPercent > returns.unlevered.irrPercent);
});
