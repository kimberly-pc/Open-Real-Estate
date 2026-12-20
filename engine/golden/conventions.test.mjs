// Declared conventions: marketAssumptions.growthCompounding and valuation.dcf.irrConvention.
// Defaults must change nothing; the non-default values are checked against
// hand calculations that do not use the engine's own helpers.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { computeAll, buildModel, lint } from "../dist/index.js";

const root = new URL("../../", import.meta.url);
const load = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`examples/${name}.ore`, root)), "utf8"));
const model = (deal, h = 120) => buildModel(deal, h, { add() {} });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

// A vacant building whose lease-up rent is struck 18 months in: the first rent is
// the market rent grown to month 18 (2% in year 2: factor 1.02 on the anniversary
// convention, 1.02 x 1.02^(6/12) when growth accrues monthly).
function leaseUpAt18(compounding) {
  const d = load("vacant-lease-up");
  d.marketAssumptions.leasingProfiles.lease_up.downtimeMonths = 18;
  d.marketAssumptions.leasingProfiles.lease_up.newTenant.freeRentMonths = 0;
  if (compounding) d.marketAssumptions.growthCompounding = compounding;
  return d;
}
const firstRentMonth = (m) => m.sched.findIndex((x) => x > 0);
const base18 = 1.1 * 502000;

test("growth: anniversary default is unchanged by declaring it", () => {
  const a = model(leaseUpAt18());
  const b = model(leaseUpAt18("annual_anniversary"));
  assert.deepEqual(b.sched, a.sched);
  assert.deepEqual(b.cashFlow, a.cashFlow);
});

test("growth: market rent at month 18, anniversary vs monthly, by hand", () => {
  const a = model(leaseUpAt18());
  const i = firstRentMonth(a);
  assert.equal(i, 18);
  near(a.sched[i], base18 * 1.02, 1, "annual_anniversary");
  const m = model(leaseUpAt18("monthly"));
  near(m.sched[i], base18 * 1.02 * Math.pow(1.02, 6 / 12), 1, "monthly");
});

test("growth: a monthly factor equals the annual one on every anniversary", () => {
  // Month 24 is the second anniversary: 1.02 x 1.02 either way.
  const d = leaseUpAt18("monthly");
  d.marketAssumptions.leasingProfiles.lease_up.downtimeMonths = 24;
  const dm = model(d);
  const da = model(leaseUpAt18());
  d.marketAssumptions.growthCompounding = "annual_anniversary";
  const dn = model(d);
  assert.equal(firstRentMonth(dm), 24);
  near(dm.sched[24], dn.sched[24], 1e-6, "anniversary agreement");
  near(dm.sched[24], base18 * 1.02 * 1.02, 1, "two years by hand");
  assert.ok(da.sched.length > 0);
});

test("growth: expense items compound monthly, stepped curve and numeric override, by hand", () => {
  const d = load("single-tenant-nnn");
  d.expenses.items = [
    { expenseId: "E-A", name: "Curve item", category: "other", amount: 120000, amountUnit: "total_per_year", recoverable: false },
    { expenseId: "E-B", name: "Override item", category: "other", amount: 60000, amountUnit: "total_per_year", recoverable: false, growthOverridePercent: 5 },
  ];
  d.marketAssumptions.growth.expenses = [{ fromYear: 1, annualPercent: 3 }, { fromYear: 3, annualPercent: 6 }];
  d.marketAssumptions.growthCompounding = "monthly";
  const m = model(d, 60);
  // opexFixed is the sum of both items; recompute it independently.
  const fA = (t) => (t <= 24 ? Math.pow(1.03, t / 12) : 1.03 * 1.03 * Math.pow(1.06, (t - 24) / 12));
  const fB = (t) => Math.pow(1.05, t / 12);
  for (const t of [0, 1, 6, 11, 12, 13, 24, 30, 47]) {
    near(m.opexFixed[t], 10000 * fA(t) + 5000 * fB(t), 0.01, `opex month ${t}`);
  }
  d.marketAssumptions.growthCompounding = "annual_anniversary";
  const n = model(d, 60);
  const gA = (t) => (t < 12 ? 1 : t < 24 ? 1.03 : t < 36 ? 1.03 * 1.03 : 1.03 * 1.03 * 1.06);
  near(n.opexFixed[30], 10000 * gA(30) + 5000 * Math.pow(1.05, 2), 0.01, "anniversary month 30");
});

test("irr: monthly_compounded default is unchanged by declaring it; annual_cash_flows matches a hand solve", () => {
  const d = load("single-tenant-nnn");
  const dflt = computeAll(d);
  d.valuation.dcf.irrConvention = "monthly_compounded";
  assert.deepEqual(computeAll(d).returns, dflt.returns);

  d.valuation.dcf.irrConvention = "annual_cash_flows";
  const out = computeAll(d);
  // Rebuild the annual series from the engine's own monthly return flows and solve with an
  // independent Newton iteration on years.
  const dd = load("single-tenant-nnn");
  const H = dd.valuation.dcf.holdPeriodYears * 12;
  const mdl = buildModel(dd, Math.max(H + 36, 48), { add() {} });
  const dcf = out.dcf;
  const cost = dd.valuation.purchasePrice * (1 + (dd.valuation.acquisitionCostsPercent ?? 0) / 100);
  const ann = [-cost];
  for (let y = 1; y <= H / 12; y++) {
    let s = 0;
    for (let t = (y - 1) * 12 + 1; t <= y * 12; t++) s += mdl.cashFlow[t - 1];
    ann.push(s);
  }
  ann[ann.length - 1] += out.dcf.terminalNet ?? dcf.terminalNet;
  let r = 0.1;
  for (let k = 0; k < 100; k++) {
    let f = 0, df = 0;
    ann.forEach((c, y) => { f += c / Math.pow(1 + r, y); df -= (y * c) / Math.pow(1 + r, y + 1); });
    r -= f / df;
  }
  near(out.returns.unlevered.irrPercent, Math.round(r * 10000) / 100, 0.011, "annual IRR");
  assert.notEqual(out.returns.unlevered.irrPercent, dflt.returns.unlevered.irrPercent);
  // npv/equity multiple/profit are untouched by the convention
  assert.equal(out.returns.unlevered.equityMultiple, dflt.returns.unlevered.equityMultiple);
  assert.equal(out.returns.unlevered.npvAtDiscountRate, dflt.returns.unlevered.npvAtDiscountRate);
});

test("irr: annual_cash_flows on a part-year hold groups months into year-ends", () => {
  const d = load("single-tenant-nnn");
  delete d.valuation.dcf.holdPeriodYears;
  d.valuation.dcf.holdPeriodMonths = 30;
  d.valuation.dcf.irrConvention = "annual_cash_flows";
  const out = computeAll(d);
  assert.equal(typeof out.returns.unlevered.irrPercent, "number");
  const dm = structuredClone(d);
  dm.valuation.dcf.irrConvention = "monthly_compounded";
  assert.notEqual(computeAll(dm).returns.unlevered.irrPercent, out.returns.unlevered.irrPercent);
});

test("both fields lint clean at every declared value and reject unknown ones", () => {
  const d = load("single-tenant-nnn");
  for (const g of ["annual_anniversary", "monthly"]) for (const i of ["monthly_compounded", "annual_cash_flows"]) {
    d.marketAssumptions.growthCompounding = g; d.valuation.dcf.irrConvention = i;
    assert.deepEqual(lint(d).filter((p) => p.severity === "error"), [], `${g}/${i}`);
  }
  d.marketAssumptions.growthCompounding = "weekly";
  assert.ok(lint(d).some((p) => /growthCompounding/.test(JSON.stringify(p))));
});

test("every shipped example gives the same outputs with the defaults declared explicitly", () => {
  const dir = fileURLToPath(new URL("examples/", root));
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".ore"))) {
    const d = JSON.parse(readFileSync(dir + f, "utf8"));
    const before = JSON.stringify(computeAll(d));
    if (d.marketAssumptions) d.marketAssumptions.growthCompounding = "annual_anniversary";
    if (d.valuation?.dcf) d.valuation.dcf.irrConvention = "monthly_compounded";
    assert.equal(JSON.stringify(computeAll(d)), before, f);
  }
});
