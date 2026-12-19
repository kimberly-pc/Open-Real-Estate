import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAll, lint } from "../dist/index.js";

const load = () => JSON.parse(readFileSync(new URL("../../examples/single-tenant-nnn.ore", import.meta.url), "utf8"));
const withItem = (item) => { const d = load(); d.expenses.capitalItems = [{ itemId: "CX-1", name: "Deferred maintenance", ...item }]; return d; };
const y = (out, i, k) => out.cashFlows.annual[i][k];

test("an amortized capital item is an operating expense, not a below-NOI outlay (#21)", () => {
  const base = computeAll(load());
  const start = load().valuation.analysisStartDate;
  // 120,000 over 5 years from the first month: 120,000 / 60 = 2,000 a month = 24,000 a year, years 1 to 5, then nothing.
  const out = computeAll(withItem({ date: start, amount: 120000, amortizationYears: 5 }));
  for (let i = 0; i < 5; i++) {
    assert.equal(y(out, i, "operatingExpenses") - y(base, i, "operatingExpenses"), -24000, `year ${i + 1} opex`);
    // owner bears it, a fixed charge: NOI falls by exactly the charge (the fee is on revenue, which is unchanged)
    assert.equal(y(out, i, "noi") - y(base, i, "noi"), -24000, `year ${i + 1} NOI`);
    assert.equal(y(out, i, "expenseRecoveries"), y(base, i, "expenseRecoveries"), `year ${i + 1} recoveries`);
  }
  assert.equal(y(out, 5, "operatingExpenses"), y(base, 5, "operatingExpenses"), "year 6 charge is over");
  // not also an outlay below NOI: total outlay is zero and cash flow moves by the charge only
  assert.equal(out.cashFlows.capitalItemsTotal ?? 0, 0);
  assert.equal(y(out, 0, "cashFlow") - y(base, 0, "cashFlow"), -24000);
});

test("recoverable: true passes the amortized charge to tenants (#21)", () => {
  const base = computeAll(load());
  const start = load().valuation.analysisStartDate;
  const own = computeAll(withItem({ date: start, amount: 120000, amortizationYears: 5 }));
  const rec = computeAll(withItem({ date: start, amount: 120000, amortizationYears: 5, recoverable: true }));
  // single NNN tenant at 100% share: the extra 24,000 of recoverable expense is billed back
  assert.ok(y(rec, 0, "expenseRecoveries") - y(base, 0, "expenseRecoveries") > 23000);
  assert.ok(y(rec, 0, "noi") > y(own, 0, "noi") + 20000, "tenant reimbursement lifts NOI over the owner-borne case");
  assert.equal(y(rec, 0, "operatingExpenses"), y(own, 0, "operatingExpenses"), "same expense either way");
});

test("recoverable without amortizationYears is flagged, and an item without it is unchanged (#21)", () => {
  const d = withItem({ date: load().valuation.analysisStartDate, amount: 50000, recoverable: true });
  assert.ok(lint(d).some((p) => p.code === "capital_item_recoverable_unamortized"));
  const plain = withItem({ date: load().valuation.analysisStartDate, amount: 50000 });
  assert.equal(y(computeAll(plain), 0, "noi"), y(computeAll(load()), 0, "noi"), "a below-NOI item does not touch NOI");
});
