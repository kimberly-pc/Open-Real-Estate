// Keeps spec/conventions.md honest: the worked example's tables are recomputed
// with the reference engine, the cited engine functions must exist, and the
// rules that are easiest to get wrong are probed directly. If an engine change
// fails this test, update the document in the same change.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildModel, computeAll, lint } from "../engine/dist/index.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const doc = read("./conventions.md");
const engineSource = read("../engine/src/index.ts");

const exampleText = doc.match(/```json\n([\s\S]*?)\n```/)[1];
const example = () => JSON.parse(exampleText);
const noWarnings = { add() {} };
const model = (deal) => buildModel(deal, 72, noWarnings);

/** Rows of the first markdown table after `heading`, as trimmed cells, header and rule dropped. */
function tableAfter(heading) {
  const lines = doc.slice(doc.indexOf(heading)).split("\n");
  const start = lines.findIndex((l) => l.startsWith("|"));
  const rows = [];
  for (let i = start; i < lines.length && lines[i].startsWith("|"); i++) {
    rows.push(lines[i].split("|").slice(1, -1).map((c) => c.replace(/[*`]/g, "").trim()));
  }
  assert.ok(rows.length > 2, `no table after ${heading}`);
  return rows.slice(2);
}

const number = (cell) => {
  const n = Number(cell.replace(/,/g, ""));
  assert.ok(Number.isFinite(n), `not a number: ${cell}`);
  return n;
};

test("the worked example is a valid file with no lint problems and no warnings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ore-conventions-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "example.ore");
  writeFileSync(path, exampleText);
  const cli = fileURLToPath(new URL("../validator/cli.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [cli, "validate", path], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(lint(example()), []);
  assert.deepEqual(computeAll(example()).warnings, []);
});

test("monthly blend table matches the engine", () => {
  const m = model(example());
  const rows = tableAfter("### Step-by-step monthly blend");
  const covered = [];
  for (const [label, , sched, free, downtime, ti, lc] of rows) {
    const [, first, open] = label.match(/\((\d+)(\+?)\)/);
    const from = Number(first);
    const to = open ? 35 : from; // "25+" runs to the end of the 36-month hold
    for (let i = from; i <= to; i++) {
      covered.push(i);
      const actual = [m.sched[i], m.free[i], m.pot[i] - m.sched[i] - m.free[i], m.ti[i], m.lc[i]].map((v) => Math.round(v) + 0);
      assert.deepEqual(actual, [sched, free, downtime, ti, lc].map(number), `month ${i}`);
    }
  }
  assert.deepEqual(covered, Array.from({ length: 19 }, (_, i) => 17 + i));
});

test("annual summary table matches computeAll", () => {
  const annual = computeAll(example()).cashFlows.annual;
  assert.equal(annual.length, 3);
  for (const [line, ...years] of tableAfter("### Annual summary")) {
    assert.deepEqual(annual.map((row) => row[line] + 0), years.map(number), line);
  }
});

test("renewal option variants match the engine", () => {
  const withOption = (fixedRent) => {
    const deal = example();
    deal.rentRoll.leases[0].options = [{ type: "renewal", renewalTermMonths: 36, rentBasis: "fixed", fixedRent }];
    const out = computeAll(deal);
    const m = model(deal);
    return {
      julyFree: Math.round(m.free[18]),
      julyLc: Math.round(m.lc[18]),
      year2: out.cashFlows.annual[1].noi,
      year3: out.cashFlows.annual[2].noi,
      codes: out.warnings.map((w) => w.code),
    };
  };
  const below = withOption(1.7);
  assert.deepEqual([below.julyFree, below.julyLc, below.year2, below.year3], [11900, 8568, 89500, 148800]);
  assert.ok(below.codes.includes("renewal_option_below_market"));
  const above = withOption(2.25);
  assert.deepEqual([above.julyFree, above.julyLc, above.year2, above.year3], [14000, 10080, 100000, 174000]);
  assert.ok(!above.codes.includes("renewal_option_below_market"));
});

test("every rule section names engine functions that exist", () => {
  const section = doc.slice(doc.indexOf("## 1. "), doc.indexOf("## 2. "));
  const rules = section.split(/^### /m).slice(1);
  assert.ok(rules.length >= 9);
  const cited = [...doc.matchAll(/^\*Engine: (.*)\*$/gm)];
  assert.equal(cited.length, rules.length + 1); // plus the renewal-blending section
  for (const rule of rules) assert.match(rule, /^\*Engine: /m, rule.split("\n")[0]);
  for (const [, list] of cited) {
    for (const [, name] of list.matchAll(/`(\w+)`/g)) {
      assert.match(engineSource, new RegExp(`function ${name}\\(`), name);
    }
  }
});

test("percentage fee base, column ties and compounded stabilized allowances", () => {
  const deal = example();
  deal.expenses.items.push({ expenseId: "FEE", name: "Management", category: "management_fee", amount: 10, amountUnit: "percent_of_egr", recoverable: false });
  deal.marketAssumptions.generalVacancyPercent = 10;
  deal.marketAssumptions.creditLossPercent = 10;
  deal.valuation.directCap = { capRatePercent: 6, noiBasis: "stabilized_at_market" };
  const m = model(deal);
  assert.equal(Math.round(m.mgmtFee[0]), 1215); // 10% of 12,150, after allowances
  assert.equal(Math.round(m.egr[0]), 12150); // 15,000 x 0.9 x 0.9
  const out = computeAll(deal);
  for (const r of out.cashFlows.annual) {
    const near = (a, b) => assert.ok(Math.abs(a - b) <= 2, `year ${r.year}: ${a} vs ${b}`);
    near(r.effectiveGrossRevenue, r.scheduledBaseRent + r.expenseRecoveries + r.generalVacancy + r.creditLoss);
    near(r.noi, r.effectiveGrossRevenue + r.operatingExpenses + r.managementFee);
    near(r.cashFlow, r.noi + r.belowTheLine + r.tiCosts + r.lcCosts);
  }
  // 20,000 x 0.9 x 0.9 = 16,200, less 5,000 and a 10% fee of 1,620, annualized
  assert.equal(out.directCap.basisNOI, 114960);
});

/** The example as a full-building NNN lease with one recoverable controllable expense. */
function netLease(reimbursement = {}) {
  const deal = example();
  deal.rentRoll.leases[0].reimbursement = { structure: "nnn", ...reimbursement };
  deal.expenses.items[0].recoverable = true; // 5,000 per month
  return deal;
}

test("abating reimbursements removes all of them, even for a partial rent abatement", () => {
  const deal = netLease();
  deal.rentRoll.leases[0].freeRent = [{ startDate: "2029-01-01", endDate: "2029-01-31", percentAbated: 50, abatesReimbursements: true }];
  const m = model(deal);
  assert.equal(Math.round(m.sched[0]), 7500);
  assert.equal(Math.round(m.recoveries[0]), 0);
  assert.equal(Math.round(m.recoveries[1]), 5000);
});

test("a stated cap base below year-1 expenses bites in year 1; an omitted one does not", () => {
  const stated = netLease({ expenseCap: { capPercent: 3, baseYearControllableAmount: 48000 } });
  assert.equal(Math.round(model(stated).recoveries[0]), 4000);
  const omitted = netLease({ expenseCap: { capPercent: 3 } });
  assert.equal(Math.round(model(omitted).recoveries[0]), 5000);
});

test("an exclusion list drops the lease out of percentage-fee recovery", () => {
  const withFee = (reimbursement) => {
    const deal = netLease(reimbursement);
    deal.expenses.items.push(
      { expenseId: "FEE", name: "Management", category: "management_fee", amount: 10, amountUnit: "percent_of_egr", recoverable: true },
      { expenseId: "X", name: "Excluded", category: "other", amount: 0, amountUnit: "total_per_year", recoverable: true },
    );
    return Math.round(model(deal).recoveries[0]);
  };
  assert.ok(withFee({}) > 5000);
  assert.equal(withFee({ excludedExpenses: ["X"] }), 5000);
});

test("scheduled steps apply without escalation until the last step", () => {
  const deal = example();
  deal.rentRoll.leases[0].baseRent = { unit: "total_per_month", schedule: [{ startDate: "2026-07-01", amount: 10000 }, { startDate: "2030-01-01", amount: 12000 }] };
  deal.rentRoll.leases[0].escalation = { type: "fixed_percent", rate: 10 };
  const m = model(deal);
  assert.deepEqual([0, 11, 12].map((i) => Math.round(m.sched[i])), [10000, 10000, 12000]);
});

test("fee simple cash flows ignore the in-place lease terms", () => {
  const feeSimple = (edit) => {
    const deal = example();
    deal.valuation.interestAppraised = "fee_simple";
    edit(deal.rentRoll.leases[0]);
    return computeAll(deal).cashFlows.annual;
  };
  assert.deepEqual(
    feeSimple((lease) => {
      lease.baseRent.schedule[0].amount = 9;
      lease.freeRent = [{ startDate: "2029-01-01", endDate: "2029-03-31" }];
      lease.tenantImprovements = { totalAmount: 1000 };
    }),
    feeSimple(() => {}),
  );
});

test("a renewal option term sets the LC term, and a profile defaults to nnn", () => {
  const option = example();
  option.rentRoll.leases[0].options = [{ type: "renewal", renewalTermMonths: 60, rentBasis: "fixed", fixedRent: 1.7 }];
  assert.equal(Math.round(model(option).lc[18]), 14280); // 0.7 x 2% x 17,000 x 60
  const deal = example();
  delete deal.marketAssumptions.leasingProfiles.warehouse.reimbursementStructure;
  deal.expenses.items[0].recoverable = true;
  const m = model(deal);
  assert.deepEqual([0, 25].map((i) => Math.round(m.recoveries[i])), [0, 5000]);
});

test("asOfDate does not trend expenses or market rent", () => {
  const deal = example();
  deal.rentRoll.asOfDate = "2026-01-01";
  deal.marketAssumptions.asOfDate = "2026-01-01";
  deal.marketAssumptions.growth = { marketRent: 10, expenses: 10 };
  const m = model(deal);
  assert.equal(Math.round(m.opexFixed[0]), 5000);
  assert.equal(computeAll(deal).rent.marketRentPerSFPerMonth, 2);
});
