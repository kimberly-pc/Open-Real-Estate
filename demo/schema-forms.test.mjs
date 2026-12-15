// Tests for the DOM-free schema-forms model (demo/schema-forms.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  createRegistry, resolveNode, buildRootModel, buildField, coverage, leaves, rawNames, modelNames, humanize, unitOf,
  extractValues, applyValues, setIn, coerce, addItem, removeItem, skeleton, fieldAt, renderForm, pathKey,
} from "./schema-forms.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = readdirSync(join(root, "spec", "schema")).filter((f) => f.endsWith(".schema.json")).map((f) => JSON.parse(readFileSync(join(root, "spec", "schema", f), "utf8")));
const reg = createRegistry(docs);
const model = buildRootModel(reg);
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const d of docs) ajv.addSchema(d);
const validate = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
const examples = readdirSync(join(root, "examples")).filter((f) => f.endsWith(".ore")).map((f) => [f, readFileSync(join(root, "examples", f), "utf8")]);

const NATIVE = new Set(["text", "date", "number", "integer", "boolean", "enum"]);

test("every leaf has a native kind or an explicit fallback reason", () => {
  const all = leaves(model);
  assert.ok(all.length > 150, `expected a large model, got ${all.length}`);
  for (const l of all) {
    assert.ok(NATIVE.has(l.kind) || (l.kind === "json" && l.reason), `${l.path}: kind ${l.kind}`);
  }
});

test("every property name in every schema is a widget or sits inside a JSON fallback", () => {
  const raw = new Set();
  for (const d of docs) {
    rawNames(reg, d, d.$id, raw);
    for (const def of Object.values(d.$defs ?? {})) rawNames(reg, def, d.$id, raw);
  }
  const shown = modelNames(reg, model);
  const missing = [...raw].filter((n) => !shown.has(n));
  assert.deepEqual(missing, []);
});

test("coverage report", () => {
  const c = coverage(model);
  console.log(`schema leaves: ${c.total}, native widget: ${c.native} (${c.percentNative.toFixed(1)}%), JSON fallback: ${c.fallback}`);
  for (const f of c.fallbacks) console.log(`  fallback ${f.path}: ${f.reason}`);
  // a fallback leaf can hide a whole subtree: count the schema properties inside fallbacks too
  const raw = new Set(), inside = new Set();
  for (const d of docs) { rawNames(reg, d, d.$id, raw); for (const def of Object.values(d.$defs ?? {})) rawNames(reg, def, d.$id, raw); }
  (function walk(f) {
    if (f.kind === "json") rawNames(reg, f.rawNode, f.base, inside);
    else if (f.kind === "group") f.fields.forEach(walk); else if (f.kind === "list") walk(f.item); else if (f.kind === "map") walk(f.value);
  })(model);
  console.log(`distinct property names in the schemas: ${raw.size}; reachable only through a JSON fallback: ${inside.size}`);
  assert.ok(c.percentNative > 70, `native coverage ${c.percentNative.toFixed(1)}%`);
});

test("$ref resolves across files, inside a file, and sibling keywords win", () => {
  const prop = resolveNode(reg, { $ref: "property.schema.json", description: "mine" }, reg.root.$id);
  assert.equal(prop.node.description, "mine");
  assert.ok(prop.base.endsWith("/property.schema.json"));
  const lease = resolveNode(reg, { $ref: "rentRoll.schema.json#/$defs/lease" }, reg.root.$id);
  assert.ok(lease.node.properties.leasedSF || lease.node.properties.tenant);
  assert.throws(() => resolveNode(reg, { $ref: "nope.schema.json" }, reg.root.$id), /Unresolved/);
  assert.ok(fieldAt(model, ["expenses", "items", 0, "amountUnit"]));
});

test("enums, bounds, required and labels map from the schema", () => {
  const item = fieldAt(model, ["expenses", "items", 0]);
  const unit = item.fields.find((f) => f.name === "amountUnit");
  assert.equal(unit.kind, "enum");
  assert.deepEqual(unit.options, ["total_per_year", "per_sf_per_year", "percent_of_egr"]);
  assert.equal(unit.required, true);
  const amount = item.fields.find((f) => f.name === "amount");
  assert.equal(amount.kind, "number");
  assert.equal(amount.minimum, 0);
  const g = item.fields.find((f) => f.name === "growthOverridePercent");
  assert.equal(g.unit, "%");
  assert.equal(g.label, "Growth override percent");
  assert.equal(item.fields.find((f) => f.name === "belowTheLine").default, false);
  assert.ok(item.rules.includes("if"), "conditional rules are listed, not enforced by the form");
  assert.equal(humanize("buildingSF"), "Building SF");
  assert.equal(unitOf("clearHeightFt"), "ft");
  const list = fieldAt(model, ["expenses", "items"]);
  assert.equal(list.kind, "list");
  assert.equal(list.minItems, 1);
});

test("maps (leasing profiles) and unsupported shapes", () => {
  const profs = fieldAt(model, ["marketAssumptions", "leasingProfiles"]);
  assert.equal(profs.kind, "map");
  const j = buildField(reg, { oneOf: [{ type: "string" }, { type: "number" }] }, reg.root.$id, "u");
  assert.equal(j.kind, "json");
  assert.match(j.reason, /oneOf/);
  assert.equal(buildField(reg, { oneOf: [{ const: "a" }, { const: "b" }] }, reg.root.$id, "e").kind, "enum");
  assert.equal(buildField(reg, { type: ["string", "null"] }, reg.root.$id, "n").nullable, true);
  assert.equal(buildField(reg, { type: ["string", "number"] }, reg.root.$id, "m").kind, "json");
  assert.equal(buildField(reg, { type: "object" }, reg.root.$id, "o").kind, "json");
  assert.equal(buildField(reg, {}, reg.root.$id, "z").kind, "json");
});

test("coerce enforces type, bounds and enums", () => {
  const item = fieldAt(model, ["expenses", "items", 0]);
  const f = (n) => item.fields.find((x) => x.name === n);
  assert.deepEqual(coerce(f("amount"), "$1,200"), { ok: true, value: 1200 });
  assert.equal(coerce(f("amount"), "-1").ok, false);
  assert.equal(coerce(f("amount"), "abc").ok, false);
  assert.equal(coerce(f("name"), "").ok, false);
  assert.deepEqual(coerce(f("notes"), ""), { ok: true, value: undefined });
  assert.equal(coerce(f("category"), "bogus").ok, false);
  assert.deepEqual(coerce(f("category"), "cam"), { ok: true, value: "cam" });
  assert.deepEqual(coerce({ kind: "json", label: "x" }, '{"a":1}'), { ok: true, value: { a: 1 } });
  assert.equal(coerce({ kind: "json", label: "x" }, "{").ok, false);
  assert.equal(coerce({ kind: "date", label: "d" }, "2026-1-1").ok, false);
});

test("round trip: retyping every leaf through coerce leaves every example byte-identical", () => {
  assert.ok(examples.length >= 5);
  for (const [name, text] of examples) {
    const deal = JSON.parse(text);
    const values = extractValues(model, deal);
    assert.ok(values.size > 20, name);
    const retyped = new Map();
    for (const [k, v] of values) {
      const f = fieldAt(model, JSON.parse(k));
      const r = coerce(f, typeof v === "string" ? v : f.kind === "json" ? JSON.stringify(v) : String(v));
      assert.equal(r.ok, true, `${name} ${k}: ${r.why}`);
      retyped.set(k, r.value);
    }
    assert.equal(JSON.stringify(applyValues(deal, retyped)), JSON.stringify(deal), `${name}: content or key order changed`);
  }
});

test("coerce parses plain numbers only", () => {
  const f = { kind: "number", label: "n" };
  for (const bad of ["1,5", "0x10", "1e", "--1", "1.2.3", "Infinity", "12abc", "1,2345"]) assert.equal(coerce(f, bad).ok, false, bad);
  for (const [t, v] of [["1,500", 1500], ["$1,500.25", 1500.25], ["12%", 12], ["-3", -3], [".5", 0.5], ["1e3", 1000]]) assert.deepEqual(coerce(f, t), { ok: true, value: v }, t);
});

test("setIn refuses prototype-polluting path segments", () => {
  for (const seg of ["__proto__", "constructor", "prototype"]) assert.throws(() => setIn({}, [seg, "x"], 1), /Refusing/);
  assert.equal({}.x, undefined);
});

test("viewer number input escapes its raw value", () => {
  const html = readFileSync(join(root, "demo", "index.html"), "utf8").replace(/\r\n/g, "\n");
  const src = (n) => html.slice(html.indexOf(`function ${n}(`), html.indexOf("\n}\n", html.indexOf(`function ${n}(`)) + 3);
  const esc = (s) => String(s ?? "—").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pathAttr = (p) => esc(JSON.stringify(p));
  const fmtNum = (n, d) => n == null || n === "" ? "" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d ?? 6 });
  const edNum = new Function("esc", "pathAttr", "fmtNum", `${src("edNum")}; return edNum;`)(esc, pathAttr, fmtNum);
  const out = edNum(["a"], '"><img src=x onerror=alert(1)>', { plain: true });
  assert.ok(!out.includes("<img"), out);
  assert.equal((out.match(/"/g).length % 2), 0, out);
  assert.match(out, /data-raw="&quot;&gt;&lt;img/);
});

test("round trip: editing one value changes only that value and keeps unknown and x- keys in place", () => {
  const [, text] = examples[0];
  const deal = JSON.parse(text);
  deal["x-source"] = { note: "kept" };
  deal.expenses.items[0]["x-flag"] = 7;
  deal.expenses.items[0].mysteryKey = "unknown";
  const values = extractValues(model, deal);
  const key = pathKey(["expenses", "items", 0, "amount"]);
  values.set(key, 4321);
  const out = applyValues(deal, values);
  assert.equal(out.expenses.items[0].amount, 4321);
  assert.equal(out["x-source"].note, "kept");
  assert.equal(out.expenses.items[0]["x-flag"], 7);
  assert.equal(out.expenses.items[0].mysteryKey, "unknown");
  assert.deepEqual(Object.keys(out), Object.keys(deal));
  assert.deepEqual(Object.keys(out.expenses.items[0]), Object.keys(deal.expenses.items[0]));
  const back = structuredClone(out);
  back.expenses.items[0].amount = deal.expenses.items[0].amount;
  assert.equal(JSON.stringify(back), JSON.stringify(deal));
  delete out.expenses.items[0].mysteryKey; // not schema-valid; the point above is only that the form does not drop it
  assert.equal(validate(out), true, JSON.stringify(validate.errors));
});

test("edits through the form keep every example schema-valid", () => {
  for (const [name, text] of examples) {
    const deal = JSON.parse(text);
    assert.equal(validate(deal), true, `${name} baseline: ${JSON.stringify(validate.errors)}`);
    if (!deal.expenses) continue;
    let d = setIn(deal, ["expenses", "notes"], "edited");
    d = setIn(d, ["expenses", "items", 0, "recoverable"], !deal.expenses.items[0].recoverable);
    d = addItem(fieldAt(model, ["expenses", "items"]), d, ["expenses", "items"]);
    // the skeleton is a starting point: required strings are blank until a person fills them
    const n = d.expenses.items.length - 1;
    d = setIn(d, ["expenses", "items", n, "expenseId"], "E-NEW");
    d = setIn(d, ["expenses", "items", n, "name"], "New item");
    assert.equal(validate(d), true, `${name}: ${JSON.stringify(validate.errors)}`);
    d = removeItem(d, ["expenses", "items"], n);
    d = setIn(d, ["expenses", "items", 0, "recoverable"], deal.expenses.items[0].recoverable);
    assert.equal(JSON.stringify(d.expenses.items), JSON.stringify(deal.expenses.items));
    d = setIn(d, ["expenses", "notes"], undefined);
    assert.equal(d.expenses.notes, undefined);
  }
});

test("skeleton uses required fields, defaults and enum/min", () => {
  const s = skeleton(fieldAt(model, ["expenses", "items"]).item);
  assert.deepEqual(Object.keys(s).sort(), ["amount", "amountUnit", "expenseId", "name", "recoverable"]);
  assert.equal(s.amountUnit, "total_per_year");
  assert.equal(s.amount, 0);
});

test("renderForm renders a stub of every kind and counts unnamed keys", () => {
  const h = {
    esc: (s) => String(s ?? "").replace(/</g, "&lt;"),
    num: (p, v) => `<n ${pathKey(p)}=${v}>`, text: (p, v) => `<t ${pathKey(p)}=${v}>`, date: (p, v) => `<d ${pathKey(p)}=${v}>`,
    sel: (p, v, o) => `<s ${pathKey(p)}=${v} of ${o.length}>`, bool: (p, v) => `<b ${pathKey(p)}=${v}>`, json: (p, v) => `<j ${pathKey(p)}>`,
    btn: (op, label) => `<btn ${op}>`,
  };
  const [, text] = examples[0];
  const deal = JSON.parse(text);
  deal.expenses.items[0]["x-flag"] = 1;
  const html = renderForm(fieldAt(model, ["expenses"]), deal.expenses, ["expenses"], h);
  assert.match(html, /<t \["expenses","items",0,"name"\]=/);
  assert.match(html, /<s \["expenses","items",0,"amountUnit"\]=/);
  assert.match(html, /<btn formAdd>/);
  assert.match(html, /x-flag.*kept as written/);
  const whole = renderForm(model, deal, [], h);
  assert.ok(whole.length > html.length);
});
