// Pure helpers behind `ore set` and `ore fmt`: path parsing, typed value
// parsing, in-place edits, and canonical key order taken from the JSON Schema.
// Also finds what a parse/re-serialize round trip of a source text would lose.
// No I/O except loading the schema files once; the CLI owns reading and writing.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "spec", "schema");
let schemaFiles = null;
function loadSchemas() {
  if (!schemaFiles) {
    schemaFiles = {};
    for (const f of readdirSync(schemaDir).filter((f) => f.endsWith(".schema.json"))) {
      schemaFiles[f] = JSON.parse(readFileSync(join(schemaDir, f), "utf8"));
    }
  }
  return schemaFiles;
}

// ---------- schema walking ----------

// A node is { s: schema object, file: schema file it lives in }.
function rootNode() {
  return { s: loadSchemas()["ore.schema.json"], file: "ore.schema.json" };
}

function followRef(node) {
  const files = loadSchemas();
  const [filePart, frag = ""] = node.s.$ref.split("#");
  const file = filePart || node.file;
  let s = files[file];
  if (!s) return null;
  for (const seg of frag.split("/").filter(Boolean)) s = s?.[seg];
  return s ? { s, file } : null;
}

// Flatten $ref and allOf/oneOf/anyOf into the concrete schemas that may describe a value.
function expand(node, seen = new Set()) {
  if (!node || typeof node.s !== "object" || node.s === null || seen.has(node.s)) return [];
  seen.add(node.s);
  const out = [node];
  if (node.s.$ref) out.push(...expand(followRef(node), seen));
  for (const k of ["allOf", "oneOf", "anyOf"]) {
    for (const sub of node.s[k] ?? []) out.push(...expand({ s: sub, file: node.file }, seen));
  }
  return out;
}

function childNodes(nodes, key) {
  const out = [];
  for (const n of nodes) {
    // set paths carry array indexes as text ("0", or "-" to append)
    if (n.s.items && typeof n.s.items === "object" && (typeof key === "number" || /^(\d+|-)$/.test(key))) {
      out.push(...expand({ s: n.s.items, file: n.file }));
    } else if (typeof key === "number") {
      continue;
    } else if (n.s.properties && Object.hasOwn(n.s.properties, key)) {
      out.push(...expand({ s: n.s.properties[key], file: n.file }));
    } else if (n.s.additionalProperties && typeof n.s.additionalProperties === "object") {
      out.push(...expand({ s: n.s.additionalProperties, file: n.file }));
    }
  }
  return out;
}

function schemaNodesAt(segments) {
  let nodes = expand(rootNode());
  for (const seg of segments) nodes = childNodes(nodes, seg);
  return nodes;
}

// ---------- canonical order (ore fmt) ----------

function orderValue(value, nodes) {
  if (Array.isArray(value)) {
    const item = childNodes(nodes, 0);
    return value.map((v) => orderValue(v, item));
  }
  if (value === null || typeof value !== "object") return value;
  const rank = new Map();
  for (const n of nodes) {
    for (const k of Object.keys(n.s.properties ?? {})) if (!rank.has(k)) rank.set(k, rank.size);
  }
  const keys = Object.keys(value);
  const known = keys.filter((k) => rank.has(k)).sort((a, b) => rank.get(a) - rank.get(b));
  const rest = keys.filter((k) => !rank.has(k)); // unknown keys keep file order, after the known ones
  const ordered = [...known, ...rest];
  // $schema always leads, whatever the schema says.
  if (ordered.includes("$schema")) ordered.splice(0, 0, ...ordered.splice(ordered.indexOf("$schema"), 1));
  // fromEntries defines own properties: assigning out["__proto__"] would drop the key.
  return Object.fromEntries(ordered.map((k) => [k, orderValue(value[k], childNodes(nodes, k))]));
}

// Canonical text for a deal: schema property order, 2-space indent, one trailing newline.
export function canonicalText(deal) {
  return JSON.stringify(orderValue(deal, expand(rootNode())), null, 2) + "\n";
}

// ---------- lossless check ----------

// A number as sign, significant digits and power of ten, so that 1.50, 1.5 and 15e-1 compare equal.
function decimalForm(text) {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!m) return null; // Infinity
  const [, sign, int, frac = "", exp = "0"] = m;
  const digits = (int + frac).replace(/^0+/, "");
  const significant = digits.replace(/0+$/, "");
  if (significant === "") return `${sign}0`;
  return `${sign}${significant}e${Number(exp) - frac.length + digits.length - significant.length}`;
}

// What JSON.parse + JSON.stringify would silently change in a (valid) JSON text:
// a repeated key, or a number that comes back as a different value. Returns a
// message naming the first one, or null when rewriting the text keeps every value.
export function lossProblem(text) {
  const stack = []; // open containers: { keys, at } for objects, { at } for arrays
  const top = () => stack[stack.length - 1];
  const where = () => "/" + stack.map((f) => f.at).join("/");
  const line = (index) => text.slice(0, index).split("\n").length;
  let expectKey = false;
  for (const m of text.matchAll(/"(?:[^"\\]+|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}\[\],:]/g)) {
    const token = m[0];
    if (token === "{") {
      stack.push({ keys: new Set(), at: "" });
      expectKey = true;
    } else if (token === "[") {
      stack.push({ at: 0 });
      expectKey = false;
    } else if (token === "}" || token === "]") {
      stack.pop();
      expectKey = false;
    } else if (token === ",") {
      if (top().keys) expectKey = true;
      else top().at++;
    } else if (token === ":") {
      expectKey = false;
    } else if (token[0] === '"') {
      if (!expectKey) continue;
      const key = JSON.parse(token);
      top().at = key;
      if (top().keys.has(key)) return `duplicate key ${token} at ${where()} (line ${line(m.index)}): only the last value would be kept`;
      top().keys.add(key);
    } else {
      const written = JSON.stringify(Number(token));
      if (decimalForm(token) !== decimalForm(written)) {
        return `number ${token} at ${where()} (line ${line(m.index)}) would be rewritten as ${written}`;
      }
    }
  }
  return null;
}

// ---------- paths ----------

// "/a/b/0" is a JSON pointer; anything else is dotted: a.b[0].c, a.b.0.c, or a.b[-] to append.
export function parsePath(text) {
  if (typeof text !== "string" || text === "" || text === "/") throw new Error("empty path");
  // Git Bash turns an argument like /property/name=x into C:/Program Files/Git/property/name=x.
  if (/^[A-Za-z]:[\\/]/.test(text)) throw new Error("this is a file system path; in Git Bash use the dotted form (property.name) or set MSYS_NO_PATHCONV=1");
  let segs;
  if (text.startsWith("/")) {
    segs = text.slice(1).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"));
  } else {
    segs = [];
    for (const part of text.split(".")) {
      const m = /^([^[\]]*)((?:\[(?:\d+|-)\])*)$/.exec(part);
      if (!m) throw new Error(`bad path segment "${part}"`);
      if (m[1] !== "") segs.push(m[1]);
      else if (m[2] === "") throw new Error("empty path segment");
      for (const idx of m[2].matchAll(/\[(\d+|-)\]/g)) segs.push(idx[1]);
    }
  }
  if (segs.some((s) => s === "")) throw new Error("empty path segment");
  if (segs.includes("__proto__")) throw new Error("__proto__ is not a field");
  return segs;
}

// Array indexes come back as numbers, object keys as strings, resolved against the real document.
function walk(deal, segs) {
  let cur = deal;
  const resolved = [];
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i];
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg) || Number(seg) >= cur.length) throw new Error(`no array element ${seg} at /${resolved.join("/")}`);
      cur = cur[Number(seg)];
      resolved.push(Number(seg));
    } else if (cur && typeof cur === "object") {
      if (!Object.hasOwn(cur, seg)) throw new Error(`no such field "${seg}" at /${resolved.join("/")}`);
      cur = cur[seg];
      resolved.push(seg);
    } else {
      throw new Error(`cannot step into "${seg}": /${resolved.join("/")} is not an object or array`);
    }
  }
  return { parent: cur, resolved };
}

// ---------- value parsing ----------

// JSON first (numbers, true/false/null, objects, quoted strings); otherwise the raw text is a string.
// When the schema says the field is a string, a number-looking value stays text (postal codes, ids).
export function parseValue(raw, segments, { asString = false } = {}) {
  if (asString) return raw;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return raw;
  }
  // Refuses rather than store something other than what was typed.
  const asJson = () => {
    const problem = lossProblem(raw);
    if (problem) throw new Error(`${problem}; pass --string to store it as text`);
    return value;
  };
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    const types = schemaNodesAt(segments).flatMap((n) => (Array.isArray(n.s.type) ? n.s.type : n.s.type ? [n.s.type] : []));
    const wantsString = types.includes("string") && !types.includes(value === null ? "null" : typeof value === "number" ? "number" : "boolean") && !(typeof value === "number" && types.includes("integer"));
    if (wantsString) return raw;
  }
  return asJson();
}

// Set a value in place. New object keys may be created (optional blocks); array elements may be
// replaced or appended at exactly length. Returns { path, before, after, created }.
export function setPath(deal, pathText, value) {
  const segs = parsePath(pathText);
  const { parent, resolved } = walk(deal, segs);
  const last = segs[segs.length - 1];
  const where = "/" + resolved.join("/");
  let before, key, created = false;
  if (Array.isArray(parent)) {
    if (last === "-") key = parent.length;
    else if (/^\d+$/.test(last)) key = Number(last);
    else throw new Error(`"${last}" is not an array index at ${where}`);
    if (key > parent.length) throw new Error(`index ${key} is past the end of the array at ${where} (length ${parent.length})`);
    created = key === parent.length;
    before = parent[key];
  } else if (parent && typeof parent === "object") {
    key = last;
    created = !Object.hasOwn(parent, key);
    before = created ? undefined : parent[key];
  } else {
    throw new Error(`cannot set "${last}": ${where} is not an object or array`);
  }
  parent[key] = value;
  return { path: "/" + [...resolved, key].join("/"), before, after: value, created };
}

export { schemaNodesAt };
