#!/usr/bin/env node
// Cross-field lint conformance.
//   node engine/golden/run-lint.mjs
//
// Each engine/golden/invalid/*.ore file has a sibling .lint.json:
//   { "schemaValid": true|false, "issues": [{ "code", "severity", "path" }, ...] }
// lint() must produce exactly those issues, in order. Messages are not compared.
// schemaValid says whether JSON Schema accepts the file. Reference and id
// failures stay schema-valid; option-field failures are rejected by schema too.
// Every example deal must lint with no error-severity issues.
// Every list in COMPUTED_ENUMS must equal the schema enum it names, so the
// enum_value_unknown rule cannot drift from the schema.
//
// The rule ids are specified in spec/validation.md. A Python port can run the
// same fixtures without this harness.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { lint, COMPUTED_ENUMS } from "../dist/index.js";
import { withExtensions } from "./extensions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const invalidDir = join(here, "invalid");
const examplesDir = join(root, "examples");

function buildSchemaValidator() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const schemaDir = join(root, "spec", "schema");
  for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json"))) {
    ajv.addSchema(JSON.parse(readFileSync(join(schemaDir, f), "utf8")));
  }
  return ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
}

function project(issues) {
  return issues.map((p) => ({ code: p.code, severity: p.severity, path: p.path ?? null }));
}

const validateSchema = buildSchemaValidator();
let failures = 0;

for (const f of readdirSync(invalidDir).filter((f) => f.endsWith(".ore")).sort()) {
  const deal = JSON.parse(readFileSync(join(invalidDir, f), "utf8"));
  const expectPath = join(invalidDir, basename(f, ".ore") + ".lint.json");
  const expected = JSON.parse(readFileSync(expectPath, "utf8"));
  const actual = lint(deal);
  const got = project(actual);
  const want = expected.issues;
  const schemaOk = validateSchema(deal) === true;
  const issuesMatch = JSON.stringify(got) === JSON.stringify(want);
  const schemaMatch = schemaOk === expected.schemaValid;
  const messagesOk = actual.every((p) => typeof p.message === "string" && p.message.length > 0);
  if (issuesMatch && schemaMatch && messagesOk) {
    console.log(`PASS  ${f}`);
    continue;
  }
  failures++;
  console.error(`FAIL  ${f}`);
  if (!issuesMatch) {
    console.error(`      lint:   ${JSON.stringify(got)}`);
    console.error(`      expect: ${JSON.stringify(want)}`);
  }
  if (!schemaMatch) console.error(`      schemaValid: got ${schemaOk}, expect ${expected.schemaValid}`);
  if (!messagesOk) console.error("      a lint issue is missing its message");
}

const exampleDirs = [
  { dir: examplesDir, prefix: "" },
  { dir: join(examplesDir, "property-types"), prefix: "property-types/" },
  { dir: join(examplesDir, "lender-view"), prefix: "lender-view/" },
  { dir: join(examplesDir, "hierarchy"), prefix: "hierarchy/" },
  { dir: join(examplesDir, "unit-mix"), prefix: "unit-mix/" },
];
for (const { dir, prefix } of exampleDirs) {
  if (!existsSync(dir)) continue;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".ore")).sort()) {
    const label = prefix + f;
    const deal = JSON.parse(readFileSync(join(dir, f), "utf8"));
    const errors = lint(deal).filter((p) => p.severity === "error");
    if (errors.length === 0) {
      console.log(`PASS  example ${label}`);
    } else {
      failures++;
      console.error(`FAIL  example ${label}`);
      for (const p of errors) console.error(`      ${p.code}: ${p.path ?? ""} ${p.message}`);
    }
    // extension policy: x- keys are accepted on every object and lint the same
    const ext = withExtensions(deal);
    const extSchemaOk = validateSchema(ext) === true;
    const extLintSame = JSON.stringify(project(lint(ext))) === JSON.stringify(project(lint(deal)));
    if (extSchemaOk && extLintSame) {
      console.log(`PASS  example ${label} with x- extension keys on every object`);
    } else {
      failures++;
      console.error(`FAIL  example ${label} with x- extension keys`);
      if (!extSchemaOk) console.error(`      schema rejects it: ${JSON.stringify(validateSchema.errors?.slice(0, 3))}`);
      if (!extLintSame) console.error("      lint results differ from the file without extensions");
    }
  }
}

// sublease-unknown-field alone proves nothing: a schema without lease.sublease
// would reject that file too (unknown lease key). The same file with the key
// spelled correctly must be accepted, so the rejection above is down to the typo.
{
  const label = "sublease-unknown-field with the key corrected is schema-valid";
  const deal = JSON.parse(readFileSync(join(invalidDir, "sublease-unknown-field.ore"), "utf8"));
  const sub = deal.rentRoll.leases[0].sublease;
  sub.primeTenantRemainsObligated = sub.primeTenantRemainObligated;
  delete sub.primeTenantRemainObligated;
  const typoFixed = validateSchema(deal) === true;
  const typo = structuredClone(deal);
  typo.rentRoll.leases[0].sublease.rentKnwon = true; // a different misspelling must still fail
  if (typoFixed && validateSchema(typo) !== true) console.log(`PASS  ${label}`);
  else { failures++; console.error(`FAIL  ${label}: corrected=${typoFixed}`); }
}

// Each constraint on lease.sublease rejects a file that breaks it.
{
  const base = JSON.parse(readFileSync(join(examplesDir, "covered-land-play.ore"), "utf8"));
  const accepts = (change) => {
    const deal = structuredClone(base);
    change(deal.rentRoll.leases[0].sublease);
    return validateSchema(deal) === true;
  };
  const rejected = {
    "no subtenant": (s) => { delete s.subtenant; },
    "no subtenant name": (s) => { delete s.subtenant.name; },
    "empty subtenant name": (s) => { s.subtenant.name = ""; },
    "unknown subtenant key": (s) => { s.subtenant.dba = "x"; },
    "zero sf": (s) => { s.sf = 0; },
    "bad expiration date": (s) => { s.expirationDate = "2031-13-40"; },
    "text for a boolean": (s) => { s.rentKnown = "no"; },
    "non-text description": (s) => { s.subtenant.description = 5; },
  };
  const slipped = Object.keys(rejected).filter((k) => accepts(rejected[k]));
  const onlyName = accepts((s) => { for (const k of Object.keys(s)) if (k !== "subtenant") delete s[k]; delete s.subtenant.industry; delete s.subtenant.description; });
  if (!slipped.length && onlyName) console.log("PASS  sublease constraints");
  else { failures++; console.error(`FAIL  sublease constraints: accepted=${slipped.join(", ")} nameOnly=${onlyName}`); }
}

const schemaDir = join(root, "spec", "schema");
for (const rule of COMPUTED_ENUMS) {
  const [file, pointer] = rule.schema.split("#");
  let node = JSON.parse(readFileSync(join(schemaDir, file), "utf8"));
  for (const seg of pointer.split("/").slice(1)) node = node?.[seg.replace(/~1/g, "/").replace(/~0/g, "~")];
  const label = `enum ${rule.path.join(".")}`;
  if (Array.isArray(node?.enum) && JSON.stringify(node.enum) === JSON.stringify(rule.values)) {
    console.log(`PASS  ${label}`);
  } else {
    failures++;
    console.error(`FAIL  ${label}`);
    console.error(`      lint:   ${JSON.stringify(rule.values)}`);
    console.error(`      schema: ${JSON.stringify(node?.enum ?? null)} at ${rule.schema}`);
  }
}

process.exit(failures ? 1 : 0);
