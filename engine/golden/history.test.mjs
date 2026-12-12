// Unit tests for provenance revision and history.
//   node --test engine/golden/history.test.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { appendHistoryEntry, summarizeChanges, textForSave, lint } from "../dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const example = () => JSON.parse(readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8"));
const validator = () => {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const dir = join(root, "spec", "schema");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".schema.json"))) ajv.addSchema(JSON.parse(readFileSync(join(dir, f), "utf8")));
  return ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
};
const who = { modifiedAt: "2026-08-01T12:00:00Z", modifiedBy: { name: "Test Buyer", role: "buyer" }, software: { name: "ORE viewer" } };

test("a file with revision and history is schema-valid and lints clean", () => {
  const d = example();
  d.provenance.revision = { dealId: "example-deal-001", number: 2, supersedes: { number: 1, contentHash: "sha256:" + "a".repeat(64) }, notes: "rent roll updated" };
  d.provenance.history = [{ modifiedAt: "2026-08-01T12:00:00Z", modifiedBy: { name: "Test Buyer" }, summary: "Changed valuation" }];
  const validate = validator();
  assert.equal(validate(d), true, JSON.stringify(validate.errors));
  assert.deepEqual(lint(d).filter((p) => p.severity === "error"), []);
});

test("schema rejects revision 0, a bad hash, and a history entry with no summary", () => {
  const validate = validator();
  const bad = (mut) => { const d = example(); mut(d.provenance); return validate(d); };
  assert.equal(bad((p) => { p.revision = { dealId: "x", number: 0 }; }), false);
  assert.equal(bad((p) => { p.revision = { dealId: "x", number: 2, supersedes: { number: 1, contentHash: "abc" } }; }), false);
  assert.equal(bad((p) => { p.history = [{ modifiedAt: "2026-08-01T12:00:00Z", modifiedBy: { name: "A" } }]; }), false);
});

test("lint: supersedes must be lower than the revision number; equal is self", () => {
  const at = (number, sup) => { const d = example(); d.provenance.revision = { dealId: "x", number, supersedes: { number: sup } }; return lint(d).filter((p) => p.code === "revision_supersedes_not_earlier"); };
  assert.equal(at(2, 1).length, 0);
  assert.equal(at(1, 1).length, 1);
  assert.equal(at(1, 2).length, 1);
});

test("lint: history of one, equal timestamps, and unparseable dates do not trip the ordering rule", () => {
  const h = (...ts) => { const d = example(); d.provenance.history = ts.map((t) => ({ modifiedAt: t, modifiedBy: { name: "A" }, summary: "s" })); return lint(d).filter((p) => p.code === "history_unordered"); };
  assert.equal(h().length, 0);
  assert.equal(h("2026-08-01T00:00:00Z").length, 0);
  assert.equal(h("2026-08-01T00:00:00Z", "2026-08-01T00:00:00Z").length, 0);
  assert.equal(h("2026-08-01T00:00:00Z", "not a date", "2026-08-02T00:00:00Z").length, 0);
  assert.equal(h("2026-08-02T00:00:00Z", "2026-08-01T00:00:00Z").length, 1);
});

test("appendHistoryEntry appends oldest-first, never mutates, and leaves other fields alone", () => {
  const d = example();
  const before = JSON.stringify(d);
  const one = appendHistoryEntry(d, { ...who, summary: "first" });
  const two = appendHistoryEntry(one, { ...who, summary: "second" });
  assert.equal(JSON.stringify(d), before);
  assert.deepEqual(two.provenance.history.map((e) => e.summary), ["first", "second"]);
  assert.deepEqual(two.provenance.generatedBy, d.provenance.generatedBy);
  assert.equal(two.rentRoll, d.rentRoll);
});

test("appendHistoryEntry leaves a file with no provenance, or a malformed history, unchanged", () => {
  const d = example();
  delete d.provenance;
  assert.equal(appendHistoryEntry(d, { ...who, summary: "x" }), d);
  const e = example();
  e.provenance.history = "oops";
  assert.equal(appendHistoryEntry(e, { ...who, summary: "x" }), e);
  assert.equal(appendHistoryEntry(null, { ...who, summary: "x" }), null);
});

test("summarizeChanges names changed modules and ignores provenance", () => {
  const a = example();
  const b = example();
  assert.equal(summarizeChanges(a, b), "");
  b.valuation.directCap.capRatePercent += 1;
  b.provenance.notes = "changed";
  assert.equal(summarizeChanges(a, b), "Changed valuation");
  delete b.expenses;
  assert.equal(summarizeChanges(a, b), "Changed expenses, valuation");
});

test("textForSave: unchanged text is returned as is; a change appends one entry and keeps the indent", () => {
  const saved = JSON.stringify(example(), null, 4) + "\n";
  assert.equal(textForSave(saved, saved, { ...who }), saved);
  const d = example();
  d.valuation.directCap.capRatePercent = 9;
  const current = JSON.stringify(d, null, 4) + "\n";
  const out = textForSave(saved, current, { ...who });
  const parsed = JSON.parse(out);
  assert.equal(parsed.provenance.history.length, 1);
  assert.equal(parsed.provenance.history[0].summary, "Changed valuation");
  assert.equal(parsed.valuation.directCap.capRatePercent, 9);
  assert.match(out, /^ {4}"formatVersion"/m);
  assert.ok(out.endsWith("\n"));
  // saving again with no further change does not add a second entry
  assert.equal(textForSave(out, out, { ...who }), out);
  // the result is still a valid file
  assert.equal(validator()(parsed), true);
});

test("textForSave: whitespace-only change, bad JSON, and no provenance return the current text", () => {
  const d = example();
  const saved = JSON.stringify(d, null, 2);
  const reflowed = JSON.stringify(d, null, 4);
  assert.equal(textForSave(saved, reflowed, { ...who }), reflowed);
  assert.equal(textForSave(saved, "{ not json", { ...who }), "{ not json");
  const np = example();
  delete np.provenance;
  const np2 = structuredClone(np);
  np2.valuation.directCap.capRatePercent = 1;
  const t = JSON.stringify(np2, null, 2);
  assert.equal(textForSave(JSON.stringify(np, null, 2), t, { ...who }), t);
});

test("textForSave uses a supplied summary and falls back to Edited when only provenance changed", () => {
  const d = example();
  const saved = JSON.stringify(d, null, 2);
  const d2 = structuredClone(d);
  d2.valuation.directCap.capRatePercent = 3;
  const out = JSON.parse(textForSave(saved, JSON.stringify(d2, null, 2), { ...who, summary: " Cap rate to 3 " }));
  assert.equal(out.provenance.history[0].summary, "Cap rate to 3");
  const d3 = structuredClone(d);
  d3.provenance.notes = "different";
  assert.equal(JSON.parse(textForSave(saved, JSON.stringify(d3, null, 2), { ...who })).provenance.history[0].summary, "Edited");
});
