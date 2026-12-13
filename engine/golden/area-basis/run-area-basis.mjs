#!/usr/bin/env node
// Area-basis conformance (issue 24): netRentableAreaSF is the denominator for every per-SF
// metric and default pro-rata share; sf_mismatch compares the rent roll against it.
//   node engine/golden/area-basis/run-area-basis.mjs
//
// Base file: ../../../excel/fixtures/stress-area-basis.ore (synthetic, from an example deal):
// a load-factored multi-tenant building whose rent roll is stated in loaded SF, 8% above
// the usable buildingSF, with netRentableAreaSF = leased + vacant SF.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, computePortfolio, lint, areaBasisSF } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const base = JSON.parse(readFileSync(join(here, "..", "..", "..", "excel", "fixtures", "stress-area-basis.ore"), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const NRA = base.property.physical.netRentableAreaSF;
const hasMismatch = (o) => o.warnings.some((w) => w.code === "sf_mismatch");

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`PASS  ${name}`);
  else { failures++; console.error(`FAIL  ${name} ${detail}`); }
}

// 1. The loaded building states its net rentable area: no false positive.
check("loaded building with netRentableAreaSF: no sf_mismatch", !hasMismatch(computeAll(clone(base))));

// 2. Same file without the new fields keeps today's behaviour (the warning still fires).
{
  const d = clone(base);
  delete d.property.physical.netRentableAreaSF;
  const o = computeAll(d);
  check("same file without netRentableAreaSF still warns (default unchanged)", hasMismatch(o));
  check("  and the message names building SF", o.warnings.find((w) => w.code === "sf_mismatch").message.includes("building SF"));
}

// 3. A real mismatch against the stated net rentable area still warns.
{
  const d = clone(base);
  d.rentRoll.leases[0].leasedSF = Math.round(d.rentRoll.leases[0].leasedSF * 0.9);
  const o = computeAll(d);
  check("a real mismatch against netRentableAreaSF still warns", hasMismatch(o));
  check("  and the message names net rentable area", o.warnings.find((w) => w.code === "sf_mismatch").message.includes("net rentable area"));
}

// 4. Every per-SF metric uses the net rentable area: the file equals the same file with
//    buildingSF set to that area and the new fields removed (warnings and occupancy aside from identical).
{
  const a = computeAll(clone(base));
  const d = clone(base);
  d.property.physical.buildingSF = NRA;
  delete d.property.physical.netRentableAreaSF;
  delete d.property.physical.grossAreaSF;
  delete d.property.physical.measurementStandard;
  const b = computeAll(d);
  // outputs named buildingSF echo the stated input; the basis is reported as areaBasisSF
  const stated = base.property.physical.buildingSF;
  check("property.buildingSF and occupancy.buildingSF report the stated buildingSF",
    a.property.buildingSF === stated && a.occupancy.buildingSF === stated, `${a.property.buildingSF}, ${a.occupancy.buildingSF} vs ${stated}`);
  check("occupancy.areaBasisSF reports the net rentable area", a.occupancy.areaBasisSF === NRA, `${a.occupancy.areaBasisSF}`);
  check("occupancy.areaBasisSF is absent without netRentableAreaSF", b.occupancy.areaBasisSF === undefined);
  a.occupancy.areaBasisSF = undefined; // JSON.stringify skips undefined
  a.occupancy.buildingSF = a.property.buildingSF = NRA;
  check("netRentableAreaSF behaves as buildingSF = that area, every other output", JSON.stringify(a) === JSON.stringify(b));
}

// 4b. Portfolio: buildingSF stays the stated area; denominators use the basis.
{
  const stated = base.property.physical.buildingSF;
  const p = computePortfolio([{ label: "a", deal: clone(base) }]);
  const row = p.deals[0], t = p.totals;
  check("portfolio deal row reports stated buildingSF and areaBasisSF", row.buildingSF === stated && row.areaBasisSF === NRA, `${row.buildingSF}, ${row.areaBasisSF}`);
  check("portfolio totals report stated buildingSF and areaBasisSF", t.buildingSF === stated && t.areaBasisSF === NRA, `${t.buildingSF}, ${t.areaBasisSF}`);
  check("portfolio occupancy and value per SF divide by the basis",
    t.occupancyPercent === row.occupancyPercent && Math.abs(row.valuePerSF - row.concludedValue / NRA) < 0.01
      && Math.abs(t.concludedValuePerSF - t.concludedValue / NRA) < 0.01);
  const d = clone(base);
  d.property.physical.netRentableAreaSF = undefined;
  const q = computePortfolio([{ label: "a", deal: d }]);
  check("portfolio has no areaBasisSF without netRentableAreaSF", !("areaBasisSF" in q.totals) && !("areaBasisSF" in q.deals[0]));
}

// 4c. The command line summary labels both areas.
{
  const root = join(here, "..", "..", "..");
  const text = execFileSync(process.execPath, [join(root, "validator", "cli.mjs"), "summarize",
    join(root, "excel", "fixtures", "stress-area-basis.ore")], { encoding: "utf8" });
  const line = text.split("\n").find((l) => l.trim().startsWith("Building"));
  check("summarize shows building SF and labels the net rentable basis",
    line.includes("78,400 SF") && line.includes("84,672 SF net rentable"), line);
}

// 4d. The viewer divides per-SF expenses by the basis and names it on the summary card.
{
  const html = readFileSync(join(here, "..", "..", "..", "demo", "index.html"), "utf8").replaceAll("\r\n", "\n");
  const num = (v, d = 0) => (v == null ? "-" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
  // run one of the viewer's render functions with stand-ins for its editing helpers
  const render = (name) => {
    const from = html.indexOf(`\nfunction ${name}(`);
    const src = html.slice(from, html.indexOf("\n}\n", from) + 3);
    const panel = {};
    const stubs = {
      $: () => panel, areaBasisSF, num, fmtNum: num, usd: (v) => `$${num(v)}`, pct: num, gapSpan: num, esc: String,
      card: (...c) => c.join(" | "), edText: () => "", edNum: (_p, v) => num(v), edSel: () => "", edBool: () => "",
      opBtn: () => "", ENUMS: {},
    };
    new Function(...Object.keys(stubs), `${src}; return ${name};`)(...Object.values(stubs))(clone(base), computeAll(clone(base)));
    return panel.innerHTML;
  };
  const annual = Math.round(0.72 * NRA).toLocaleString("en-US");
  check("viewer expense annual uses the basis", render("renderExpenses").includes(`$${annual}`), annual);
  check("viewer summary names the net rentable basis", render("renderSummary").includes("84,672 SF net rentable"));
}

// 5. grossAreaSF and measurementStandard are descriptive: changing them moves nothing.
{
  const a = computeAll(clone(base));
  const d = clone(base);
  d.property.physical.grossAreaSF = 123456;
  d.property.physical.measurementStandard = "sior";
  check("grossAreaSF / measurementStandard are descriptive only", JSON.stringify(computeAll(d)) === JSON.stringify(a));
}

// 6. Without the new fields buildingSF is the basis.
check("areaBasisSF falls back to buildingSF", areaBasisSF({ buildingSF: 1000 }) === 1000 && areaBasisSF({ buildingSF: 1000, netRentableAreaSF: 900 }) === 900);

// 7. Lint: net above gross warns; valid ordering does not.
{
  const d = clone(base);
  d.property.physical.grossAreaSF = NRA - 1;
  check("lint warns when netRentableAreaSF > grossAreaSF", lint(d).some((p) => p.code === "area_order"));
  check("lint is quiet for gross >= net", !lint(base).some((p) => p.code === "area_order"));
}

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("area-basis: all checks passed");
