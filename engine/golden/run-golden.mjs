#!/usr/bin/env node
// Golden-output harness for the reference engine.
//   node engine/golden/run-golden.mjs            -> check examples against goldens
//   node engine/golden/run-golden.mjs --update --reason "<why>"
//                                                -> regenerate golden files
//
// Goldens lock engine behavior: any change to computed outputs must either be
// reproduced exactly or consciously re-locked with --update and a justification
// in the commit message. --update refuses to run without --reason (exit 2) and
// prints, per golden, which output keys changed, so a re-lock is never silent.
//   npm run golden:update -- --reason "<why>"
//
// Every number in an engine output must be finite: NaN and Infinity would be
// written by JSON.stringify as null and could be locked into a golden unseen.

import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, computePortfolio } from "../dist/index.js";
import { withExtensions } from "./extensions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const examplesDir = join(root, "examples");
const argv = process.argv.slice(2);
const update = argv.includes("--update");
const reasonAt = argv.indexOf("--reason");
const reason = reasonAt >= 0 ? (argv[reasonAt + 1] ?? "").trim() : "";
if (update && (!reason || reason.startsWith("--"))) {
  console.error('--update requires --reason "<why the outputs moved>" (exit 2). Example:');
  console.error('  npm run golden:update -- --reason "credit loss now follows the fee basis"');
  process.exit(2);
}

// Paths of every non-finite number in a value (NaN, Infinity), as dotted keys.
function nonFinitePaths(v, path = "$", out = []) {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) out.push(path);
  } else if (Array.isArray(v)) {
    v.forEach((x, i) => nonFinitePaths(x, `${path}[${i}]`, out));
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) nonFinitePaths(x, `${path}.${k}`, out);
  }
  return out;
}

// Leaf paths whose value differs between two JSON values.
function changedPaths(a, b, path = "$", out = []) {
  const obj = (x) => x !== null && typeof x === "object";
  if (obj(a) && obj(b) && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) changedPaths(a[k], b[k], Array.isArray(a) ? `${path}[${k}]` : `${path}.${k}`, out);
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    out.push(path);
  }
  return out;
}

// One line per golden, naming the top-level keys that moved, then up to 5 paths.
function summarizeDiff(label, oldValue, newValue) {
  if (oldValue === undefined) {
    console.log(`  ${label}: new golden (no previous file)`);
    return;
  }
  const paths = changedPaths(oldValue, newValue);
  if (!paths.length) {
    console.log(`  ${label}: no change`);
    return;
  }
  const byKey = new Map();
  for (const p of paths) {
    const key = p.split(/[.[]/)[1] ?? "$";
    byKey.set(key, (byKey.get(key) ?? 0) + 1);
  }
  console.log(`  ${label}: ${paths.length} value(s) changed in ${[...byKey].map(([k, n]) => `${k} (${n})`).join(", ")}`);
  for (const p of paths.slice(0, 5)) console.log(`      ${p}`);
  if (paths.length > 5) console.log(`      ... and ${paths.length - 5} more`);
}

function writeGolden(goldenPath, actual) {
  const old = existsSync(goldenPath) ? JSON.parse(readFileSync(goldenPath, "utf8")) : undefined;
  summarizeDiff(basename(goldenPath), old, JSON.parse(JSON.stringify(actual)));
  writeFileSync(goldenPath, JSON.stringify(actual, null, 2) + "\n");
  console.log(`WROTE ${basename(goldenPath)}`);
}

if (update) console.log(`Re-locking goldens. Reason: ${reason}`);

let failures = 0;

// Before anything is written: every golden's output must be finite, so a bad
// value cannot leave a half re-locked set of goldens.
if (update) {
  const pre = [];
  const all = readdirSync(examplesDir).filter((f) => f.endsWith(".ore")).sort()
    .map((f) => ({ label: basename(f, ".ore"), deal: JSON.parse(readFileSync(join(examplesDir, f), "utf8")) }));
  for (const { label, deal } of all) {
    const bad = nonFinitePaths(computeAll(deal));
    if (bad.length) pre.push(`${label}: ${bad.slice(0, 5).join(", ")}`);
  }
  const badP = nonFinitePaths(computePortfolio(all));
  if (badP.length) pre.push(`portfolio: ${badP.slice(0, 5).join(", ")}`);
  if (pre.length) {
    console.error("Refusing to re-lock: non-finite number(s) in engine output, nothing written:");
    for (const p of pre) console.error("  " + p);
    process.exit(1);
  }
}
for (const f of readdirSync(examplesDir).filter((f) => f.endsWith(".ore")).sort()) {
  const deal = JSON.parse(readFileSync(join(examplesDir, f), "utf8"));
  const actual = computeAll(deal);
  const goldenPath = join(here, basename(f, ".ore") + ".golden.json");
  const bad = nonFinitePaths(actual);
  if (bad.length) {
    failures++;
    console.error(`FAIL  ${f} — non-finite number(s) in engine output: ${bad.slice(0, 5).join(", ")}`);
    continue;
  }
  if (update) {
    writeGolden(goldenPath, actual);
    continue;
  }
  if (!existsSync(goldenPath)) {
    failures++;
    console.error(`MISSING golden for ${f} (run with --update --reason "<why>")`);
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
  const bad = nonFinitePaths(actual);
  if (bad.length) {
    failures++;
    console.error(`FAIL  portfolio — non-finite number(s) in engine output: ${bad.slice(0, 5).join(", ")}`);
  } else if (update) {
    writeGolden(goldenPath, actual);
  } else if (!existsSync(goldenPath)) {
    failures++;
    console.error(`MISSING portfolio golden (run with --update --reason "<why>")`);
  } else if (JSON.stringify(actual, null, 2) === JSON.stringify(JSON.parse(readFileSync(goldenPath, "utf8")), null, 2)) {
    console.log("PASS  portfolio (all examples combined)");
  } else {
    failures++;
    console.error("FAIL  portfolio — output differs from portfolio.golden.json");
  }
}

process.exit(failures ? 1 : 0);
