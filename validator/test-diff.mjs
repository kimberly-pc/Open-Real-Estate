import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { diffDeals, formatDiffText, applyGroupPatch } from "./diff.mjs";
import { computeAll } from "../engine/dist/index.js";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const root = fileURLToPath(new URL("..", import.meta.url));

function loadExample(name) {
  return JSON.parse(readFileSync(join(root, "examples", name), "utf8"));
}

test("identical deals produce zero diff and zero impact", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const target = structuredClone(base);

  const res = diffDeals(base, target);
  assert.equal(res.identical, true);
  assert.equal(res.changes.length, 0);
  assert.equal(res.summary.totalChanges, 0);
  assert.equal(res.impact, null);

  const resImpact = diffDeals(base, target, { impact: true });
  assert.equal(resImpact.identical, true);
  assert.equal(resImpact.impact.totalDelta.deltaYear1NOI, 0);
  assert.equal(resImpact.impact.totalDelta.deltaDcfValue, 0);
  assert.equal(resImpact.impact.totalDelta.deltaDirectCapValue, 0);
  assert.equal(resImpact.impact.groups.length, 0);
  assert.equal(resImpact.impact.interactionResidual.deltaDcfValue, 0);
});

test("reordered domain arrays with identical IDs produce zero diff", () => {
  const base = loadExample("multi-tenant-infill.ore");
  // Add extra parcel, freeRent, rentSteps/schedule, options, vacantSuites to test all keyed arrays
  base.property.parcels.push({ apn: "8577-014-022", landAcres: 1.2, zoning: "M-1" });
  base.rentRoll.vacantSuites.push({ suite: "500", sf: 3000, spaceType: "small_bay" });
  base.rentRoll.leases[0].baseRent.schedule.push({ startDate: "2027-04-01", amount: 1.36 });
  base.rentRoll.leases[0].freeRent = [
    { startDate: "2026-07-01", endDate: "2026-07-31", percentAbated: 100 },
    { startDate: "2027-07-01", endDate: "2027-07-31", percentAbated: 50 },
  ];
  base.rentRoll.leases[0].options = [
    { type: "renewal", exerciseNoticeDate: "2027-09-30", renewalTermMonths: 60 },
    { type: "termination", exerciseNoticeDate: "2027-03-31" },
  ];

  const target = structuredClone(base);
  // Reverse every keyed array
  target.rentRoll.leases.reverse();
  target.rentRoll.vacantSuites.reverse();
  target.expenses.items.reverse();
  target.property.parcels.reverse();
  target.rentRoll.leases.find((l) => l.leaseId === "L-100").baseRent.schedule.reverse();
  target.rentRoll.leases.find((l) => l.leaseId === "L-100").freeRent.reverse();
  target.rentRoll.leases.find((l) => l.leaseId === "L-100").options.reverse();

  const res = diffDeals(base, target);
  // No change records; the reversed rent schedule, which the engine reads in order, is warned about.
  assert.deepEqual(res.warnings.map((w) => w.path), ["rentRoll.leases[L-100].baseRent.schedule"]);
  assert.equal(res.changes.length, 0);
});

test("added, removed, and changed leases, expenses, and fallbacks emit typed records with groups", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);

  // Modify L-100 rent
  target.rentRoll.leases[0].baseRent.schedule[0].amount = 1.40;
  // Remove L-200
  target.rentRoll.leases = target.rentRoll.leases.filter((l) => l.leaseId !== "L-200");
  // Add L-400
  target.rentRoll.leases.push({
    leaseId: "L-400",
    tenant: { name: "Synthetic Tenant Co" },
    suite: "400",
    leasedSF: 14200,
    commencementDate: "2026-06-01",
    expirationDate: "2031-05-31",
    baseRent: { unit: "per_sf_per_month", schedule: [{ startDate: "2026-06-01", amount: 1.5 }] },
    reimbursement: { structure: "nnn" },
  });
  // Modify E-TAX
  target.expenses.items[0].amount = 210000;
  // Remove E-UTIL
  target.expenses.items = target.expenses.items.filter((e) => e.expenseId !== "E-UTIL");
  // Add new expense using itemId fallback (and another using name fallback)
  target.expenses.items.push({
    itemId: "E-SEC",
    name: "Security Patrol",
    amount: 12000,
    amountUnit: "total_per_year",
    recoverable: true,
  });

  const res = diffDeals(base, target);
  assert.equal(res.identical, false);

  const byPath = new Map(res.changes.map((c) => [c.path, c]));

  const l100 = byPath.get("rentRoll.leases[L-100].baseRent.schedule[2026-04-01].amount");
  assert.ok(l100);
  assert.equal(l100.kind, "changed");
  assert.equal(l100.before, 1.31);
  assert.equal(l100.after, 1.40);
  assert.equal(l100.group, "lease:L-100");

  const l200 = byPath.get("rentRoll.leases[L-200]");
  assert.ok(l200);
  assert.equal(l200.kind, "removed");
  assert.equal(l200.before.leaseId, "L-200");
  assert.equal(l200.after, null);
  assert.equal(l200.group, "lease:L-200");

  const l400 = byPath.get("rentRoll.leases[L-400]");
  assert.ok(l400);
  assert.equal(l400.kind, "added");
  assert.equal(l400.before, null);
  assert.equal(l400.after.leaseId, "L-400");
  assert.equal(l400.group, "lease:L-400");

  const eTax = byPath.get("expenses.items[E-TAX].amount");
  assert.ok(eTax);
  assert.equal(eTax.kind, "changed");
  assert.equal(eTax.before, 198000);
  assert.equal(eTax.after, 210000);
  assert.equal(eTax.group, "expense:E-TAX");

  const eUtil = byPath.get("expenses.items[E-UTIL]");
  assert.ok(eUtil);
  assert.equal(eUtil.kind, "removed");
  assert.equal(eUtil.group, "expense:E-UTIL");

  const eSec = byPath.get("expenses.items[E-SEC]");
  assert.ok(eSec);
  assert.equal(eSec.kind, "added");
  assert.equal(eSec.group, "expense:E-SEC");

});

test("impact attribution bridge reconciles to the penny on single-tenant-nnn.ore", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const target = structuredClone(base);

  // Multi-group changes that interact nonlinearly (rent + expenses + cap/discount + debt + market profile)
  target.rentRoll.leases[0].baseRent.schedule[0].amount = 1.52;        // lease:L-001
  target.expenses.items[0].amount = 195000;                            // expense:E-TAX
  target.valuation.dcf.discountRatePercent = 7.25;                     // valuation
  target.valuation.directCap.capRatePercent = 5.75;                    // valuation
  target.debt.interestRatePercent = 6.25;                              // debt
  target.marketAssumptions.leasingProfiles.warehouse.marketRent.amount = 1.65; // leasingProfile:warehouse

  const res = diffDeals(base, target, { impact: true });
  assert.equal(res.identical, false);
  assert.ok(res.impact);
  assert.equal(res.impact.groups.length, 5);

  // Check exact bridge reconciliation for every metric
  const metrics = [
    "deltaYear1NOI",
    "deltaDcfValue",
    "deltaDirectCapValue",
    "deltaUnleveredIRR",
    "deltaLeveredIRR",
  ];
  for (const m of metrics) {
    const total = res.impact.totalDelta[m];
    const residual = res.impact.interactionResidual[m];
    assert.ok(total != null, `${m} totalDelta should be present`);
    const sumGroups = res.impact.groups.reduce((s, g) => s + g[m], 0);
    const reconciled = Math.round((sumGroups + residual) * 100) / 100;
    assert.equal(reconciled, total, `${m}: sum(${sumGroups}) + residual(${residual}) !== total(${total})`);
  }

  // Verify descending sort by the larger value change
  const size = (g) => Math.max(Math.abs(g.deltaDcfValue), Math.abs(g.deltaDirectCapValue));
  const mags = res.impact.groups.map(size);
  for (let i = 1; i < mags.length; i++) {
    assert.ok(mags[i - 1] >= mags[i], `Groups not sorted descending: ${mags}`);
  }

  // Verify changes array is also sorted by group impact descending
  const groupMag = new Map(res.impact.groups.map((g) => [g.group, size(g)]));
  for (let i = 1; i < res.changes.length; i++) {
    assert.ok(groupMag.get(res.changes[i - 1].group) >= groupMag.get(res.changes[i].group));
  }

  // Verify debt change affects levered IRR but not Year 1 NOI or DCF Value
  const debtGroup = res.impact.groups.find((g) => g.group === "debt");
  assert.equal(debtGroup.deltaYear1NOI, 0);
  assert.equal(debtGroup.deltaDcfValue, 0);
  assert.ok(debtGroup.deltaLeveredIRR < 0);
});

test("every changed group is evaluated, however many there are", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  for (let i = 0; i < 26; i++) {
    const item = { expenseId: `E-A${i}`, name: `Line ${i}`, amount: 1, amountUnit: "total_per_year", recoverable: false };
    base.expenses.items.push(item);
    target.expenses.items.push({ ...item, amount: 2 });
  }
  target.valuation.dcf.discountRatePercent += 2;

  const res = diffDeals(base, target, { impact: true });
  assert.equal(res.impact.groups.length, 27);
  assert.equal(res.impact.groups[0].group, "valuation");
  assert.equal(res.changes[0].group, "valuation");
});

test("a whole keyed collection added or removed carries its own effect", () => {
  const cases = [
    ["rentRoll", (d) => delete d.rentRoll.vacantSuites],
    ["rentRoll", (d) => delete d.rentRoll.leases],
    ["expenses", (d) => delete d.expenses.items],
    ["marketAssumptions", (d) => delete d.marketAssumptions.leasingProfiles],
  ];
  let measured = 0;
  for (const [group, drop] of cases) {
    const full = loadExample("multi-tenant-infill.ore");
    const without = structuredClone(full);
    drop(without);
    for (const [a, b] of [[full, without], [without, full]]) {
      try {
        computeAll(a);
        computeAll(b);
      } catch {
        continue; // the engine cannot run a deal with no lease list
      }
      const res = diffDeals(a, b, { impact: true });
      assert.deepEqual(res.impact.groups.map((g) => g.group), [group]);
      assert.equal(res.impact.groups[0].deltaDcfValue, res.impact.totalDelta.deltaDcfValue);
      assert.equal(res.impact.groups[0].deltaYear1NOI, res.impact.totalDelta.deltaYear1NOI);
      measured++;
    }
  }
  assert.ok(measured >= 6, `only ${measured} cases ran`);
});

test("a direct-cap change outranks a tiny DCF change and is shown", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  target.valuation.directCap.capRatePercent += 1;
  target.rentRoll.leases[0].baseRent.schedule[0].amount += 0.01;

  const res = diffDeals(base, target, { impact: true });
  assert.equal(res.impact.groups[0].group, "valuation");
  assert.equal(res.impact.groups[0].deltaDcfValue, 0);
  const shown = Math.abs(res.impact.groups[0].deltaDirectCapValue).toLocaleString("en-US");
  const row = formatDiffText(res, "a", "b").split("\n").find((l) => l.includes("valuation.directCap.capRatePercent"));
  assert.ok(row.includes(shown), row);
});

test("a group whose value can be computed on one side only is listed first as not ranked", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  delete target.valuation.directCap;
  target.valuation.methods = target.valuation.methods.filter((m) => m !== "direct_cap");
  target.rentRoll.leases[0].baseRent.schedule[0].amount = 1.45;

  const res = diffDeals(base, target, { impact: true });
  assert.equal(res.impact.groups[0].group, "valuation");
  assert.match(res.impact.groups[0].unranked, /direct cap value/);
  assert.equal(res.impact.groups[1].unranked, null);
  assert.match(formatDiffText(res, "a", "b"), /Not ranked: valuation/);
  // The attribution table carries levered IRR.
  assert.match(formatDiffText(res, "a", "b"), /Δ Lev IRR/);
});

test("ids and profile names with brackets or dots keep their effect", () => {
  const base = loadExample("multi-tenant-infill.ore");
  base.rentRoll.leases[0].leaseId = "L[1]";
  const profiles = base.marketAssumptions.leasingProfiles;
  const [name] = Object.keys(profiles);
  base.marketAssumptions.leasingProfiles = { "flex.r&d": profiles[name] };
  for (const s of [...base.rentRoll.leases, ...base.rentRoll.vacantSuites]) s.spaceType = "flex.r&d";
  for (const [group, edit] of [
    ["lease:L[1]", (d) => (d.rentRoll.leases[0].baseRent.schedule[0].amount += 0.2)],
    ["leasingProfile:flex.r&d", (d) => (d.marketAssumptions.leasingProfiles["flex.r&d"].marketRent.amount += 0.2)],
  ]) {
    const target = structuredClone(base);
    edit(target);
    const res = diffDeals(base, target, { impact: true });
    assert.equal(res.impact.groups[0].group, group);
    assert.notEqual(res.impact.groups[0].deltaDcfValue, 0);
    assert.equal(res.impact.groups[0].deltaDcfValue, res.impact.totalDelta.deltaDcfValue);
  }
});

test("a reordering the engine can price is warned about, not called identical", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const lease = base.rentRoll.leases[0];
  lease.baseRent.schedule.push({ startDate: "2027-04-01", amount: 1.5 });
  lease.options = [
    { type: "renewal", noticeMonths: 6, rentBasis: "fixed", fixedRent: 0.5 },
    { type: "renewal", noticeMonths: 6, rentBasis: "market" },
  ];
  base.marketAssumptions.growth.expenses = [{ fromYear: 1, annualPercent: 2 }, { fromYear: 3, annualPercent: 9 }];
  base.expenses.items.push({ expenseId: "E-TAX2", name: "Second tax bill", category: "real_estate_taxes", amount: 5000, amountUnit: "total_per_year", recoverable: true });
  base.valuation.purchasePrice ??= 20000000;
  base.valuation.taxReassessment = {};

  const cases = [
    ["rentRoll.leases[L-100].baseRent.schedule", (d) => d.rentRoll.leases[0].baseRent.schedule.reverse()],
    ["rentRoll.leases[L-100].options", (d) => d.rentRoll.leases[0].options.reverse()],
    ["marketAssumptions.growth.expenses", (d) => d.marketAssumptions.growth.expenses.reverse()],
    ["expenses.items", (d) => d.expenses.items.reverse()],
  ];
  for (const [path, reorder] of cases) {
    const target = structuredClone(base);
    reorder(target);
    const res = diffDeals(base, target, { impact: true });
    assert.equal(res.changes.length, 0, path);
    assert.equal(res.identical, false, path);
    assert.deepEqual(res.warnings.map((w) => [w.code, w.path]), [["array_order_changed", path]]);
    // The text report still shows the headline numbers, where the effect appears.
    assert.match(formatDiffText(res, "a", "b"), /Headline Metrics/);
  }
});

test("order-only edits to unordered lists are not changes", () => {
  const base = loadExample("multi-tenant-infill.ore");
  base.rentRoll.vacantSuites = [{ sf: 3000 }, { sf: 1200 }];
  base.rentRoll.leases[0].reimbursement.excludedExpenses = ["E-TAX", "E-CAM"];
  base.rentRoll.leases[0].options = [
    { type: "termination", noticeMonths: 6 },
    { type: "termination", noticeMonths: 6, terminationFee: 10 },
  ];
  base.valuation.directCap.excludeExpenseIds = ["E-TAX", "E-CAM"];
  base.provenance ??= {};
  base.provenance.contacts = [{ name: "A" }, { name: "B" }];
  const target = structuredClone(base);
  target.rentRoll.vacantSuites.reverse();
  target.rentRoll.leases[0].reimbursement.excludedExpenses.reverse();
  target.rentRoll.leases[0].options.reverse();
  target.valuation.directCap.excludeExpenseIds.reverse();
  target.valuation.methods.reverse();
  target.provenance.contacts.reverse();
  const res = diffDeals(base, target);
  assert.deepEqual(res.changes, []);
  assert.equal(res.identical, true);
});

test("a numbered duplicate id never collides with a real id", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const mk = (leaseId, leasedSF) => ({ ...structuredClone(base.rentRoll.leases[0]), leaseId, leasedSF });
  base.rentRoll.leases = [mk("A", 1), mk("A", 2), mk("A#2", 3)];
  const target = structuredClone(base);
  target.rentRoll.leases.pop();
  const res = diffDeals(base, target);
  assert.deepEqual(res.changes.map((c) => [c.kind, c.path]), [["removed", "rentRoll.leases[A#2]"]]);
});

test("CLI diff ignores a byte order mark, rejects non-ORE input and prints help", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ore-diff-bom-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, "diff", ...args], { cwd, encoding: "utf8" });
  const plain = join(root, "examples", "single-tenant-nnn.ore");
  const marked = join(cwd, "bom.ore");
  writeFileSync(marked, "\uFEFF" + readFileSync(plain, "utf8").replace(/\r?\n/g, "\r\n"), "utf8");
  const bom = run(plain, marked, "--json");
  assert.equal(bom.status, 0, bom.stderr);
  assert.equal(bom.stdout, run(plain, plain, "--json").stdout);

  const notOre = join(root, "package.json");
  for (const flags of [[], ["--impact"]]) {
    const res = run(plain, notOre, ...flags);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /package\.json fails validation/);
  }
  const help = run("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /ore diff/);
});

test("applyGroupPatch does not mutate base or target", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const baseSnapshot = JSON.stringify(base);
  const target = structuredClone(base);
  target.rentRoll.leases[0].leasedSF = 46000;
  const targetSnapshot = JSON.stringify(target);

  const patched = applyGroupPatch(base, target, "lease:L-001");
  assert.equal(patched.rentRoll.leases[0].leasedSF, 46000);
  assert.equal(JSON.stringify(base), baseSnapshot);
  assert.equal(JSON.stringify(target), targetSnapshot);
});

test("CLI ore diff executes cleanly for text, --json, --impact, and error cases", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ore-diff-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });

  const basePath = join(root, "examples", "single-tenant-nnn.ore");
  const base = loadExample("single-tenant-nnn.ore");
  const mod = structuredClone(base);
  mod.rentRoll.leases[0].baseRent.schedule[0].amount = 1.52;
  mod.valuation.dcf.discountRatePercent = 7.25;
  mod.debt.interestRatePercent = 6.25;
  const modPath = join(cwd, "single-tenant-nnn-mod.ore");
  writeFileSync(modPath, JSON.stringify(mod, null, 2), "utf8");

  // 1. Identical files -> exit 0
  const identical = run("diff", basePath, basePath);
  assert.equal(identical.status, 0, identical.stderr);
  assert.match(identical.stdout, /No semantic differences found/i);

  // 2. Human-readable diff with --impact -> exit 0
  const textImpact = run("diff", basePath, modPath, "--impact");
  assert.equal(textImpact.status, 0, textImpact.stderr);
  assert.match(textImpact.stdout, /Value-Weighted Impact Attribution/);
  assert.match(textImpact.stdout, /interaction residual/);
  assert.match(textImpact.stdout, /TOTAL DELTA/);
  assert.match(textImpact.stdout, /lease:L-001/);

  // 3. JSON output with --impact -> exit 0 and valid JSON
  const jsonImpact = run("diff", basePath, modPath, "--json", "--impact");
  assert.equal(jsonImpact.status, 0, jsonImpact.stderr);
  const parsed = JSON.parse(jsonImpact.stdout);
  assert.equal(parsed.identical, false);
  assert.equal(parsed.summary.totalChanges, 3);
  assert.equal(parsed.impact.groups.length, 3);
  const sumDcf = parsed.impact.groups.reduce((s, g) => s + g.deltaDcfValue, 0);
  assert.equal(sumDcf + parsed.impact.interactionResidual.deltaDcfValue, parsed.impact.totalDelta.deltaDcfValue);

  // 4. Error cases -> non-zero exit code
  const badJsonPath = join(cwd, "bad.ore");
  writeFileSync(badJsonPath, "{not json", "utf8");

  assert.notEqual(run("diff").status, 0);
  assert.notEqual(run("diff", basePath).status, 0);
  assert.notEqual(run("diff", basePath, modPath, basePath).status, 0);
  assert.notEqual(run("diff", basePath, join(cwd, "missing.ore")).status, 0);
  assert.notEqual(run("diff", basePath, badJsonPath).status, 0);
  assert.notEqual(run("diff", basePath, modPath, "--unknown-flag").status, 0);

  // Smoke-check formatDiffText directly
  const formatted = formatDiffText(diffDeals(base, mod, { impact: false }), "a.ore", "b.ore");
  assert.match(formatted, /Before -> After/);
});

// ---------- result tag, byte stability, leasing-profile order ----------

function reverseKeys(obj) {
  return Object.fromEntries(Object.entries(obj).reverse());
}

/** Rewrite every object with its keys reversed (arrays keep their order). */
function reverseAllKeys(v) {
  if (Array.isArray(v)) return v.map(reverseAllKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverseAllKeys(x)]));
  }
  return v;
}

test("result carries the ore.diff/1 tag and no file names", (t) => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  target.expenses.items[0].amount += 1000;
  const res = diffDeals(base, target);
  assert.equal(res.schema, "ore.diff/1");
  assert.deepEqual(res.warnings, []);

  const cwd = mkdtempSync(join(tmpdir(), "ore-diff-tag-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "first-name.ore"), JSON.stringify(base), "utf8");
  writeFileSync(join(cwd, "second-name.ore"), JSON.stringify(target), "utf8");
  const out = spawnSync(process.execPath, [cli, "diff", join(cwd, "first-name.ore"), join(cwd, "second-name.ore"), "--json"], { cwd, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, /first-name|second-name/);
  const parsed = JSON.parse(out.stdout);
  assert.equal(parsed.schema, "ore.diff/1");
  assert.equal("base" in parsed, false);
  assert.equal("target" in parsed, false);
});

test("same two deals give identical bytes from any folder, file name, and key order", (t) => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  target.rentRoll.leases[0].baseRent.schedule[0].amount = 1.45;
  target.rentRoll.leases.push({
    leaseId: "L-900",
    tenant: { name: "Synthetic Tenant Co" },
    suite: "900",
    leasedSF: 5000,
    commencementDate: "2026-06-01",
    expirationDate: "2031-05-31",
    baseRent: { unit: "per_sf_per_month", schedule: [{ startDate: "2026-06-01", amount: 1.5 }] },
    reimbursement: { structure: "nnn" },
  });
  target.expenses.items[0].amount = 210000;
  target.valuation.dcf.discountRatePercent = 7.25;

  const dirA = mkdtempSync(join(tmpdir(), "ore-diff-a-"));
  const dirB = mkdtempSync(join(tmpdir(), "ore-diff-b-"));
  t.after(() => {
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  });
  // Copy B: other folder, other names, every object's keys written in reverse
  // (the profile map here has one entry, so its order carries no meaning).
  writeFileSync(join(dirA, "v1.ore"), JSON.stringify(base, null, 2), "utf8");
  writeFileSync(join(dirA, "v2.ore"), JSON.stringify(target, null, 2), "utf8");
  writeFileSync(join(dirB, "package-rev-A.ore.json"), JSON.stringify(reverseAllKeys(base)), "utf8");
  writeFileSync(join(dirB, "package-rev-B.ore.json"), JSON.stringify(reverseAllKeys(target)), "utf8");

  const run = (dir, a, b, ...flags) =>
    spawnSync(process.execPath, [cli, "diff", join(dir, a), join(dir, b), "--json", ...flags], { cwd: dir, encoding: "utf8" });

  for (const flags of [[], ["--impact"]]) {
    const first = run(dirA, "v1.ore", "v2.ore", ...flags);
    const second = run(dirA, "v1.ore", "v2.ore", ...flags);
    const other = run(dirB, "package-rev-A.ore.json", "package-rev-B.ore.json", ...flags);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(other.status, 0, other.stderr);
    assert.equal(first.stdout, second.stdout);
    assert.equal(first.stdout, other.stdout, `bytes differ with flags ${flags.join(" ")}`);
  }
});

test("changes are listed in a fixed order whatever order the keys were written in", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const target = structuredClone(base);
  target.valuation.dcf.discountRatePercent = 7.25;
  target.debt.interestRatePercent = 6.25;
  target.rentRoll.leases[0].leasedSF = 46000;
  const a = diffDeals(base, target).changes.map((c) => c.path);
  const b = diffDeals(reverseAllKeys(base), reverseAllKeys(target)).changes.map((c) => c.path);
  assert.deepEqual(a, b);
  assert.deepEqual(a, [...a].sort());
});

test("reordering leasing profiles is not called identical when the order can change results", () => {
  const base = JSON.parse(readFileSync(join(root, "excel", "fixtures", "stress-multi-tenant.ore"), "utf8"));
  const names = Object.keys(base.marketAssumptions.leasingProfiles);
  assert.ok(names.length >= 2);
  const target = structuredClone(base);
  target.marketAssumptions.leasingProfiles = reverseKeys(base.marketAssumptions.leasingProfiles);

  // Premise: same values, different results. The engine prices a space type with no profile
  // of its own by the first profile.
  assert.notEqual(computeAll(base).dcf.indicatedValue, computeAll(target).dcf.indicatedValue);

  const res = diffDeals(base, target);
  assert.equal(res.changes.length, 0);
  assert.equal(res.identical, false);
  assert.equal(res.warnings.length, 1);
  assert.equal(res.warnings[0].code, "leasing_profile_order_changed");
  assert.deepEqual(res.warnings[0].before, names);
  assert.deepEqual(res.warnings[0].after, [...names].reverse());
  assert.match(formatDiffText(res, "a", "b"), /leasing_profile_order_changed/);
  assert.doesNotMatch(formatDiffText(res, "a", "b"), /No semantic differences/);

  // With --impact the shift shows up in the total.
  const withImpact = diffDeals(base, target, { impact: true });
  assert.notEqual(withImpact.impact.totalDelta.deltaDcfValue, 0);

  // An order change that keeps the same first profile and relative order raises nothing,
  // and neither does the same order.
  assert.deepEqual(diffDeals(base, structuredClone(base)).warnings, []);
  assert.equal(diffDeals(base, structuredClone(base)).identical, true);
});

test("leasing-profile reorder is flagged only when order can matter", () => {
  const base = loadExample("single-tenant-nnn.ore"); // one profile
  const target = structuredClone(base);
  assert.equal(diffDeals(base, target).identical, true);

  // Two profiles, one key added at the end: first profile and relative order unchanged.
  const two = structuredClone(base);
  two.marketAssumptions.leasingProfiles.extra = structuredClone(two.marketAssumptions.leasingProfiles.warehouse);
  const res = diffDeals(base, two);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.changes.length, 1);
  assert.equal(res.changes[0].path, "marketAssumptions.leasingProfiles.extra");
});

test("an empty added list and a very large keyed list diff without error", () => {
  const base = loadExample("single-tenant-nnn.ore");
  const target = structuredClone(base);
  target.rentRoll.vacantSuites = [];
  const empty = diffDeals(base, target);
  assert.equal(empty.schema, "ore.diff/1");

  const big = structuredClone(base);
  const big2 = structuredClone(base);
  const mk = (i) => ({ ...structuredClone(base.rentRoll.leases[0]), leaseId: `L-${i}`, suite: `S-${i}` });
  big.rentRoll.leases = Array.from({ length: 3000 }, (_, i) => mk(i));
  big2.rentRoll.leases = Array.from({ length: 3000 }, (_, i) => mk(i)).reverse();
  assert.equal(diffDeals(big, big2).identical, true);
  big2.rentRoll.leases[7].leasedSF += 1;
  assert.equal(diffDeals(big, big2).changes.length, 1);
});

test("a member named __proto__ is shown in embedded before/after values, not dropped", () => {
  const hostile = JSON.parse('{"__proto__":{"k":1},"a":1}');
  const res = diffDeals({}, { extra: hostile });
  assert.equal(res.changes.length, 1);
  const after = res.changes[0].after;
  assert.deepEqual(Object.keys(after).sort(), ["__proto__", "a"]);
  assert.equal(JSON.stringify(after), '{"__proto__":{"k":1},"a":1}');
});

test("an added profile or expense keeps the target's position when measured", () => {
  const base = loadExample("multi-tenant-infill.ore");
  const target = structuredClone(base);
  const profiles = target.marketAssumptions.leasingProfiles;
  const first = Object.keys(profiles)[0];
  target.marketAssumptions.leasingProfiles = { zz_new: structuredClone(profiles[first]), ...profiles };
  const item = { ...structuredClone(target.expenses.items[0]), expenseId: "E-NEW", name: "Added line" };
  target.expenses.items.unshift(item);

  const withProfile = applyGroupPatch(base, target, "leasingProfile:zz_new");
  assert.equal(Object.keys(withProfile.marketAssumptions.leasingProfiles)[0], "zz_new");
  assert.equal(applyGroupPatch(base, target, "expense:E-NEW").expenses.items[0].expenseId, "E-NEW");
});

test("vacancies without a suite id are measured as one group", () => {
  const base = loadExample("multi-tenant-infill.ore");
  for (const v of base.rentRoll.vacantSuites) delete v.suite;
  const target = structuredClone(base);
  target.rentRoll.vacantSuites[0].sf += 1;

  const result = diffDeals(base, target, { impact: true });
  const groups = [...new Set(result.changes.map((c) => c.group))];
  assert.deepEqual(groups, ["vacantSuite:(no suite id)"]);
  const patched = applyGroupPatch(base, target, groups[0]);
  assert.deepEqual(patched.rentRoll.vacantSuites, target.rentRoll.vacantSuites);
});
