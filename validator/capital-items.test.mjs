// Money in the file that reaches no cash flow must be said in the engine's own
// warnings, not only by lint: library callers may never run lint.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../engine/dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (name) => JSON.parse(readFileSync(join(root, "engine", "golden", "invalid", name), "utf8"));
const capitalCodes = (out) => out.warnings.map((w) => w.code).filter((c) => c.startsWith("capital_item_"));
const total = (out) => out.expenses.capitalItemsTotal;

test("an item dated before the analysis start is warned about and left out", () => {
  const out = computeAll(load("capital-item-warnings.ore"));
  assert.deepEqual(capitalCodes(out), ["capital_item_before_start"]);
  assert.equal(total(out), 0); // the other item is after the five-year hold
});

test("an earlier day in the start month still counts as month 1", () => {
  const deal = load("capital-item-warnings.ore");
  deal.valuation.analysisStartDate = "2026-01-15";
  deal.expenses.capitalItems[0].date = "2026-01-02";
  const out = computeAll(deal);
  assert.deepEqual(capitalCodes(out), []);
  assert.equal(total(out), 40000);
});

test("without a DCF, outlays past month 12 are warned about", () => {
  const out = computeAll(load("capital-item-after-horizon.ore"));
  assert.deepEqual(capitalCodes(out), ["capital_item_after_horizon"]);
  assert.equal(total(out), 30000); // months 10-12 of a six-month, 60,000 program
});

test("per_unit without unitCount models nothing and says so", () => {
  const out = computeAll(load("capital-item-unit-count-missing.ore"));
  assert.deepEqual(capitalCodes(out), ["capital_item_unit_count_missing"]);
  assert.equal(total(out), 0);
});

test("an item with a reversed month range or an unreadable date models nothing and says so", () => {
  const deal = load("capital-item-after-horizon.ore");
  deal.expenses.capitalItems[0].startMonth = 5;
  deal.expenses.capitalItems[0].endMonth = 2;
  const out = computeAll(deal);
  assert.deepEqual(capitalCodes(out), ["capital_item_unreadable_span"]);
  assert.equal(total(out), 0);
  const bad = load("capital-item-warnings.ore");
  bad.expenses.capitalItems[0].date = "not-a-date";
  assert.ok(capitalCodes(computeAll(bad)).includes("capital_item_unreadable_span"));
});

test("an empty list adds no capital fields; a zero amount adds zero ones", () => {
  const deal = load("capital-item-after-horizon.ore");
  deal.expenses.capitalItems = [];
  const none = computeAll(deal);
  assert.equal("capitalItemsTotal" in none.expenses, false);
  assert.equal("capitalItems" in none.cashFlows.annual[0], false);
  deal.expenses.capitalItems = [{ itemId: "Z", name: "Zero", startMonth: 1, amount: 0 }];
  const zero = computeAll(deal);
  assert.equal(total(zero), 0);
  assert.equal(zero.cashFlows.annual[0].cashFlow, none.cashFlows.annual[0].cashFlow);
});
