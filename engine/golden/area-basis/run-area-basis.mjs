#!/usr/bin/env node
// Area-basis conformance (issue 24): netRentableAreaSF is the denominator for every per-SF
// metric and default pro-rata share; sf_mismatch compares the rent roll against it.
//   node engine/golden/area-basis/run-area-basis.mjs
//
// Base file: ../../../excel/fixtures/stress-area-basis.ore (synthetic, from an example deal):
// a load-factored multi-tenant building whose rent roll is stated in loaded SF, 8% above
// the usable buildingSF, with netRentableAreaSF = leased + vacant SF.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, lint, areaBasisSF } from "../../dist/index.js";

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
  check("netRentableAreaSF behaves as buildingSF = that area, whole output", JSON.stringify(a) === JSON.stringify(b));
  check("occupancy.buildingSF reports the area basis", a.occupancy.buildingSF === NRA, `${a.occupancy.buildingSF} vs ${NRA}`);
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
