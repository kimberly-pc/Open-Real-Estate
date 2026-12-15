// Declarative international files: country, currency and area unit.
//   node --test engine/golden/international.test.mjs
//
// Every engine/golden/international/*.ore must pass the schema, lint with no
// error, and reproduce its sibling .golden.json exactly (--update with
// ORE_GOLDEN_UPDATE=1). The engine echoes the declared labels and never
// converts: a default file has no `units` key.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computeAll, computePortfolio, lint } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dir = join(here, "international");

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const schemaDir = join(root, "spec", "schema");
for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json"))) {
  ajv.addSchema(JSON.parse(readFileSync(join(schemaDir, f), "utf8")));
}
const validate = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
const load = (f) => JSON.parse(readFileSync(join(dir, f), "utf8"));

for (const f of readdirSync(dir).filter((f) => f.endsWith(".ore")).sort()) {
  test(`${f}: schema, lint and golden`, () => {
    const deal = load(f);
    assert.equal(validate(deal), true, JSON.stringify(validate.errors));
    assert.deepEqual(lint(deal).filter((p) => p.severity === "error"), []);
    const actual = computeAll(deal);
    const goldenPath = join(dir, basename(f, ".ore") + ".golden.json");
    if (process.env.ORE_GOLDEN_UPDATE === "1" || !existsSync(goldenPath)) {
      writeFileSync(goldenPath, JSON.stringify(actual, null, 2) + "\n");
    }
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(readFileSync(goldenPath, "utf8")));
  });
}

test("declared labels are echoed and non-US conventions are warned", () => {
  const out = computeAll(load("gb-warehouse.ore"));
  assert.deepEqual(out.units, { country: "GB", currency: "GBP", areaUnit: "sqm" });
  assert.ok(out.warnings.some((w) => w.code === "country_conventions_not_modelled"));
});

test("a default file carries no units key and no country warning", () => {
  const deal = JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));
  const out = computeAll(deal);
  assert.equal("units" in out, false);
  assert.ok(!out.warnings.some((w) => w.code === "country_conventions_not_modelled"));
});

test("the engine does not convert: same numbers with sf and sqm labels", () => {
  const a = load("gb-warehouse.ore");
  const b = JSON.parse(JSON.stringify(a));
  b.areaUnit = "sf";
  b.currency = "USD";
  const oa = computeAll(a), ob = computeAll(b);
  assert.deepEqual(oa.directCap, ob.directCap);
  assert.deepEqual(oa.cashFlows, ob.cashFlows);
});

test("a portfolio mixing currencies warns that its totals mix units", () => {
  const us = JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));
  const out = computePortfolio([{ label: "us", deal: us }, { label: "gb", deal: load("gb-warehouse.ore") }]);
  assert.ok(out.warnings.some((w) => w.code === "portfolio_units_differ"));
});
