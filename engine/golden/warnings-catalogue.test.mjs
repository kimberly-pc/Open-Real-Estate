// Drift test for spec/warnings.json, the catalogue of every warning and lint
// code the engine can emit.
//   node --test engine/golden/warnings-catalogue.test.mjs
// Static: scans the built engine text (engine/dist/index.js) and the source
// (engine/src/index.ts) for emit sites and compares them with the catalogue.
// Dynamic: runs lint() on every invalid fixture and runs the engine on every
// example, and checks each code seen is catalogued with the same severity.
// Page freshness is checked by spec/build-warnings-md.mjs --check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdtempSync, copyFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scanEmitted, compareCatalogue, checkValidationDoc } from "../../spec/warnings-lib.mjs";
import * as engine from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const catalogue = JSON.parse(readFileSync(join(root, "spec", "warnings.json"), "utf8"));
const byCode = new Map(catalogue.codes.map((e) => [e.code, e]));

test("built engine emits exactly the catalogued codes", () => {
  const dist = readFileSync(join(root, "engine", "dist", "index.js"), "utf8");
  assert.deepEqual(compareCatalogue(catalogue, scanEmitted(dist)), []);
});

test("engine source emits exactly the catalogued codes", () => {
  const src = readFileSync(join(root, "engine", "src", "index.ts"), "utf8");
  assert.deepEqual(compareCatalogue(catalogue, scanEmitted(src)), []);
});

test("every invalid-fixture lint code is catalogued with its severity", () => {
  const dir = join(here, "invalid");
  let seen = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".lint.json"))) {
    const expected = JSON.parse(readFileSync(join(dir, f), "utf8"));
    for (const issue of expected.issues) {
      seen++;
      const e = byCode.get(issue.code);
      assert.ok(e && e.kind === "lint", `${f}: ${issue.code} is not a catalogued lint code`);
      assert.equal(issue.severity, e.severity, `${f}: ${issue.code} severity`);
    }
    // And lint() really produces codes from the catalogue for the fixture.
    const deal = JSON.parse(readFileSync(join(dir, f.replace(/\.lint\.json$/, ".ore")), "utf8"));
    for (const p of engine.lint(deal)) assert.ok(byCode.get(p.code)?.kind === "lint", `${f}: lint() produced uncatalogued ${p.code}`);
  }
  assert.ok(seen > 0, "no fixture issues were checked");
});

test("every warning the engine produces on the examples is catalogued", () => {
  const dir = join(root, "examples");
  let seen = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ore"))) {
    const deal = JSON.parse(readFileSync(join(dir, f), "utf8"));
    for (const p of engine.lint(deal)) assert.ok(byCode.get(p.code)?.kind === "lint", `${f}: lint() produced uncatalogued ${p.code}`);
    const result = engine.computeAll(deal);
    for (const w of result?.warnings ?? []) {
      seen++;
      assert.ok(byCode.get(w.code)?.kind === "engine", `${f}: engine warning ${w.code} is not catalogued`);
    }
  }
  assert.ok(seen > 0, "no engine warnings were produced by the examples");
});

test("every lint code has a table row in spec/validation.md with the catalogued severity", () => {
  const doc = readFileSync(join(root, "spec", "validation.md"), "utf8");
  assert.deepEqual(checkValidationDoc(catalogue, doc), []);
});

test("validation.md check catches a severity that disagrees with the catalogue (scratch mutant)", () => {
  const doc = readFileSync(join(root, "spec", "validation.md"), "utf8");
  const mutant = doc.replace(/^(\|\s*`advice`\s*\|\s*)warning/m, "$1error");
  assert.notEqual(mutant, doc);
  const problems = checkValidationDoc(catalogue, mutant);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /advice/);
});

test("static scan sees a warning added through any receiver", () => {
  const scan = scanEmitted('foo.bar.add("sneaky_code", "msg", "k"); seen.add(key); used.add("plain");');
  assert.ok(scan.engine.has("sneaky_code"));
  assert.ok(!scan.engine.has("plain"));
});

test("warnings.md --check tolerates a CRLF checkout and still catches real staleness", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-warnings-"));
  try {
    for (const f of ["build-warnings-md.mjs", "warnings-lib.mjs", "warnings.json", "warnings.md"]) copyFileSync(join(root, "spec", f), join(dir, f));
    const run = () => spawnSync(process.execPath, [join(dir, "build-warnings-md.mjs"), "--check"], { encoding: "utf8" });
    const lf = readFileSync(join(dir, "warnings.md"), "utf8").replace(/\r\n/g, "\n");
    writeFileSync(join(dir, "warnings.md"), lf.replace(/\n/g, "\r\n"));
    assert.equal(run().status, 0, "CRLF copy must pass --check");
    writeFileSync(join(dir, "warnings.md"), (lf + "stale\n").replace(/\n/g, "\r\n"));
    assert.equal(run().status, 1, "a genuinely stale CRLF copy must fail");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
