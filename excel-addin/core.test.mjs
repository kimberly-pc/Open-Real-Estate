import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, summaryRows, customFunctions } from "./core.mjs";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const examples = readdirSync(join(root, "examples")).filter((f) => f.endsWith(".ore")).sort();

test("examples are present", () => assert.ok(examples.length >= 8));

// A worksheet cell holds at most 32,767 characters, and the functions take the
// whole file from one cell. Report how close the largest example is.
test("largest example fits in one cell (reported)", (t) => {
  const sizes = examples.map((f) => [f, readFileSync(join(root, "examples", f), "utf8").length]);
  const [name, size] = sizes.sort((a, b) => b[1] - a[1])[0];
  t.diagnostic(`largest example: ${name}, ${size} characters of 32767`);
  console.log(`largest example: ${name}, ${size} characters of 32767`);
  assert.ok(size <= 32767, `${name} is ${size} chars, over the one-cell limit`);
});

for (const f of examples) {
  test(`core matches golden: ${f}`, () => {
    const text = readFileSync(join(root, "examples", f), "utf8");
    const g = JSON.parse(readFileSync(join(root, "engine", "golden", basename(f, ".ore") + ".golden.json"), "utf8"));
    const s = summarize(text);
    assert.equal(s.valid, true, JSON.stringify(s.messages));
    assert.equal(s.errorCount, 0);
    assert.equal(s.year1NOI, g.noi.year1NOI);
    assert.equal(s.stabilizedNOI, g.noi.stabilizedAtMarketNOI);
    assert.equal(s.value, g.concluded.value);
    assert.equal(s.unleveredIRRPercent, g.returns.unlevered.irrPercent);
    assert.equal(s.leveredIRRPercent, g.returns.levered?.irrPercent ?? null);
    assert.equal(customFunctions.NOI(text), g.noi.year1NOI);
    assert.equal(customFunctions.NOI(text, "stabilized"), g.noi.stabilizedAtMarketNOI);
    assert.equal(customFunctions.NOI(text, 2), g.cashFlows.annual[1].noi);
    assert.equal(customFunctions.VALUE(text), g.concluded.value);
    for (const [m, k] of [["dcf", "dcf"], ["directcap", "directCap"]]) {
      if (g[k]?.indicatedValue == null) assert.throws(() => customFunctions.VALUE(text, m), /ORE:/);
      else assert.equal(customFunctions.VALUE(text, m), g[k].indicatedValue);
    }
    assert.equal(customFunctions.IRR(text), g.returns.unlevered.irrPercent);
    assert.ok(summaryRows(s).length >= 10);
  });
}

test("invalid input: parse error and schema failure yield no numbers", () => {
  const p = summarize("{not json");
  assert.equal(p.valid, false);
  assert.ok(p.errorCount > 0);
  assert.equal(p.value, null);
  const q = summarize("{}");
  assert.equal(q.valid, false);
  assert.throws(() => customFunctions.NOI("{}"), /ORE:/);
  assert.throws(() => customFunctions.NOI(""), /ORE:/);
});

test("bad arguments throw", () => {
  const text = readFileSync(join(root, "examples", examples[0]), "utf8");
  assert.throws(() => customFunctions.VALUE(text, "nope"), /method/);
  assert.throws(() => customFunctions.NOI(text, 999), /no year/);
});
