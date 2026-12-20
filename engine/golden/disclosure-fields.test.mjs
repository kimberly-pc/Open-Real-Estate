// Disclosure-only fields: option notice windows (options[].noticeDaysMin / noticeDaysMax) and
// outdoor area attached to a lease (lease.outdoorAreaSF). The schema accepts them, the lint
// rejects an inverted notice range, and no computed figure moves when they are present.
//   node --test engine/golden/disclosure-fields.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computeAll, lint } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const load = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const f of readdirSync(join(root, "spec", "schema")).filter((f) => f.endsWith(".schema.json"))) {
  ajv.addSchema(load(join("spec", "schema", f)));
}
const validate = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");

function withFields(deal) {
  const d = structuredClone(deal);
  d.rentRoll.leases.forEach((l, i) => {
    l.outdoorAreaSF = 5000 + i;
    l.options = [
      ...(l.options ?? []),
      { type: "termination", noticeDaysMin: 180, noticeDaysMax: 270 },
      { type: "expansion", noticeDaysMin: 90, noticeDaysMax: 90, noticeMonths: 3 },
    ];
  });
  return d;
}

for (const f of ["multi-tenant-infill", "single-tenant-nnn", "value-add-rollover"]) {
  const base = load(`examples/${f}.ore`);
  const extended = withFields(base);

  test(`${f}: the new disclosure fields pass the schema and lint`, () => {
    assert.equal(validate(extended), true, JSON.stringify(validate.errors?.slice(0, 3)));
    assert.deepEqual(lint(extended).filter((p) => p.severity === "error"), []);
  });

  test(`${f}: no computed figure moves with the disclosure fields present`, () => {
    assert.equal(JSON.stringify(computeAll(extended)), JSON.stringify(computeAll(base)));
  });
}

test("a negative notice day count or outdoor area is rejected by the schema", () => {
  const d = withFields(load("examples/single-tenant-nnn.ore"));
  d.rentRoll.leases[0].options[d.rentRoll.leases[0].options.length - 1].noticeDaysMax = -1;
  assert.equal(validate(d), false);
  const e = withFields(load("examples/single-tenant-nnn.ore"));
  e.rentRoll.leases[0].outdoorAreaSF = 0;
  assert.equal(validate(e), false);
});

test("an inverted notice range is a lint error pointing at noticeDaysMin", () => {
  const d = withFields(load("examples/single-tenant-nnn.ore"));
  const opts = d.rentRoll.leases[0].options;
  const bad = opts.findIndex((o) => o.noticeDaysMin === 180);
  opts[bad].noticeDaysMin = 300; // 300 > 270
  const hits = lint(d).filter((p) => p.code === "option_notice_range_inverted");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, `/rentRoll/leases/0/options/${bad}/noticeDaysMin`);
});
