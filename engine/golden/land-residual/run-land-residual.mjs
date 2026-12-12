#!/usr/bin/env node
// Land-residual terminal value conformance (issue 14).
//   node engine/golden/land-residual/run-land-residual.mjs
//
// Base: examples/covered-land-play.ore (synthetic), hold set to 120 months so the growth
// exponent is a whole 10 years. Every expected figure is worked out by hand here:
//   land SF 1,000,000 x FAR 0.5 = 500,000 buildable SF; x $100 = $50,000,000 today;
//   x 1.04^10 (1.480244285) = $74,012,214 at exit.
//   Site 27.4 acres x 43,560 = 1,193,544 SF; x 0.45 x $185 = $99,362,538 today.
//   Capitalized alternative: forward-year NOI $4,319,678.53 / 5.75% = $75,124,844.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll } from "../../dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const base = JSON.parse(readFileSync(join(root, "examples", "covered-land-play.ore"), "utf8"));

function run(tv, edit) {
  const d = JSON.parse(JSON.stringify(base));
  d.valuation.dcf.holdPeriodMonths = 120;
  d.valuation.dcf.terminalValue = tv;
  if (edit) edit(d);
  return computeAll(d);
}
const codes = (o) => o.warnings.map((w) => w.code);

let failures = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) console.log(`PASS  ${name}`);
  else { failures++; console.error(`FAIL  ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}

const L = { method: "land_residual", landAreaSF: 1000000, farRatio: 0.5, valuePerBuildableSF: 100, annualAppreciationPercent: 4 };

let o = run(L);
check("land SF given: gross = 74,012,214", [o.dcf.terminalGross, o.dcf.terminalLandResidual, o.dcf.terminalBasisAdopted], [74012214, 74012214, "land_residual"]);
check("land only: no capitalized figure reported", o.dcf.terminalCapitalizedIncome, undefined);

o = run({ ...L, annualAppreciationPercent: undefined });
check("growth defaults to 0: gross = 50,000,000", o.dcf.terminalGross, 50000000);

o = run({ method: "land_residual", farRatio: 0.45, valuePerBuildableSF: 185 });
check("land SF from siteAreaAcres: 27.4 ac x 43,560 x 0.45 x 185 = 99,362,538", o.dcf.terminalGross, 99362538);

o = run({ ...L, sellingCostsPercent: 2 });
check("selling costs apply to the land value", [o.dcf.terminalGross, o.dcf.terminalNet], [74012214, 72531970]);

o = run({ ...L, adoptGreaterOfCapitalizedIncome: true, capRatePercent: 5.75 });
check("greater-of, capitalized income higher: adopted", [o.dcf.terminalGross, o.dcf.terminalLandResidual, o.dcf.terminalCapitalizedIncome, o.dcf.terminalBasisAdopted],
  [75124844, 74012214, 75124844, "capitalized_income"]);
check("greater-of sensitivity: columns at 5.25/5.5/5.75% are income, at 6%+ the land floor",
  o.sensitivity.values[2].map((v) => v === o.dcf.indicatedValue), [false, false, true, false, false]);

o = run({ ...L, adoptGreaterOfCapitalizedIncome: true, capRatePercent: 6.5 });
check("greater-of, land higher: adopted (4,319,678.53 / 6.5% = 66,456,593 < 74,012,214)", [o.dcf.terminalGross, o.dcf.terminalCapitalizedIncome, o.dcf.terminalBasisAdopted],
  [74012214, 66456593, "land_residual"]);
check("greater-of sensitivity: every cap column is the land floor when land wins", new Set(o.sensitivity.values[2]).size, 1);

o = run({ ...L, adoptGreaterOfCapitalizedIncome: false, capRatePercent: 5.75 });
check("option off: land used even though income is higher", [o.dcf.terminalGross, o.dcf.terminalBasisAdopted], [74012214, "land_residual"]);

// Missing inputs: a warning and no DCF, never a silent number.
o = run({ method: "land_residual", farRatio: 0.45, valuePerBuildableSF: 185 }, (d) => { delete d.property.siteAreaAcres; });
check("no land area: dcf skipped with terminal_incomputable", [o.dcf, codes(o).includes("terminal_incomputable")], [null, true]);
o = run({ method: "land_residual", landAreaSF: 1000000, valuePerBuildableSF: 100 });
check("no FAR: dcf skipped with terminal_incomputable", [o.dcf, codes(o).includes("terminal_incomputable")], [null, true]);
o = run({ method: "land_residual", landAreaSF: 1000000, farRatio: 0.5 });
check("no $/buildable SF: dcf skipped with terminal_incomputable", [o.dcf, codes(o).includes("terminal_incomputable")], [null, true]);
o = run({ ...L, adoptGreaterOfCapitalizedIncome: true });
check("greater-of without a cap rate: dcf skipped with terminal_incomputable", [o.dcf, codes(o).includes("terminal_incomputable")], [null, true]);

// Existing methods are untouched: no land fields appear.
o = run({ method: "direct_cap", capRatePercent: 5.75 });
check("direct_cap unchanged: gross 75,124,844, no land fields", [o.dcf.terminalGross, "terminalBasisAdopted" in o.dcf], [75124844, false]);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("land-residual conformance: all cases pass");
