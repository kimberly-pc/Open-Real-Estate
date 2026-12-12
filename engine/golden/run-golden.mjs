#!/usr/bin/env node
// Golden-output harness for the reference engine.
//   node engine/golden/run-golden.mjs            -> check examples against goldens
//   node engine/golden/run-golden.mjs --update   -> regenerate golden files
//
// Goldens lock engine behavior: any change to computed outputs must either be
// reproduced exactly or consciously re-locked with --update and a justification
// in the commit message.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, computePortfolio } from "../dist/index.js";
import { withExtensions } from "./extensions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const examplesDir = join(root, "examples");
const update = process.argv.includes("--update");

let failures = 0;
for (const f of readdirSync(examplesDir).filter((f) => f.endsWith(".ore")).sort()) {
  const deal = JSON.parse(readFileSync(join(examplesDir, f), "utf8"));
  const actual = computeAll(deal);
  const goldenPath = join(here, basename(f, ".ore") + ".golden.json");
  if (update) {
    writeFileSync(goldenPath, JSON.stringify(actual, null, 2) + "\n");
    console.log(`WROTE ${basename(goldenPath)}`);
    continue;
  }
  if (!existsSync(goldenPath)) {
    failures++;
    console.error(`MISSING golden for ${f} (run with --update)`);
    continue;
  }
  const expected = JSON.parse(readFileSync(goldenPath, "utf8"));
  const a = JSON.stringify(actual, null, 2);
  const e = JSON.stringify(expected, null, 2);
  if (a === e) {
    console.log(`PASS  ${f}`);
    // extension policy: x- keys on every object change no output
    if (JSON.stringify(computeAll(withExtensions(deal)), null, 2) === e) {
      console.log(`PASS  ${f} with x- extension keys on every object`);
    } else {
      failures++;
      console.error(`FAIL  ${f} with x- extension keys — outputs moved; engines must ignore x- keys`);
    }
  } else {
    failures++;
    console.error(`FAIL  ${f} — output differs from ${basename(goldenPath)}`);
    const al = a.split("\n"), el = e.split("\n");
    for (let i = 0; i < Math.max(al.length, el.length); i++) {
      if (al[i] !== el[i]) {
        console.error(`      first diff at line ${i + 1}:`);
        console.error(`      expected: ${el[i] ?? "<eof>"}`);
        console.error(`      actual:   ${al[i] ?? "<eof>"}`);
        break;
      }
    }
  }
}
// portfolio golden: all examples combined, sorted by filename
{
  const files = readdirSync(examplesDir).filter((f) => f.endsWith(".ore")).sort();
  const entries = files.map((f) => ({
    label: basename(f, ".ore"),
    deal: JSON.parse(readFileSync(join(examplesDir, f), "utf8")),
  }));
  const actual = computePortfolio(entries);
  const goldenPath = join(here, "portfolio.golden.json");
  if (update) {
    writeFileSync(goldenPath, JSON.stringify(actual, null, 2) + "\n");
    console.log("WROTE portfolio.golden.json");
  } else if (!existsSync(goldenPath)) {
    failures++;
    console.error("MISSING portfolio golden (run with --update)");
  } else if (JSON.stringify(actual, null, 2) === JSON.stringify(JSON.parse(readFileSync(goldenPath, "utf8")), null, 2)) {
    console.log("PASS  portfolio (all examples combined)");
  } else {
    failures++;
    console.error("FAIL  portfolio — output differs from portfolio.golden.json");
  }
}

// sales-comparison fixture golden (kept outside examples/ so portfolio.golden.json stays untouched)
{
  const fixturePath = join(root, "excel", "fixtures", "stress-sales-comparison.ore");
  const scDir = join(here, "sales-comparison");
  const goldenPath = join(scDir, "stress-sales-comparison.golden.json");
  const deal = JSON.parse(readFileSync(fixturePath, "utf8"));
  const actual = computeAll(deal);
  if (update) {
    mkdirSync(scDir, { recursive: true });
    writeFileSync(goldenPath, JSON.stringify(actual, null, 2) + "\n");
    console.log("WROTE sales-comparison/stress-sales-comparison.golden.json");
  } else if (!existsSync(goldenPath)) {
    failures++;
    console.error("MISSING sales-comparison/stress-sales-comparison.golden.json (run with --update)");
  } else {
    const e = JSON.stringify(JSON.parse(readFileSync(goldenPath, "utf8")), null, 2);
    const a = JSON.stringify(actual, null, 2);
    if (a === e) {
      console.log("PASS  sales-comparison/stress-sales-comparison.ore");
      if (JSON.stringify(computeAll(withExtensions(deal)), null, 2) === e) {
        console.log("PASS  sales-comparison/stress-sales-comparison.ore with x- extension keys on every object");
      } else {
        failures++;
        console.error("FAIL  sales-comparison/stress-sales-comparison.ore with x- extension keys");
      }
    } else {
      failures++;
      console.error("FAIL  sales-comparison/stress-sales-comparison.ore — output differs from golden");
    }
  }
  // Warning checks: < 3 comps (sales_comps_thin) & weights != 100% (sales_comps_weights_unnormalized)
  const thinDeal = structuredClone(deal);
  thinDeal.valuation.salesComparison.comparables = thinDeal.valuation.salesComparison.comparables.slice(0, 2);
  thinDeal.valuation.salesComparison.comparables[0].weightPercent = 50;
  thinDeal.valuation.salesComparison.comparables[1].weightPercent = 30; // sums to 80%
  const thinOut = computeAll(thinDeal);
  const codes = new Set(thinOut.warnings.map((w) => w.code));
  const w0 = thinOut.salesComparison?.comparables[0]?.weightPercent;
  const w1 = thinOut.salesComparison?.comparables[1]?.weightPercent;
  if (codes.has("sales_comps_thin") && codes.has("sales_comps_weights_unnormalized") && w0 === 62.5 && w1 === 37.5) {
    console.log("PASS  sales-comparison warnings (sales_comps_thin + sales_comps_weights_unnormalized)");
  } else {
    failures++;
    console.error(`FAIL  sales-comparison warnings — codes=${[...codes].join(",")} weights=${w0},${w1}`);
  }
}

process.exit(failures ? 1 : 0);
