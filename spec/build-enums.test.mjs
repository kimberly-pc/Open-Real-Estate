// Tests for spec/build-enums.mjs. Each case works on a throwaway copy of the
// files the generator reads and writes, never on the repository.
//   node --test spec/build-enums.test.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "./build-enums.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "ore-enums-"));
  mkdirSync(join(root, "engine", "src"), { recursive: true });
  mkdirSync(join(root, "spec"), { recursive: true });
  cpSync(join(repo, "spec", "schema"), join(root, "spec", "schema"), { recursive: true });
  for (const f of ["spec/computed-enums.json", "spec/validation.md", "engine/src/index.ts"]) cpSync(join(repo, f), join(root, f));
  return root;
}
const edit = (root, rel, fn) => {
  const p = join(root, rel);
  writeFileSync(p, fn(readFileSync(p, "utf8")));
};
const editJson = (root, rel, fn) => edit(root, rel, (t) => JSON.stringify(fn(JSON.parse(t)), null, 2) + "\n");

function withScratch(fn) {
  const root = scratch();
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the committed lists are current", () => {
  const r = run({ root: repo, check: true });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});

test("a value added to a schema enum updates both lists and nothing else", () => {
  withScratch((root) => {
    editJson(root, "spec/schema/rentRoll.schema.json", (s) => {
      s.$defs.reimbursement.properties.structure.enum.push("modified_gross");
      return s;
    });
    const stale = run({ root, check: true });
    assert.equal(stale.ok, false);
    assert.match(stale.problems.join("\n"), /index\.ts/);
    const before = readFileSync(join(root, "spec/validation.md"), "utf8");
    const gen = run({ root, check: false });
    assert.equal(gen.ok, true);
    const ts = readFileSync(join(root, "engine/src/index.ts"), "utf8");
    // both rules that name this enum pick the value up
    assert.equal(ts.split('"modified_gross"').length - 1, 1);
    assert.equal(readFileSync(join(root, "spec/validation.md"), "utf8"), before);
    assert.equal(run({ root, check: true }).ok, true);
  });
});

test("a value added to a shared enum reaches every rule that names it", () => {
  withScratch((root) => {
    editJson(root, "spec/schema/rentRoll.schema.json", (s) => {
      s.$defs.escalation.properties.type.enum.push("stepped");
      return s;
    });
    run({ root, check: false });
    const ts = readFileSync(join(root, "engine/src/index.ts"), "utf8");
    assert.equal(ts.split('"stepped"').length - 1, 2);
  });
});

test("a hand edit to the engine list fails the check", () => {
  withScratch((root) => {
    edit(root, "engine/src/index.ts", (t) => t.replace('"deduction", "addition"', '"addition", "deduction"'));
    const r = run({ root, check: true });
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /index\.ts/);
  });
});

test("a hand edit to the validation.md list fails the check", () => {
  withScratch((root) => {
    edit(root, "spec/validation.md", (t) => t.replace("2. `rentRoll.leases[].baseRent.unit`", "2. `rentRoll.leases[].baseRent.units`"));
    const r = run({ root, check: true });
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /validation\.md/);
  });
});

test("a schema enum in neither list fails", () => {
  withScratch((root) => {
    editJson(root, "spec/schema/property.schema.json", (s) => {
      s.properties.newKind = { type: "string", enum: ["a", "b"] };
      return s;
    });
    const r = run({ root, check: true });
    assert.equal(r.ok, false);
    assert.match(r.problems.join("\n"), /property\.schema\.json#\/properties\/newKind.*neither/);
    // and generating does not paper over it
    assert.equal(run({ root, check: false }).ok, false);
  });
});

test("an enum named in both lists, or in a list but not in the schema, fails", () => {
  withScratch((root) => {
    editJson(root, "spec/computed-enums.json", (m) => {
      m.descriptive.push(m.computed[0].schema);
      m.descriptive.push("property.schema.json#/properties/doesNotExist");
      return m;
    });
    const r = run({ root, check: true });
    assert.equal(r.ok, false);
    const text = r.problems.join("\n");
    assert.match(text, /both computed and descriptive/);
    assert.match(text, /doesNotExist is not a schema enum/);
  });
});

test("a computed entry whose pointer is not an enum fails", () => {
  withScratch((root) => {
    editJson(root, "spec/computed-enums.json", (m) => {
      m.computed[0].schema = "property.schema.json#/properties/buildingSF";
      return m;
    });
    assert.equal(run({ root, check: true }).ok, false);
  });
});

test("a Windows checkout keeps its line endings when regenerated", () => {
  withScratch((root) => {
    for (const rel of ["engine/src/index.ts", "spec/validation.md"]) edit(root, rel, (t) => t.replace(/\r?\n/g, "\r\n"));
    assert.equal(run({ root, check: true }).ok, true);
    editJson(root, "spec/schema/valuation.schema.json", (s) => {
      s.$defs.dcf.properties.periodConvention.enum.push("quarter");
      return s;
    });
    assert.equal(run({ root, check: false }).ok, true);
    const ts = readFileSync(join(root, "engine/src/index.ts"), "utf8");
    assert.ok(ts.includes('"quarter"'));
    assert.equal(ts.replace(/\r\n/g, "").includes("\n"), false, "no bare LF left in a CRLF file");
  });
});
