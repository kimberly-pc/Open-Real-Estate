// statedSummary: what a file claims, checked against what the engine computes.
// Every figure here is synthetic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { computeAll } from "../engine/dist/index.js";
import { dealTape, tapeToTSV } from "./tape.mjs";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const fixture = fileURLToPath(new URL("../excel/fixtures/stress-stated-summary.ore", import.meta.url));
const load = () => JSON.parse(readFileSync(fixture, "utf8"));

// The fixture deal carrying only the claims given.
function claiming(claims, period = "year1") {
  const deal = load();
  deal.statedSummary = { basis: "unknown", period, ...claims };
  return deal;
}

const base = computeAll(claiming({}));
const check = (claims, period) => computeAll(claiming(claims, period));
const variances = (out) => out.warnings.filter((w) => w.code === "stated_summary_variance");

function runCli(t, deal) {
  const dir = mkdtempSync(join(tmpdir(), "ore-claims-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "claims.ore");
  writeFileSync(path, JSON.stringify(deal));
  return (...args) => spawnSync(process.execPath, [cli, ...args, path], { encoding: "utf8" });
}

test("claims outside tolerance are flagged by compute, validate and summarize", (t) => {
  const deal = claiming({ noi: base.noi.year1NOI * 1.1, dcfValue: base.dcf.indicatedValue * 1.1 });
  const out = computeAll(deal);
  assert.equal(out.statedSummaryCheck.noi.status, "outside_tolerance");
  assert.equal(out.statedSummaryCheck.dcfValue.status, "outside_tolerance");
  assert.equal(variances(out).length, 2);

  const run = runCli(t, deal);
  const validated = run("validate");
  assert.equal(validated.status, 0, "a mismatch is a warning, not a failure");
  assert.match(validated.stdout, /PASS/);
  assert.match(validated.stdout, /stated_summary_variance: NOI/);
  assert.match(validated.stdout, /stated_summary_variance: DCF value/);
  assert.match(run("summarize").stdout, /DIFFERS\s+NOI: file says/);
  assert.equal(JSON.parse(run("summarize", "--json").stdout).statedSummaryCheck.noi.status, "outside_tolerance");
});

test("claims inside tolerance raise no warning", (t) => {
  const claims = {
    noi: base.noi.year1NOI,
    stabilizedAtMarketNOI: base.noi.stabilizedAtMarketNOI,
    concludedValue: base.concluded.value,
    directCapValue: base.directCap.indicatedValue,
    dcfValue: Math.round(base.dcf.indicatedValue * 1.019),
    unleveredIrrPercent: base.returns.unlevered.irrPercent + 0.25,
    leveredIrrPercent: base.returns.levered.irrPercent,
  };
  const out = check(claims);
  assert.equal(variances(out).length, 0);
  for (const key of Object.keys(claims)) assert.equal(out.statedSummaryCheck[key].status, "within_tolerance", key);
  assert.match(runCli(t, claiming(claims))("validate").stdout, /stated_summary_ok: NOI/);
});

test("no statedSummary: no result block and no extra output", (t) => {
  const deal = load();
  delete deal.statedSummary;
  assert.equal("statedSummaryCheck" in computeAll(deal), false);
  const run = runCli(t, deal);
  assert.doesNotMatch(run("validate").stdout, /stated_summary/);
  assert.doesNotMatch(run("summarize").stdout, /Stated claims/);
  assert.equal("statedSummaryCheck" in JSON.parse(run("summarize", "--json").stdout), false);

  const empty = check({});
  assert.deepEqual(empty.statedSummaryCheck, { basis: "unknown", period: "year1" });
});

test("a figure for another period is not held against Year 1", () => {
  const wild = { noi: base.noi.year1NOI * 2, grossPotentialRent: 1, capRatePercent: 20 };
  for (const period of ["trailing12", "unknown"]) {
    const out = check(wild, period);
    for (const key of Object.keys(wild)) assert.equal(out.statedSummaryCheck[key].status, "not_comparable", `${period} ${key}`);
    assert.equal(variances(out).length, 0);
  }
  // A stabilized claim is held against stabilized NOI, not Year 1.
  assert.notEqual(base.noi.stabilizedAtMarketNOI, base.noi.year1NOI);
  const stabilized = check({ noi: base.noi.stabilizedAtMarketNOI, grossPotentialRent: 1 }, "stabilized_at_market");
  assert.equal(stabilized.statedSummaryCheck.noi.computed, base.noi.stabilizedAtMarketNOI);
  assert.equal(stabilized.statedSummaryCheck.grossPotentialRent.status, "not_comparable");
  assert.equal(variances(stabilized).length, 0);
});

test("a file-set tolerance is applied and labelled", () => {
  const noi = base.noi.year1NOI * 1.05;
  assert.equal(check({ noi }).statedSummaryCheck.noi.toleranceSource, "default");
  const wide = check({ noi, tolerancePercent: { noi: 6 } }).statedSummaryCheck.noi;
  assert.deepEqual([wide.status, wide.toleranceSource], ["within_tolerance", "file"]);
  const exact = check({ noi: base.noi.year1NOI + 1, tolerancePercent: { noi: 0 } }).statedSummaryCheck.noi;
  assert.equal(exact.status, "outside_tolerance");
  const points = check({ unleveredIrrPercent: base.returns.unlevered.irrPercent + 1, tolerancePoints: { unleveredIrrPercent: 1 } });
  assert.equal(points.statedSummaryCheck.unleveredIrrPercent.status, "within_tolerance");
});

test("claimed value is held against the computed value, not a producer-stated one", () => {
  const deal = claiming({ concludedValue: 30_000_000 });
  deal.valuation.reconciliation = { concludedValue: 30_000_000 };
  const out = computeAll(deal);
  assert.equal(out.concluded.value, 30_000_000);
  assert.equal(out.statedSummaryCheck.concludedValue.computed, base.concluded.value);
  assert.equal(out.statedSummaryCheck.concludedValue.status, "outside_tolerance");
});

// The claimed concluded value is held against the value of the file's primary method.
function withPrimary(primaryMethod, claim, edit) {
  const deal = claiming({ concludedValue: claim });
  deal.valuation.reconciliation = { concludedValue: 1_000_000, ...(primaryMethod ? { primaryMethod } : {}) };
  if (edit) edit(deal);
  return computeAll(deal);
}
const dcfValue = base.dcf.indicatedValue, capValue = base.directCap.indicatedValue;

test("concluded value: a dcf primary is held against the DCF value", () => {
  assert.notEqual(Math.round(dcfValue), Math.round(capValue));
  const same = withPrimary("dcf", dcfValue).statedSummaryCheck.concludedValue;
  assert.equal(same.status, "within_tolerance");
  assert.equal(same.computed, Math.round(dcfValue));
  const other = withPrimary("dcf", capValue).statedSummaryCheck.concludedValue;
  assert.equal(other.status, "outside_tolerance");
  assert.equal(other.computed, Math.round(dcfValue));
});

test("concluded value: a direct_cap primary is held against the direct cap value", () => {
  const same = withPrimary("direct_cap", capValue).statedSummaryCheck.concludedValue;
  assert.equal(same.status, "within_tolerance");
  assert.equal(same.computed, Math.round(capValue));
  const other = withPrimary("direct_cap", dcfValue).statedSummaryCheck.concludedValue;
  assert.equal(other.status, "outside_tolerance");
});

test("concluded value: a sales_comparison or cost primary is not comparable, with no warning", () => {
  for (const primary of ["sales_comparison", "cost"]) {
    for (const claim of [dcfValue, capValue, 1]) {
      const out = withPrimary(primary, claim);
      const c = out.statedSummaryCheck.concludedValue;
      assert.equal(c.status, "not_comparable", primary);
      assert.equal(c.computed, null);
      assert.equal(c.variance, null);
      assert.match(c.reason, new RegExp(`primary valuation method is ${primary}, which the engine does not compute`));
      assert.equal(variances(out).length, 0, primary);
    }
  }
});

test("concluded value: a primary that is not computable is not swapped for the other method", () => {
  const noDcf = withPrimary("dcf", capValue, (d) => { delete d.valuation.dcf; }).statedSummaryCheck.concludedValue;
  assert.equal(noDcf.status, "not_comparable");
  assert.match(noDcf.reason, /primary valuation method \(dcf\) is not computable/);
  const noCap = withPrimary("direct_cap", dcfValue, (d) => { delete d.valuation.directCap; }).statedSummaryCheck.concludedValue;
  assert.equal(noCap.status, "not_comparable");
  assert.match(noCap.reason, /primary valuation method \(direct_cap\) is not computable/);
});

test("concluded value: with no primary method named the engine's own default applies (DCF)", () => {
  const c = withPrimary(undefined, dcfValue).statedSummaryCheck.concludedValue;
  assert.equal(c.status, "within_tolerance");
  assert.equal(c.computed, Math.round(dcfValue));
});

test("a primary method changes no computed figure", () => {
  for (const primary of ["dcf", "direct_cap", "sales_comparison", "cost"]) {
    const out = withPrimary(primary, 1);
    assert.deepEqual(out.dcf, base.dcf, primary);
    assert.deepEqual(out.directCap, base.directCap, primary);
    assert.deepEqual(out.noi, base.noi, primary);
  }
});

test("zero figures and missing inputs do not divide by zero or raise false flags", () => {
  const deal = claiming({ noi: 0, capRatePercent: 0, askingPrice: 0, otherIncome: 0 });
  const c = computeAll(deal).statedSummaryCheck;
  assert.equal(c.capRatePercent.status, "not_comparable");
  assert.equal(c.otherIncome.status, "not_comparable");
  assert.equal(c.noi.status, "outside_tolerance");

  const bare = claiming({ dcfValue: 1, directCapValue: 1, concludedValue: 1, unleveredIrrPercent: 1, capRatePercent: 5 });
  delete bare.valuation.dcf;
  delete bare.valuation.directCap;
  delete bare.valuation.purchasePrice;
  delete bare.debt;
  const out = computeAll(bare);
  for (const key of ["dcfValue", "directCapValue", "concludedValue", "unleveredIrrPercent", "capRatePercent"]) {
    assert.equal(out.statedSummaryCheck[key].status, "not_comparable", key);
    assert.ok(out.statedSummaryCheck[key].reason, key);
  }
  assert.equal(variances(out).length, 0);
});

test("a period outside the list is not comparable and says why (file not schema-checked)", () => {
  const out = computeAll(claiming({ noi: 1, grossPotentialRent: 2, capRatePercent: 5 }, "t12"));
  for (const key of ["noi", "grossPotentialRent", "capRatePercent"]) {
    assert.equal(out.statedSummaryCheck[key].status, "not_comparable", key);
    assert.match(out.statedSummaryCheck[key].reason ?? "", /period/, key);
  }
  assert.equal(variances(out).length, 0);
});

test("a period named like an object property is not comparable and says why", () => {
  for (const period of ["constructor", "toString", "__proto__"]) {
    const out = computeAll(claiming({ noi: 1 }, period));
    assert.equal(out.statedSummaryCheck.noi.status, "not_comparable", period);
    assert.match(out.statedSummaryCheck.noi.reason ?? "", /period/, period);
  }
});

test("claims never move a computed figure", () => {
  const without = load();
  delete without.statedSummary;
  const strip = ({ statedSummaryCheck, warnings, ...rest }) => rest;
  assert.deepEqual(strip(computeAll(load())), strip(computeAll(without)));
});

test("the schema rejects a basis or period outside its list, and unknown claim keys", (t) => {
  for (const bad of [{ basis: "estimate" }, { basis: "broker_estimate" }, { period: "t12" }, { noy: 1 }, { tolerancePercent: { noi: -1 } }]) {
    const deal = claiming({});
    Object.assign(deal.statedSummary, bad);
    assert.equal(runCli(t, deal)("validate").status, 1, JSON.stringify(bad));
  }
});

test("the claimed block survives file to tape and back unchanged", (t) => {
  const deal = load();
  // rebuild the block from the tape's path/value rows
  const back = {};
  for (const { path, value } of dealTape(deal, null)) {
    if (!path.startsWith("statedSummary.")) continue;
    const keys = path.split(".").slice(1);
    let at = back;
    for (const k of keys.slice(0, -1)) at = at[k] ??= {};
    at[keys.at(-1)] = value;
  }
  assert.deepEqual(back, deal.statedSummary);
  assert.match(tapeToTSV(dealTape(deal, null)), /statedSummary\.tolerancePercent\.effectiveGrossRevenue\t10\n/);
  assert.equal(runCli(t, deal)("tape").status, 0);
});
