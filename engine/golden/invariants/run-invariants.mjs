#!/usr/bin/env node
// Invariant laws for the reference engine.
//   node --test engine/golden/invariants/run-invariants.mjs
//
// Goldens lock what the engine says today. These laws check what any correct
// engine must say, whatever the numbers are: totals add up, value moves the
// right way when a rate moves, IRR is the rate that zeroes NPV. They read only
// the public output shape, so another implementation can run the same laws.
//
// Files covered: every examples/*.ore, every excel/fixtures/*.ore, and
// engine/golden/fee-basis/fee-basis.ore. Inputs are varied in memory only.
//
// A law that fails on a file is not fixed here (this suite never edits the
// engine). It goes in KNOWN_FAILURES below with the file, the law, and a
// reason. An entry that stops failing is itself a failure (stale entry), so
// the list cannot rot.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, computePortfolio, buildModel, buildDebt } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");

// ---------------------------------------------------------------- inputs

const dirs = [
  join(root, "examples"),
  join(root, "excel", "fixtures"),
  join(root, "engine", "golden", "fee-basis"),
];
const files = [];
for (const d of dirs) {
  for (const f of readdirSync(d).filter((x) => x.endsWith(".ore")).sort()) files.push(join(d, f));
}
const load = (p) => JSON.parse(readFileSync(p, "utf8"));
const clone = (o) => JSON.parse(JSON.stringify(o));
const rel = (p) => p.slice(root.length + 1).replaceAll("\\", "/");

// ---------------------------------------------------- known failures

// key: "<law id> :: <path relative to repo root>"
const KNOWN_FAILURES = new Map([
  ["sensitivity-centre :: examples/vacant-lease-up.ore",
    "Sensitivity grid prices the exit at the bare cap; the DCF loads the cap with the tax reassessment rate. Known engine defect: the sensitivity grid ignores the tax-reassessment load on the exit cap (to be tracked as an upstream issue)."],
  ["sensitivity-centre :: examples/value-add-rollover.ore",
    "Same cause as vacant-lease-up: tax-reassessment load missing from the sensitivity exit cap."],
  ["sensitivity-centre :: excel/fixtures/stress-value-add.ore",
    "Same cause: this fixture carries a tax reassessment and a capped terminal value."],
  ["sensitivity-centre :: excel/fixtures/stress-growth-step-month.ore",
    "Same cause: this fixture carries a tax reassessment and a capped terminal value."],
  ["sensitivity-centre :: excel/fixtures/stress-conventions-monthly-growth.ore",
    "Same cause: derived from value-add-rollover, which carries a tax reassessment and a capped terminal value."],
]);

// The printed NOI bridge does not foot: free rent and absorption vacancy are
// shown as revenue lines, but scheduledBaseRent is already net of both, so
// summing the printed lines undershoots effective gross revenue by exactly
// those two amounts. Every file with free rent or absorption vacancy in year 1
// shows it. Known engine defect, to be tracked as an upstream issue.
const BRIDGE_NOT_FOOTING = [
  "examples/estate-mark-to-market.ore",
  "examples/garden-multifamily.ore",
  "examples/multi-tenant-infill.ore",
  "examples/small-multifamily.ore",
  "examples/vacant-lease-up.ore",
  "excel/fixtures/stress-area-basis.ore",
  "excel/fixtures/stress-closing-credits.ore",
  "excel/fixtures/stress-fee-basis.ore",
  "excel/fixtures/stress-fee-floor.ore",
  "excel/fixtures/stress-fee-other-income.ore",
  "excel/fixtures/stress-fee-simple.ore",
  "excel/fixtures/stress-gross-up.ore",
  "excel/fixtures/stress-credited-gross-up.ore",
  "excel/fixtures/stress-ore002-downtime-pools.ore",
  "excel/fixtures/stress-ore002-fee-simple-pools.ore",
  "excel/fixtures/stress-ore002-option-override-pools.ore",
  "excel/fixtures/stress-ore002-option-pools.ore",
  "excel/fixtures/stress-hybrid-rent-roll.ore",
  "excel/fixtures/stress-multi-tenant.ore",
  "excel/fixtures/stress-pools.ore",
  "excel/fixtures/stress-other-income.ore",
  "excel/fixtures/stress-vacancy-excluded.ore",
  "excel/fixtures/stress-vacancy-excluded-free-rent.ore",
  "excel/fixtures/stress-rollover-profile.ore",
  "excel/fixtures/stress-value-add.ore",
  "excel/fixtures/stress-conventions-annual-irr.ore",
  "excel/fixtures/stress-rollover-override-edges.ore",
  "excel/fixtures/stress-rollover-override-fee-simple.ore",
  "excel/fixtures/stress-rollover-override-profile.ore",
];
for (const f of BRIDGE_NOT_FOOTING) {
  KNOWN_FAILURES.set(`noi-bridge-as-printed :: ${f}`,
    "Printed bridge lines do not sum to effective gross revenue: free rent and absorption vacancy are memo lines already netted out of scheduledBaseRent.");
}

// -------------------------------------------------------------- helpers

const stubWarnings = { list: [], add() {} };
const horizonOf = (deal) => {
  const dcf = deal.valuation?.dcf;
  const H = dcf ? (dcf.holdPeriodMonths ?? dcf.holdPeriodYears * 12) : 12;
  return { H, horizon: Math.max(H + 36, 48) };
};
const sum = (a, from, to) => {
  let s = 0;
  for (let i = from; i < Math.min(a.length, to); i++) s += a[i];
  return s;
};

// Register one law over one file. A known failure must fail; anything else must pass.
function law(id, path, body) {
  const key = `${id} :: ${rel(path)}`;
  test(key, () => {
    const known = KNOWN_FAILURES.get(key);
    let failure = null;
    try { body(); } catch (e) { failure = e; }
    if (known) {
      assert.ok(failure, `stale KNOWN_FAILURES entry: ${key} now passes; remove it. Was: ${known}`);
    } else if (failure) {
      throw failure;
    }
  });
}

// Tolerance for sums of independently rounded whole-dollar cells: each rounded
// cell is off by at most 0.5, so n cells can be off by n / 2.
const roundingTol = (n) => n * 0.5 + 0.5;
const near = (a, b, tol, msg) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (diff ${a - b}, tolerance ${tol})`);

// --------------------------------------------------------------- the laws

for (const path of files) {
  const deal = load(path);
  const out = computeAll(deal);
  const { H, horizon } = horizonOf(deal);

  // Law 1: annual table rows add up to the monthly model over the hold.
  law("annual-equals-monthly", path, () => {
    const m = buildModel(clone(deal), horizon, { list: [], add() {} });
    const rows = out.cashFlows.annual;
    const cols = [
      ["scheduledBaseRent", m.sched, 1],
      ["freeRent", m.free, -1],
      ["expenseRecoveries", m.recoveries, 1],
      ...(rows[0].otherIncome === undefined ? [] : [["otherIncome", m.otherIncome, 1]]),
      ["generalVacancy", m.generalVacancyLoss, -1],
      ["creditLoss", m.creditLoss, -1],
      ["effectiveGrossRevenue", m.egr, 1],
      ["operatingExpenses", m.opexFixed, -1],
      ["managementFee", m.mgmtFee, -1],
      ["noi", m.noi, 1],
      ["belowTheLine", m.belowLine, -1],
      ["tiCosts", m.ti, -1],
      ["lcCosts", m.lc, -1],
      ["cashFlow", m.cashFlow, 1],
    ];
    for (const [field, series, sign] of cols) {
      const fromRows = rows.reduce((s, r) => s + r[field], 0);
      near(fromRows, sign * sum(series, 0, H), roundingTol(rows.length), `${field}: annual rows vs monthly sum`);
    }
    const absorb = -(sum(m.pot, 0, H) - sum(m.sched, 0, H) - sum(m.free, 0, H));
    near(rows.reduce((s, r) => s + r.absorptionVacancy, 0), absorb, roundingTol(rows.length), "absorptionVacancy");
    assert.equal(rows.reduce((s, r) => s + r.months, 0), H, "annual rows cover exactly the hold");
  });

  // Law 2: the NOI bridge adds up. Year-1 parts sum to year-1 NOI, EGR minus
  // operating costs is NOI, and the bridge matches the first annual row.
  // 2a reads the bridge the way it is printed, every revenue line summed. The
  // engine's own footing is 2b: scheduledBaseRent is rent collected, already
  // net of free rent and absorption vacancy, which are memo lines (potential
  // rent = collected + free rent + absorption vacancy, checked in 2c).
  law("noi-bridge-as-printed", path, () => {
    const b = out.noiBridgeYear1;
    near(
      b.scheduledBaseRent + b.freeRent + b.absorptionVacancy + b.expenseRecoveries + (b.otherIncome ?? 0) + b.generalVacancy + b.creditLoss,
      b.effectiveGrossRevenue, 3, "printed revenue lines vs effectiveGrossRevenue");
  });
  law("noi-bridge", path, () => {
    const b = out.noiBridgeYear1;
    near(
      b.scheduledBaseRent + b.expenseRecoveries + (b.otherIncome ?? 0) + b.generalVacancy + b.creditLoss,
      b.effectiveGrossRevenue, 3, "collected rent + recoveries - vacancy - credit loss vs effectiveGrossRevenue");
    near(b.effectiveGrossRevenue + b.operatingExpenses + b.managementFee, b.noi, 2, "EGR minus opex minus fee vs NOI");
    near(b.noi + b.belowTheLine + (b.capitalItems ?? 0) + b.tiCosts + b.lcCosts, b.cashFlow, 2, "NOI after below-the-line, TI, LC vs cash flow");
    near(b.noi, out.noi.year1NOI, 1, "bridge NOI vs noi.year1NOI");
    for (const k of Object.keys(b)) assert.equal(b[k], out.cashFlows.annual[0][k], `bridge ${k} vs annual row 1`);
  });
  law("potential-rent-reconciles", path, () => {
    const m = buildModel(clone(deal), horizon, { list: [], add() {} });
    const b = out.noiBridgeYear1;
    near(b.scheduledBaseRent - b.freeRent - b.absorptionVacancy, sum(m.pot, 0, 12), 3,
      "collected + free rent + absorption vacancy vs potential rent");
  });

  // Law 3: direct-cap value strictly falls as the cap rate rises.
  if (deal.valuation?.directCap) {
    law("direct-cap-monotone", path, () => {
      const caps = [0, 0.25, 0.5, 1].map((d) => deal.valuation.directCap.capRatePercent + d);
      const values = caps.map((c) => {
        const d = clone(deal);
        d.valuation.directCap.capRatePercent = c;
        return computeAll(d).directCap.indicatedValue;
      });
      for (let i = 1; i < values.length; i++) {
        assert.ok(values[i] < values[i - 1], `cap ${caps[i]} value ${values[i]} not below cap ${caps[i - 1]} value ${values[i - 1]}`);
      }
      assert.equal(values[0], out.directCap.indicatedValue, "unvaried copy reproduces the base value");
    });
  }

  if (deal.valuation?.dcf && out.dcf) {
    // Law 4: DCF value falls as the discount rate rises (both rates move together).
    law("dcf-discount-monotone", path, () => {
      const base = deal.valuation.dcf;
      const values = [0, 0.5, 1, 2].map((d) => {
        const x = clone(deal);
        x.valuation.dcf.discountRatePercent = base.discountRatePercent + d;
        if (base.reversionDiscountRatePercent != null) x.valuation.dcf.reversionDiscountRatePercent = base.reversionDiscountRatePercent + d;
        return computeAll(x).dcf.indicatedValue;
      });
      for (let i = 1; i < values.length; i++) {
        assert.ok(values[i] < values[i - 1], `value ${values[i]} at +step ${i} not below ${values[i - 1]}`);
      }
    });

    // Law 4b: when the terminal value is a capped NOI, DCF value falls as the exit cap rises.
    if (deal.valuation.dcf.terminalValue.method === "direct_cap") {
      law("dcf-exit-cap-monotone", path, () => {
        const c0 = deal.valuation.dcf.terminalValue.capRatePercent;
        const values = [0, 0.25, 0.5, 1].map((d) => {
          const x = clone(deal);
          x.valuation.dcf.terminalValue.capRatePercent = c0 + d;
          return computeAll(x).dcf.indicatedValue;
        });
        for (let i = 1; i < values.length; i++) {
          assert.ok(values[i] < values[i - 1], `value ${values[i]} at exit cap step ${i} not below ${values[i - 1]}`);
        }
      });
    }

    // Law 5: NPV at the reported IRR is about zero. The IRR is rounded to two
    // places (0.005 percentage points either way), so exact zero is not
    // expected. The law: NPV just below the reported IRR is non-negative and
    // NPV just above it is non-positive, i.e. the true root lies within the
    // rounding band. The dollar epsilon covers float noise in the sums.
    if (out.returns.unlevered) {
      law("irr-zeroes-npv", path, () => {
        const m = buildModel(clone(deal), horizon, { list: [], add() {} });
        const price = deal.valuation.purchasePrice;
        const cost = price * (1 + (deal.valuation.acquisitionCostsPercent ?? 0) / 100);
        const cf = [-cost];
        for (let t = 0; t < H; t++) cf.push(m.cashFlow[t]);
        cf[H] += out.dcf.terminalNet;
        const annual = deal.valuation.dcf?.irrConvention === "annual_cash_flows";
        bandCheck(cf, out.returns.unlevered.irrPercent, "unlevered", annual);

        if (out.returns.levered) {
          const debt = buildDebt(clone(deal), m, H, { list: [], add() {} }, () => out.concluded?.value ?? null);
          const eq0 = cost - debt.netProceeds;
          const cl = [-eq0];
          for (let t = 0; t < H; t++) cl.push(m.cashFlow[t] - debt.service[t]);
          cl[H] += out.dcf.terminalNet - (debt.balance[H - 1] ?? 0);
          // A loan above cost (sizing-above-price) returns equity at funding: no sign change, no IRR.
          if (eq0 > 0) bandCheck(cl, out.returns.levered.irrPercent, "levered", annual);
          else assert.equal(out.returns.levered.irrPercent, null, "levered IRR is null when the loan exceeds cost");
        }
      });
    }
  }

  // Law 6: a fully amortizing loan reaches zero. Vary the loan in a copy so it
  // amortizes over 36 months with no interest-only period, then require the
  // balance to hit zero on the last payment and never go negative or rise.
  if (deal.debt && out.debt) {
    law("debt-amortizes-to-zero", path, () => {
      const x = clone(deal);
      x.debt.amortizationMonths = 36;
      x.debt.interestOnlyMonths = 0;
      const m = buildModel(clone(x), horizon, { list: [], add() {} });
      const debt = buildDebt(x, m, H, { list: [], add() {} }, () => out.concluded?.value ?? null);
      const last = debt.fundingMonth + 35;
      assert.ok(last < debt.balance.length, "horizon long enough to see the last payment");
      assert.ok(Math.abs(debt.balance[last]) < 0.01, `balance after 36 payments is ${debt.balance[last]}`);
      for (let t = debt.fundingMonth + 1; t < debt.balance.length; t++) {
        assert.ok(debt.balance[t] <= debt.balance[t - 1] + 1e-6, `balance rose at month ${t}`);
        assert.ok(debt.balance[t] > -0.01, `balance negative at month ${t}`);
      }
      // Original loan: the balance never rises and never goes negative either.
      const m0 = buildModel(clone(deal), horizon, { list: [], add() {} });
      const d0 = buildDebt(clone(deal), m0, H, { list: [], add() {} }, () => out.concluded?.value ?? null);
      for (let t = d0.fundingMonth + 1; t < d0.balance.length; t++) {
        assert.ok(d0.balance[t] <= d0.balance[t - 1] + 1e-6 && d0.balance[t] > -0.01, `original loan balance out of range at month ${t}`);
      }
    });
  }

  // Law 7: the sensitivity grid's centre cell equals the headline DCF value.
  // Grid rows run over discount rates, columns over exit caps; centre is [2][2]
  // (or [2][0] when the terminal value is not capped and the grid has one column).
  if (out.sensitivity && out.dcf) {
    law("sensitivity-centre", path, () => {
      const s = out.sensitivity;
      const col = s.exitCapRatesPercent ? 2 : 0;
      near(s.values[2][col], out.dcf.indicatedValue, 1, "centre cell vs dcf.indicatedValue");
    });
    // Grid shape: value falls down the rows (higher discount) and across the columns (higher cap).
    law("sensitivity-monotone", path, () => {
      const v = out.sensitivity.values;
      for (let r = 1; r < v.length; r++) for (let c = 0; c < v[r].length; c++) {
        assert.ok(v[r][c] < v[r - 1][c], `row ${r} col ${c} not below row ${r - 1}`);
      }
      for (let r = 0; r < v.length; r++) for (let c = 1; c < v[r].length; c++) {
        assert.ok(v[r][c] < v[r][c - 1], `row ${r} col ${c} not below col ${c - 1}`);
      }
    });
  }
}

function bandCheck(cf, irrPercent, label, annual) {
  assert.notEqual(irrPercent, null, `${label} IRR present`);
  const npvAt = (annualPct) => {
    // Annual IRR assigns each cash flow to year-end, including a partial final year.
    return cf.reduce((s, c, t) => s + c / Math.pow(1 + annualPct / 100, annual ? Math.ceil(t / 12) : t / 12), 0);
  };
  const eps = 1; // dollars
  const lo = npvAt(irrPercent - 0.005);
  const hi = npvAt(irrPercent + 0.005);
  assert.ok(lo >= -eps, `${label}: NPV at IRR - 0.005 is ${lo}, expected >= 0`);
  assert.ok(hi <= eps, `${label}: NPV at IRR + 0.005 is ${hi}, expected <= 0`);
}

// ----------------------------------------------------- Law 8: portfolio

{
  const exampleFiles = files.filter((f) => f.startsWith(join(root, "examples")));
  const entries = exampleFiles.map((f) => ({ label: basename(f, ".ore"), deal: load(f) }));
  const solo = entries.map((e) => computeAll(e.deal));
  const pf = computePortfolio(entries);

  test("portfolio-totals :: examples combined", () => {
    assert.equal(pf.dealCount, entries.length);
    const tot = (f) => solo.reduce((s, o) => s + f(o), 0);
    const exact = (name, got, want) => near(got, want, roundingTol(entries.length), name);
    exact("buildingSF", pf.totals.buildingSF, tot((o) => o.occupancy.buildingSF));
    exact("occupiedSF", pf.totals.occupiedSF, tot((o) => o.occupancy.occupiedSF));
    exact("vacantSF", pf.totals.vacantSF, tot((o) => o.occupancy.vacantSF));
    exact("inPlaceAnnualBaseRent", pf.totals.inPlaceAnnualBaseRent, tot((o) => o.rent.inPlaceAnnualBaseRent));
    exact("year1NOI", pf.totals.year1NOI, tot((o) => o.noi.year1NOI));
    exact("concludedValue", pf.totals.concludedValue, tot((o) => o.concluded.value ?? 0));
    const priced = entries.reduce((s, e) => s + (e.deal.valuation?.purchasePrice ?? 0), 0);
    exact("purchasePrice", pf.totals.purchasePrice, priced);
    // members listed in the roll-up match their standalone runs
    pf.deals.forEach((d, i) => {
      assert.equal(d.label, entries[i].label);
      assert.equal(d.year1NOI, solo[i].noi.year1NOI, `${d.label} year1NOI`);
      assert.equal(d.concludedValue, solo[i].concluded.value, `${d.label} concludedValue`);
    });
    // portfolio annual NOI equals the sum of the members' own annual NOI, year by year
    pf.cashFlows.annual.forEach((row, y) => {
      const members = solo.reduce((s, o) => s + (o.cashFlows.annual[y]?.noi ?? 0), 0);
      near(row.noi, members, roundingTol(entries.length) + 1, `portfolio year ${y + 1} NOI vs member sum`);
    });
  });
}
