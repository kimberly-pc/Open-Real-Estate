#!/usr/bin/env node
// Builds the lists of enum values the engine computes from, so the schema is
// the one place the values are typed.
//
//   node spec/build-enums.mjs           rewrite the generated blocks
//   node spec/build-enums.mjs --check   fail if they are stale, hand-edited,
//                                       or if a schema enum is unaccounted for
//
// Inputs:  spec/schema/*.json (the values) and spec/computed-enums.json (which
//          enums are computed, their document paths, in result order; the schema
//          cannot say this about itself).
// Outputs: the COMPUTED_ENUMS block in engine/src/index.ts and the numbered
//          "Fields checked" list in spec/validation.md.
//
// Every enum node in spec/schema must be listed under `computed` or under
// `descriptive` in the manifest, so a new enum cannot be added without
// deciding whether lint() must check it.

import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const TS_BEGIN = "// BEGIN GENERATED computed-enums (spec/build-enums.mjs; edit spec/computed-enums.json, then npm run build:enums)";
const TS_END = "// END GENERATED computed-enums";
const MD_START = "Fields checked, in result order:\n\n";
const MD_END = "\nThe allowed values are the schema's.";

const unesc = (s) => s.replace(/~1/g, "/").replace(/~0/g, "~");
const esc = (s) => s.replace(/~/g, "~0").replace(/\//g, "~1");

function schemaFiles(schemaDir) {
  const out = {};
  for (const f of readdirSync(schemaDir).filter((x) => x.endsWith(".json")).sort()) {
    out[f] = JSON.parse(readFileSync(join(schemaDir, f), "utf8"));
  }
  return out;
}

function resolve(schemas, ref) {
  const [file, pointer = ""] = ref.split("#");
  let node = schemas[file];
  for (const seg of pointer.split("/").slice(1)) node = node?.[unesc(seg)];
  return node;
}

// Every node that carries an `enum` array, as "file#/pointer".
function enumNodes(schemas) {
  const out = [];
  const walk = (n, file, p) => {
    if (n == null || typeof n !== "object") return;
    if (!Array.isArray(n) && Array.isArray(n.enum)) out.push(`${file}#${p}`);
    for (const [k, v] of Object.entries(n)) walk(v, file, `${p}/${esc(k)}`);
  };
  for (const [file, doc] of Object.entries(schemas)) walk(doc, file, "");
  return out;
}

const norm = (s) => s.replace(/\r\n/g, "\n");
const eolOf = (s) => (s.includes("\r\n") ? "\r\n" : "\n");
const list = (a) => `[${a.map((v) => JSON.stringify(v)).join(", ")}]`;

function pathText(path) {
  return path.join(".").replace(/\.\*/g, "[]").replace(/\.\{\}/g, ".<key>");
}

function tsInner(rules) {
  return [
    "export const COMPUTED_ENUMS: readonly { path: readonly string[]; values: readonly string[]; schema: string }[] = [",
    ...rules.map((r) => `  { path: ${list(r.path)}, values: ${list(r.values)}, schema: ${JSON.stringify(r.schema)} },`),
    "];",
  ].join("\n");
}

function mdList(rules) {
  return rules.map((r, i) => `${i + 1}. \`${pathText(r.path)}\``).join("\n") + "\n";
}

function replaceBetween(text, start, end, body, label) {
  const a = text.indexOf(start);
  if (a === -1) throw new Error(`${label}: start marker not found`);
  const from = a + start.length;
  const b = text.indexOf(end, from);
  if (b === -1) throw new Error(`${label}: end marker not found`);
  return text.slice(0, from) + body + text.slice(b);
}

export function run({ root, check }) {
  const problems = [];
  const schemas = schemaFiles(join(root, "spec", "schema"));
  const manifest = JSON.parse(readFileSync(join(root, "spec", "computed-enums.json"), "utf8"));
  const nodes = new Set(enumNodes(schemas));

  const rules = [];
  for (const c of manifest.computed ?? []) {
    const node = resolve(schemas, c.schema);
    if (!Array.isArray(node?.enum) || node.enum.length === 0) {
      problems.push(`computed entry ${pathText(c.path ?? [])}: ${c.schema} is not a schema enum`);
      continue;
    }
    rules.push({ path: c.path, values: node.enum, schema: c.schema });
  }
  const computedRefs = new Set(rules.map((r) => r.schema));
  const descriptive = new Set(manifest.descriptive ?? []);
  for (const d of descriptive) {
    if (!nodes.has(d)) problems.push(`descriptive entry ${d} is not a schema enum`);
    if (computedRefs.has(d)) problems.push(`${d} is listed as both computed and descriptive`);
  }
  for (const n of nodes) {
    if (!computedRefs.has(n) && !descriptive.has(n)) {
      problems.push(`schema enum ${n} is in neither "computed" nor "descriptive" in spec/computed-enums.json`);
    }
  }
  if (problems.length) return { ok: false, problems, rules };

  const targets = [
    { rel: join("engine", "src", "index.ts"), build: (t) => replaceBetween(t, TS_BEGIN, TS_END, "\n" + tsInner(rules) + "\n", "index.ts") },
    { rel: join("spec", "validation.md"), build: (t) => replaceBetween(t, MD_START, MD_END, mdList(rules), "validation.md") },
  ];
  const changed = [];
  for (const t of targets) {
    const file = join(root, t.rel);
    const raw = readFileSync(file, "utf8");
    let next;
    try {
      next = t.build(norm(raw));
    } catch (e) {
      problems.push(String(e.message));
      continue;
    }
    if (next !== norm(raw)) {
      changed.push(t.rel);
      if (!check) writeFileSync(file, eolOf(raw) === "\r\n" ? next.replace(/\n/g, "\r\n") : next);
    }
  }
  if (check && changed.length) {
    for (const rel of changed) problems.push(`${rel.replace(/\\/g, "/")} does not match spec/computed-enums.json and the schemas (stale or hand-edited); run: npm run build:enums`);
  }
  return { ok: problems.length === 0, problems, rules, changed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const check = process.argv.includes("--check");
  const r = run({ root, check });
  if (!r.ok) {
    for (const p of r.problems) console.error(`FAIL  ${p}`);
    process.exit(1);
  }
  console.log(check
    ? `PASS  enum lists current (${r.rules.length} computed)`
    : r.changed.length ? `wrote ${r.changed.join(", ")}` : "enum lists already current");
}
