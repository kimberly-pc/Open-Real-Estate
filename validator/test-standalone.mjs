#!/usr/bin/env node
// Conformance test for validator/ore-validate-standalone.mjs.
//
// 1. Verifies validator/ore-validate-standalone.mjs is fresh (matches generator output)
//    and has zero external/top-level imports.
// 2. Copies ONLY validator/ore-validate-standalone.mjs into an isolated temp directory
//    with NO node_modules and runs it against:
//      - every valid examples/*.ore (+ x- extension variant)
//      - every excel/fixtures/*.ore
//      - every invalid engine/golden/invalid/*.ore
//    asserting 100% agreement with `ore validate` (exit code, schemaValid, and lint codes).
// 3. Exercises JSON Schema Draft 2020-12 keyword & format edge cases against Ajv.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { lint as engineLint } from "../engine/dist/index.js";
import { withExtensions } from "../engine/golden/extensions.mjs";
import { assertLintSelfContained, generateStandaloneSource } from "./build-standalone.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const standaloneSrcPath = join(here, "ore-validate-standalone.mjs");
const cliPath = join(here, "cli.mjs");

function buildAjvValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const schemaDir = join(root, "spec", "schema");
  for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json")).sort()) {
    ajv.addSchema(JSON.parse(readFileSync(join(schemaDir, f), "utf8")));
  }
  return ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
}

function projectIssues(issues) {
  return issues.map((p) => ({ code: p.code, severity: p.severity, path: p.path ?? null }));
}

function runNode(scriptPath, args, cwd) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function listOreFiles(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".ore"))
    .sort()
    .map((f) => join(dir, f));
}

test("standalone file is up to date and has zero external dependencies", () => {
  const actual = readFileSync(standaloneSrcPath, "utf8").replace(/\r\n/g, "\n");
  const expected = generateStandaloneSource();
  assert.equal(actual, expected, "validator/ore-validate-standalone.mjs is out of date — run `npm run build:standalone`");

  // No static top-level import statements at all
  const staticImports = actual.match(/^\s*import\s+/gm) ?? [];
  assert.equal(staticImports.length, 0, `Expected 0 static imports, found: ${staticImports.join(", ")}`);

  // Every dynamic import() must be a node: built-in
  const dynamicImports = [...actual.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  assert.ok(dynamicImports.length > 0, "Expected dynamic node: imports for CLI");
  for (const spec of dynamicImports) {
    assert.ok(spec.startsWith("node:"), `Unexpected non-builtin import: ${spec}`);
  }
});

test("isolated standalone validator agrees 100% with ore validate across all valid and invalid fixtures", async () => {
  const isolatedDir = mkdtempSync(join(tmpdir(), "ore-standalone-test-"));
  const isolatedScript = join(isolatedDir, "ore-validate-standalone.mjs");
  const ajvValidate = buildAjvValidator();

  try {
    copyFileSync(standaloneSrcPath, isolatedScript);

    const exampleFiles = listOreFiles(join(root, "examples"));
    const excelFiles = listOreFiles(join(root, "excel", "fixtures"));
    const invalidFiles = listOreFiles(join(root, "engine", "golden", "invalid"));

    assert.ok(exampleFiles.length > 0, "Expected examples/*.ore files");
    assert.ok(excelFiles.length > 0, "Expected excel/fixtures/*.ore files");
    assert.ok(invalidFiles.length > 0, "Expected engine/golden/invalid/*.ore files");

    const allFixtures = [...exampleFiles, ...excelFiles, ...invalidFiles];

    for (const fixturePath of allFixtures) {
      const label = `${basename(dirname(fixturePath))}/${basename(fixturePath)}`;
      const deal = JSON.parse(readFileSync(fixturePath, "utf8"));

      // Reference: `ore validate` CLI + Ajv + engine lint
      const cliRun = runNode(cliPath, ["validate", fixturePath], root);
      const refSchemaValid = ajvValidate(deal) === true;
      const refIssues = projectIssues(engineLint(deal));

      // Isolated standalone CLI (--json) run from isolated temp dir with NO node_modules
      const jsonRun = runNode(isolatedScript, [fixturePath, "--json"], isolatedDir);
      assert.equal(
        jsonRun.status,
        cliRun.status,
        `${label}: exit code mismatch (standalone=${jsonRun.status}, ore validate=${cliRun.status})\nstderr=${jsonRun.stderr}`,
      );

      const parsed = JSON.parse(jsonRun.stdout);
      assert.equal(parsed.file, basename(fixturePath), `${label}: file name in --json output`);
      assert.equal(parsed.schemaValid, refSchemaValid, `${label}: schemaValid mismatch`);
      assert.deepEqual(
        projectIssues(parsed.problems),
        refIssues,
        `${label}: lint issues mismatch`,
      );
      assert.equal(parsed.valid, cliRun.status === 0, `${label}: valid boolean vs exit code`);

      // Also verify text-mode CLI exit code matches
      const textRun = runNode(isolatedScript, [fixturePath], isolatedDir);
      assert.equal(textRun.status, cliRun.status, `${label}: text mode exit code mismatch`);
    }

    // Verify programmatic ESM import from isolated temp directory (no node_modules)
    const mod = await import(pathToFileURL(isolatedScript).href);

    // validate() takes JSON text or the parsed value and answers the same for both
    for (const fixturePath of allFixtures) {
      const text = readFileSync(fixturePath, "utf8");
      const fromText = mod.validate(text);
      assert.deepEqual(fromText, mod.validate(JSON.parse(text)), `${basename(fixturePath)}: text vs object`);
      assert.equal(fromText.parseError, null);
    }

    // Text that is not JSON is reported, not thrown
    for (const text of ["", "{ not valid json,", '{"formatVersion": "0.1.0",}']) {
      const res = mod.validate(text);
      assert.equal(res.valid, false);
      assert.equal(res.schemaValid, false);
      assert.match(res.parseError, /^Not valid JSON: /);
      assert.deepEqual([res.schemaErrors, res.problems, res.errors, res.warnings], [[], [], [], []]);
    }

    // JSON that is not an object fails as a file would. The text is parsed once,
    // so a deal wrapped in a second layer of quotes does not pass.
    const goodText = readFileSync(exampleFiles[0], "utf8");
    for (const text of ["null", "[]", "5", JSON.stringify(goodText)]) {
      const res = mod.validate(text);
      assert.equal(res.parseError, null);
      assert.equal(res.valid, false);
      assert.ok(res.errors.some((p) => p.code === "not_object"), `expected not_object for ${text.slice(0, 20)}`);
    }

    // Check x- extension policy on every example deal
    for (const examplePath of exampleFiles) {
      const deal = JSON.parse(readFileSync(examplePath, "utf8"));
      const extDeal = withExtensions(deal);
      const res = mod.validate(extDeal);
      assert.equal(res.schemaValid, true, `${basename(examplePath)} with x- extensions should be schema-valid`);
      assert.equal(res.valid, true, `${basename(examplePath)} with x- extensions should pass validate()`);
      assert.deepEqual(
        projectIssues(res.problems),
        projectIssues(engineLint(extDeal)),
        `${basename(examplePath)} with x- extensions lint parity`,
      );
    }

    // Check CLI directory mode, invalid JSON, missing file, --version, --help
    const dirRun = runNode(isolatedScript, [join(root, "examples"), "--json"], isolatedDir);
    assert.equal(dirRun.status, 0, "Directory validation of examples should exit 0");
    const dirResults = JSON.parse(dirRun.stdout);
    // directory mode also picks up *.ore.json: the portfolio container example
    const containerFiles = readdirSync(join(root, "examples")).filter((f) => f.endsWith(".ore.json"));
    assert.equal(dirResults.length, exampleFiles.length + containerFiles.length, "Directory --json should include all examples and containers");

    const badJsonPath = join(isolatedDir, "broken.ore");
    writeFileSync(badJsonPath, "{ not valid json,", "utf8");
    const badJsonRun = runNode(isolatedScript, [badJsonPath, "--json"], isolatedDir);
    assert.equal(badJsonRun.status, 1, "Invalid JSON should exit 1");
    const badJsonOut = JSON.parse(badJsonRun.stdout);
    assert.equal(badJsonOut.valid, false);
    assert.ok(badJsonOut.parseError && badJsonOut.parseError.includes("Not valid JSON"));

    const missingRun = runNode(isolatedScript, [join(isolatedDir, "nope.ore")], isolatedDir);
    assert.equal(missingRun.status, 2, "Missing file should exit 2");

    const verRun = runNode(isolatedScript, ["--version"], isolatedDir);
    assert.equal(verRun.status, 0, "--version should exit 0");
    assert.match(verRun.stdout, /ore-validate-standalone/);

    const helpRun = runNode(isolatedScript, ["--help"], isolatedDir);
    assert.equal(helpRun.status, 0, "--help should exit 0");
  } finally {
    rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test("JSON Schema Draft 2020-12 keyword and format edge cases match Ajv", async () => {
  const mod = await import(pathToFileURL(standaloneSrcPath).href);
  const ajvValidate = buildAjvValidator();
  const baseDeal = JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));

  const cases = [
    ["bad date (Feb 29 non-leap year)", (d) => { d.rentRoll.asOfDate = "2025-02-29"; }],
    ["valid leap-year date (Feb 29 2024)", (d) => { d.rentRoll.asOfDate = "2024-02-29"; }],
    ["bad date-time format", (d) => { d.provenance = { createdAt: "2026-01-01 12:00:00" }; }],
    ["valid date-time format", (d) => { d.provenance = { createdAt: "2026-01-01T12:00:00Z" }; }],
    ["bad uri format on $schema", (d) => { d.$schema = "not a uri"; }],
    ["bad email format in provenance", (d) => { d.provenance = { generatedBy: { email: "not-an-email" } }; }],
    ["valid email format in provenance", (d) => { d.provenance = { generatedBy: { email: "analyst@example.com" } }; }],
    ["debt oneOf both loanAmount and ltvPercent", (d) => { d.debt = { loanAmount: 1000000, ltvPercent: 60, interestRatePercent: 5.5, termMonths: 60 }; }],
    ["debt oneOf neither loanAmount nor ltvPercent", (d) => { d.debt = { interestRatePercent: 5.5, termMonths: 60 }; }],
    ["propertyNames rejecting x- leasing profile", (d) => { d.marketAssumptions.leasingProfiles["x-bad"] = d.marketAssumptions.leasingProfiles[Object.keys(d.marketAssumptions.leasingProfiles)[0]]; }],
    ["minProperties 1 on empty leasingProfiles", (d) => { d.marketAssumptions.leasingProfiles = {}; }],
    ["exclusiveMinimum 0 on buildingSF", (d) => { d.property.physical.buildingSF = 0; }],
    ["if/then propertySubtype mismatch for industrial", (d) => { d.property.propertyType = "industrial"; d.property.propertySubtype = "not_industrial_subtype"; }],
    ["contains + then requiring costApproach when methods includes cost", (d) => { d.valuation.methods = ["direct_cap", "cost"]; delete d.valuation.costApproach; }],
    ["uniqueItems violation on valuation.methods", (d) => { d.valuation.methods = ["direct_cap", "direct_cap"]; }],
    ["pattern violation on formatVersion", (d) => { d.formatVersion = "v0.1.0"; }],
  ];

  for (const [name, mutate] of cases) {
    const deal = structuredClone(baseDeal);
    mutate(deal);
    const expected = ajvValidate(deal) === true;
    const actual = mod.validateSchema(deal).valid;
    assert.equal(actual, expected, `Edge case "${name}": standalone=${actual}, ajv=${expected}`);
  }
});


test("generator rejects dependencies outside the lint slice", () => {
  assert.doesNotThrow(() => assertLintSelfContained("export function lint(deal) { const local = Math.max(0, deal.value); return [local]; }"));
  assert.throws(() => assertLintSelfContained("export function lint(deal) { return outsideHelper(deal); }"), /outsideHelper/);
  assert.throws(() => assertLintSelfContained("export function lint(deal) { return `${outsideHelper(deal)}`; }"), /outsideHelper/);
});

test("lint dependency guard understands renamed destructuring", () => {
  assert.doesNotThrow(() => assertLintSelfContained("export function lint(d) { const {x: local} = d; return local; }"));
  assert.throws(() => assertLintSelfContained("export function lint(d) { const {x: local = outsideHelper()} = d; return local; }"), /outsideHelper/);
});

// Both CLIs on the same directory: the PASS/FAIL line and exit code must match.
test("standalone CLI and ore validate agree on formats and on a deal wrapped in quotes", () => {
  const dir = mkdtempSync(join(tmpdir(), "ore-standalone-verdict-"));
  const baseText = readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8");
  const email = (v) => (d) => { d.provenance.generatedBy.email = v; };
  const stamp = (v) => (d) => { d.provenance.generatedAt = v; };
  const uri = (v) => (d) => { d.$schema = v; };
  const date = (v) => (d) => { d.rentRoll.asOfDate = v; };
  const values = [
    [email, ["analyst@example.com", "A.B+c@Sub.Example.COM", "a@localhost", "a@b", "a..b@x.com", ".a@x.com",
      "a.@x.com", "a@-x.com", "a@x..com", `a@${"b".repeat(64)}.com`, "a@x.com\n", ""]],
    [stamp, ["2026-01-01T12:00:00Z", "2026-01-01t12:00:00.5z", "2026-01-01 12:00:00Z", "2026-01-01\n12:00:00Z",
      "2026-01-01T12:00:00+0530", "2026-01-01T12:00:00+05", "2026-01-01T12:00:00-08:00", "2026-01-01T12:00:00+24:00",
      "2026-01-01T12:00:00", "2026-01-01T12:00:60Z", "2026-12-31T23:59:60Z", "2026-12-31T15:59:60-08:00",
      "2026-01-01T24:00:00Z", "2026-02-29T12:00:00Z", "2026-01-01  12:00:00Z", ""]],
    [uri, ["https://oreformat.org/schema/0.1.0/ore.schema.json", "urn:ore:deal", "http://x.com/é", "a:{}",
      "http://x.com/a|b", "x:", "file:\\\\c", "http://x.com/\u0000", "http://", "http://x.com:99999",
      "http://[::1]/", "http://x.com/%zz", "relative/path", ""]],
    [date, ["2024-02-29", "2025-02-29", "2026-13-01", "2026-04-31", "2026-1-01", "2026-01-01\n", ""]],
  ];

  // Each case changes one field of a passing deal, so that field decides the verdict.
  try {
    const names = new Map();
    const add = (label, text) => {
      const name = `case-${String(names.size).padStart(3, "0")}.ore`;
      writeFileSync(join(dir, name), text, "utf8");
      names.set(name, label);
    };
    for (const [set, list] of values) {
      for (const v of list) {
        const deal = JSON.parse(baseText);
        set(v)(deal);
        add(JSON.stringify(v), JSON.stringify(deal));
      }
    }
    for (const text of [JSON.stringify(baseText), JSON.stringify("not json"), "null", "[]", "5"]) {
      add(`top-level ${text.slice(0, 20)}`, text);
    }

    const verdicts = (run) => new Map(
      [...`${run.stdout}\n${run.stderr}`.matchAll(/^(PASS|FAIL)\s+(\S+)$/gm)].map((m) => [m[2], m[1]]),
    );
    const cliRun = runNode(cliPath, ["validate", dir], root);
    const saRun = runNode(standaloneSrcPath, [dir], dir);
    const expected = verdicts(cliRun);
    const actual = verdicts(saRun);
    assert.equal(expected.size, names.size, cliRun.stderr);
    assert.equal(expected.get("case-000.ore"), "PASS", cliRun.stderr);
    const differ = [...names]
      .filter(([name]) => actual.get(name) !== expected.get(name))
      .map(([name, label]) => `${label}: standalone=${actual.get(name)}, ore validate=${expected.get(name)}`);
    assert.deepEqual(differ, []);
    assert.equal(saRun.status, cliRun.status);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lint dependency guard rejects helpers named like browser globals", () => {
  for (const name of ["name", "status", "close"]) {
    assert.throws(() => assertLintSelfContained(`export function lint(d) { return ${name}(d); }`), new RegExp(name));
  }
});
