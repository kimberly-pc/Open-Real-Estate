// Schema-driven forms: turn the ORE JSON Schema into a form model, and a form
// model plus a value into editor markup. Pure and DOM-free (runs in the browser
// and in Node); the viewer injects its own widget helpers into the renderer.
//
// What the model understands (native widget): string, date, number, integer,
// boolean, enum (and a oneOf of consts), nested objects, arrays of anything the
// model understands, and maps (additionalProperties with a schema).
// What it does not (explicit JSON fallback, with a reason): oneOf/anyOf of
// shapes, mixed-type unions, free-form objects, tuples, untyped nodes, and
// recursion past a depth limit. Conditional rules (if/then/else, not, allOf)
// are listed on the field as `rules`; they are enforced by the validator, not
// by the form.
// Extension keys (`x-...`) and any key the schema does not name are never
// shown as widgets and never dropped: edits are applied to a copy of the
// existing value, in place, so key order and unknown keys survive.

// ------------------------------------------------------------- registry

/** A registry resolves $ref across the schema files. `docs` is an array of parsed schemas. */
export function createRegistry(docs) {
  const byId = new Map();
  for (const d of docs) if (d.$id) byId.set(d.$id, d);
  return { byId, root: docs.find((d) => d.$id?.endsWith("/ore.schema.json")) ?? docs[0] };
}

function pointer(doc, frag) {
  let node = doc;
  for (const raw of frag.replace(/^#?\/?/, "").split("/").filter(Boolean)) {
    node = node?.[decodeURIComponent(raw).replace(/~1/g, "/").replace(/~0/g, "~")];
  }
  return node;
}

/** Follow $ref (also chained refs). Siblings of $ref (e.g. description) win over the target's. */
export function resolveNode(reg, node, base, guard = 0) {
  if (!node || typeof node !== "object" || typeof node.$ref !== "string") return { node, base };
  if (guard > 20) throw new Error(`$ref chain too deep at ${node.$ref}`);
  const [file, frag = ""] = node.$ref.split("#");
  const id = file ? new URL(file, base).href : base;
  const doc = reg.byId.get(id);
  if (!doc) throw new Error(`Unresolved $ref ${node.$ref} (from ${base})`);
  const target = frag ? pointer(doc, frag) : doc;
  if (!target) throw new Error(`Unresolved $ref ${node.$ref} (from ${base})`);
  const { $ref, ...siblings } = node;
  const r = resolveNode(reg, target, id, guard + 1);
  return { node: { ...r.node, ...siblings }, base: r.base };
}

// ------------------------------------------------------------- labels

const UNIT_SUFFIX = [
  [/PerSFPerYear$/, "$/SF/yr"], [/PerSF$/, "$/SF"], [/Percent$/, "%"], [/SF$/, "SF"], [/Ft$/, "ft"],
  [/Months$/, "months"], [/Years$/, "years"], [/Days$/, "days"], [/Acres$/, "acres"], [/Usd$/, "USD"],
];

/** "growthOverridePercent" -> "Growth override percent"; "buildingSF" -> "Building SF". */
export function humanize(name) {
  const words = String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w, i) => (/^[A-Z0-9]{2,}$/.test(w) ? w : i === 0 ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase()));
  return words.join(" ");
}

export const unitOf = (name) => UNIT_SUFFIX.find(([re]) => re.test(name))?.[1];

// ------------------------------------------------------------- the model

const MAX_DEPTH = 12;
const isExt = (k) => /^x-/.test(k);

/**
 * Build a field model. Kinds:
 *  native leaves: text, date, number, integer, boolean, enum
 *  containers:    group (fields[]), list (item), map (value)
 *  fallback:      json (with `reason`)
 */
export function buildField(reg, rawNode, base, name = "", opts = {}) {
  const depth = opts.depth ?? 0;
  const field = { name, label: humanize(name), required: !!opts.required, base };
  if (depth > MAX_DEPTH) return fallback(field, rawNode, "recursion limit");
  let node;
  try { ({ node, base } = resolveNode(reg, rawNode, base)); field.base = base; }
  catch (e) { return fallback(field, rawNode, e.message); }
  if (typeof node === "boolean") return fallback(field, node, node ? "any value" : "forbidden");

  if (node.description) field.description = node.description;
  if ("default" in node) field.default = node.default;
  const unit = unitOf(name);
  if (unit) field.unit = unit;
  const rules = ["if", "then", "else", "not", "allOf", "dependentRequired", "dependentSchemas"].filter((k) => k in node);
  if (rules.length) field.rules = rules;

  if (node.const !== undefined) return { ...field, kind: "enum", options: [node.const] };
  if (Array.isArray(node.enum)) return { ...field, kind: "enum", options: node.enum };

  for (const key of ["oneOf", "anyOf"]) {
    if (!node[key]) continue;
    const branches = node[key].map((b) => resolveNode(reg, b, base).node);
    if (branches.every((b) => b && b.const !== undefined)) return { ...field, kind: "enum", options: branches.map((b) => b.const) };
    return fallback(field, node, `${key} of shapes`);
  }

  let type = node.type;
  if (Array.isArray(type)) {
    const real = type.filter((t) => t !== "null");
    if (real.length === 1) { type = real[0]; field.nullable = true; }
    else return fallback(field, node, `mixed type ${type.join("|")}`);
  }
  if (type === "string") {
    const f = { ...field, kind: node.format === "date" ? "date" : "text" };
    for (const k of ["format", "pattern", "minLength", "maxLength"]) if (node[k] !== undefined) f[k] = node[k];
    return f;
  }
  if (type === "number" || type === "integer") {
    const f = { ...field, kind: type };
    for (const k of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]) if (node[k] !== undefined) f[k] = node[k];
    return f;
  }
  if (type === "boolean") return { ...field, kind: "boolean" };
  if (type === "array") {
    if (!node.items || node.prefixItems) return fallback(field, node, node.prefixItems ? "tuple array" : "array without items");
    const item = buildField(reg, node.items, base, "item", { depth: depth + 1 });
    const f = { ...field, kind: "list", item };
    for (const k of ["minItems", "maxItems", "uniqueItems"]) if (node[k] !== undefined) f[k] = node[k];
    return f;
  }
  if (type === "object" || node.properties) {
    const ap = node.additionalProperties;
    const pp = Object.keys(node.patternProperties ?? {}).filter((p) => p !== "^x-");
    if (node.properties) {
      const req = new Set(node.required ?? []);
      const fields = Object.entries(node.properties).map(([k, v]) => buildField(reg, v, base, k, { required: req.has(k), depth: depth + 1 }));
      return { ...field, kind: "group", fields };
    }
    if (ap && typeof ap === "object" && pp.length === 0) {
      return { ...field, kind: "map", value: buildField(reg, ap, base, "value", { depth: depth + 1 }) };
    }
    return fallback(field, node, "free-form object");
  }
  return fallback(field, node, "no type");
}

function fallback(field, node, reason) {
  return { ...field, kind: "json", reason, rawNode: node };
}

/** The model of a whole deal file (the root schema). */
export const buildRootModel = (reg) => buildField(reg, reg.root, reg.root.$id, "deal");

// ------------------------------------------------------------- coverage

/** Every leaf (native or fallback) reachable in the model, with its path of names. */
export function leaves(field, path = []) {
  const here = field.name ? [...path, field.name] : path;
  if (field.kind === "group") return field.fields.flatMap((f) => leaves(f, here));
  if (field.kind === "list") return leaves(field.item, here);
  if (field.kind === "map") return leaves(field.value, here);
  return [{ path: here.join("."), kind: field.kind, reason: field.reason }];
}

export function coverage(model) {
  const all = leaves(model);
  const native = all.filter((l) => l.kind !== "json");
  const fb = all.filter((l) => l.kind === "json");
  return { total: all.length, native: native.length, fallback: fb.length, percentNative: all.length ? (100 * native.length) / all.length : 0, fallbacks: fb };
}

/** Every property name written under a raw schema node (used to check nothing is silently skipped). */
export function rawNames(reg, rawNode, base, out = new Set(), seen = new Set(), depth = 0) {
  if (depth > MAX_DEPTH || !rawNode || typeof rawNode !== "object") return out;
  let node = rawNode;
  if (typeof rawNode.$ref === "string") {
    try { ({ node, base } = resolveNode(reg, rawNode, base)); } catch { return out; }
    const key = `${base}|${rawNode.$ref}`;
    if (seen.has(key)) return out;
    seen.add(key);
  }
  for (const [k, v] of Object.entries(node.properties ?? {})) { out.add(k); rawNames(reg, v, base, out, seen, depth + 1); }
  if (node.items) rawNames(reg, node.items, base, out, seen, depth + 1);
  if (node.additionalProperties && typeof node.additionalProperties === "object") rawNames(reg, node.additionalProperties, base, out, seen, depth + 1);
  for (const k of ["oneOf", "anyOf", "allOf"]) for (const b of node[k] ?? []) rawNames(reg, b, base, out, seen, depth + 1);
  for (const k of ["if", "then", "else"]) if (node[k]) rawNames(reg, node[k], base, out, seen, depth + 1);
  return out;
}

/** Names the model shows (widgets) plus names inside fallback subtrees (shown as JSON). */
export function modelNames(reg, field, out = new Set()) {
  if (field.name && field.kind !== "json") out.add(field.name);
  if (field.kind === "group") for (const f of field.fields) modelNames(reg, f, out);
  if (field.kind === "list") modelNames(reg, field.item, out);
  if (field.kind === "map") modelNames(reg, field.value, out);
  if (field.kind === "json") {
    if (field.name) out.add(field.name);
    rawNames(reg, field.rawNode, field.base, out);
  }
  return out;
}

// ------------------------------------------------------------- values

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const pathKey = (path) => JSON.stringify(path);

/**
 * The editable values of `data` under `field`, as a flat Map of pathKey -> value,
 * one entry per native or fallback leaf that is present. Containers recurse.
 * Keys the model does not name (extensions, unknown) are not listed: they
 * simply stay in place when values are applied.
 */
export function extractValues(field, data, path = [], out = new Map()) {
  if (data === undefined) return out;
  if (field.kind === "group") {
    if (data && typeof data === "object" && !Array.isArray(data)) for (const f of field.fields) extractValues(f, data[f.name], [...path, f.name], out);
  } else if (field.kind === "list") {
    if (Array.isArray(data)) data.forEach((x, i) => extractValues(field.item, x, [...path, i], out));
  } else if (field.kind === "map") {
    if (data && typeof data === "object" && !Array.isArray(data)) for (const [k, v] of Object.entries(data)) if (!isExt(k)) extractValues(field.value, v, [...path, k], out);
  } else out.set(pathKey(path), data);
  return out;
}

/** Return a copy of `data` with `path` set to `value` (undefined removes it). Existing keys keep their position; new keys go last. */
export function setIn(data, path, value) {
  if (path.some((p) => p === "__proto__" || p === "constructor" || p === "prototype")) throw new Error(`Refusing to set a path through ${path.find((p) => ["__proto__", "constructor", "prototype"].includes(p))}`);
  const root = structuredClone(data);
  let o = root;
  for (let i = 0; i < path.length - 1; i++) {
    if (o[path[i]] == null || typeof o[path[i]] !== "object") o[path[i]] = typeof path[i + 1] === "number" ? [] : {};
    o = o[path[i]];
  }
  const last = path[path.length - 1];
  if (value === undefined) { if (Array.isArray(o)) o.splice(last, 1); else delete o[last]; } else o[last] = value;
  return root;
}

/** Apply a Map of values (as from extractValues, possibly edited) onto a copy of `data`. Only changed leaves are touched. */
export function applyValues(data, values) {
  let out = structuredClone(data);
  for (const [k, v] of values) {
    const path = JSON.parse(k);
    let cur = out;
    for (const p of path) cur = cur?.[p];
    if (!same(cur, v)) out = setIn(out, path, v);
  }
  return out;
}

/** Parse what a person typed into the value a field stores. { ok, value } (value undefined = remove) or { ok:false, why }. */
export function coerce(field, text) {
  const raw = String(text ?? "").trim();
  if (field.kind === "boolean") return { ok: true, value: raw === "true" || raw === "on" };
  if (field.kind === "json") {
    if (raw === "") return { ok: true, value: undefined };
    try { return { ok: true, value: JSON.parse(raw) }; } catch (e) { return { ok: false, why: `Not valid JSON: ${e.message}` }; }
  }
  if (raw === "") return field.required ? { ok: false, why: `${field.label} is required.` } : { ok: true, value: undefined };
  if (field.kind === "number" || field.kind === "integer") {
    const plain = raw.replace(/^\$/, "").replace(/%$/, "").trim();
    const digits = /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(plain) ? plain.replace(/,/g, "") : plain;
    const n = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(digits) ? Number(digits) : NaN;
    if (!Number.isFinite(n)) return { ok: false, why: `"${raw}" is not a number.` };
    if (field.kind === "integer" && !Number.isInteger(n)) return { ok: false, why: `${field.label} must be a whole number.` };
    if (field.minimum !== undefined && n < field.minimum) return { ok: false, why: `${field.label} must be at least ${field.minimum}.` };
    if (field.maximum !== undefined && n > field.maximum) return { ok: false, why: `${field.label} must be at most ${field.maximum}.` };
    if (field.exclusiveMinimum !== undefined && n <= field.exclusiveMinimum) return { ok: false, why: `${field.label} must be above ${field.exclusiveMinimum}.` };
    if (field.exclusiveMaximum !== undefined && n >= field.exclusiveMaximum) return { ok: false, why: `${field.label} must be below ${field.exclusiveMaximum}.` };
    return { ok: true, value: n };
  }
  if (field.kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? { ok: true, value: raw } : { ok: false, why: "Dates are YYYY-MM-DD." };
  if (field.kind === "enum") {
    const hit = field.options.find((o) => String(o) === raw);
    return hit === undefined ? { ok: false, why: `${raw} is not one of: ${field.options.join(", ")}.` } : { ok: true, value: hit };
  }
  if (field.minLength !== undefined && raw.length < field.minLength) return { ok: false, why: `${field.label} needs at least ${field.minLength} character(s).` };
  if (field.maxLength !== undefined && raw.length > field.maxLength) return { ok: false, why: `${field.label} is limited to ${field.maxLength} characters.` };
  if (field.pattern && !new RegExp(field.pattern).test(raw)) return { ok: false, why: `${field.label} does not match the required pattern.` };
  return { ok: true, value: raw };
}

/** A starting value for a new list item: required fields only, using defaults, first enum option, minimum, or empty. */
export function skeleton(field) {
  if (field.default !== undefined) return structuredClone(field.default);
  switch (field.kind) {
    case "group": return Object.fromEntries(field.fields.filter((f) => f.required).map((f) => [f.name, skeleton(f)]));
    case "list": return [];
    case "map": return {};
    case "enum": return field.options[0];
    case "boolean": return false;
    case "number": case "integer": return field.minimum ?? (field.exclusiveMinimum !== undefined ? field.exclusiveMinimum + 1 : 0);
    case "json": return null;
    default: return "";
  }
}

/** Add a skeleton item to the list at `path` (copy returned). */
export function addItem(field, data, path, at) {
  let list = path.reduce((o, k) => o?.[k], data);
  const next = Array.isArray(list) ? [...list] : [];
  next.splice(at ?? next.length, 0, skeleton(field.item));
  return setIn(data, path, next);
}

/** Remove item `i` of the list at `path` (copy returned). */
export function removeItem(data, path, i) {
  return setIn(data, [...path, i], undefined);
}

/** Descend the model along a data path (names for groups, indexes/keys for lists/maps). */
export function fieldAt(model, path) {
  let f = model;
  for (const p of path) {
    if (f.kind === "group") f = f.fields.find((x) => x.name === p);
    else if (f.kind === "list") f = f.item;
    else if (f.kind === "map") f = f.value;
    else return undefined;
    if (!f) return undefined;
  }
  return f;
}

// ------------------------------------------------------------- rendering

/**
 * Render `data` under `field` as markup. `h` supplies the viewer's widgets, so
 * this stays pure: { esc, num(path,value,field), text(...), date(...), sel(path,value,options,field),
 * bool(path,value,field), json(path,value,field), btn(op,label,args,title) }.
 * Keys in the data the model does not name are counted, never hidden or dropped.
 */
export function renderForm(field, data, path, h) {
  const row = (f, p, body) => `<div class="sf-row"><label class="sf-label">${h.esc(f.label)}${f.required ? ' <span class="sf-req" title="Required">*</span>' : ""}</label><span class="sf-input">${body}</span>${f.unit && f.kind !== "boolean" && f.kind !== "json" ? ` <span class="muted">${h.esc(f.unit)}</span>` : ""}${f.description ? `<div class="muted sf-help">${h.esc(f.description)}</div>` : ""}</div>`;
  switch (field.kind) {
    case "group": {
      const known = new Set(field.fields.map((f) => f.name));
      const extra = data && typeof data === "object" ? Object.keys(data).filter((k) => !known.has(k)) : [];
      const note = extra.length ? `<div class="muted sf-help">${extra.length} other field${extra.length === 1 ? "" : "s"} in this block (${h.esc(extra.join(", "))}) kept as written.</div>` : "";
      return field.fields.map((f) => renderForm(f, data?.[f.name], [...path, f.name], h)).join("") + note;
    }
    case "list": {
      const items = Array.isArray(data) ? data : [];
      const body = items.map((x, i) => `<div class="sf-item"><div class="sf-itemhead">${h.esc(field.label)} ${i + 1} ${h.btn("formRemove", "×", { path, i }, `Remove ${field.label.toLowerCase()} ${i + 1}`)}</div>${renderItem(field.item, x, [...path, i], h)}</div>`).join("");
      const canAdd = field.maxItems === undefined || items.length < field.maxItems;
      return `<div class="sf-list"><div class="sf-listhead">${h.esc(field.label)}${field.required ? " *" : ""}</div>${body}${canAdd ? h.btn("formAdd", `+ Add ${field.label.toLowerCase()}`, { path }) : ""}</div>`;
    }
    case "map": {
      const entries = data && typeof data === "object" ? Object.entries(data).filter(([k]) => !isExt(k)) : [];
      return `<div class="sf-list"><div class="sf-listhead">${h.esc(field.label)}</div>${entries.map(([k, v]) => `<div class="sf-item"><div class="sf-itemhead">${h.esc(k)}</div>${renderItem(field.value, v, [...path, k], h)}</div>`).join("")}</div>`;
    }
    case "enum": return row(field, path, h.sel(path, data, field.options, field));
    case "boolean": return row(field, path, h.bool(path, data, field));
    case "number": case "integer": return row(field, path, h.num(path, data, field));
    case "date": return row(field, path, h.date(path, data, field));
    case "text": return row(field, path, h.text(path, data, field));
    default: return row(field, path, `${h.json(path, data, field)} <span class="muted">JSON editor (${h.esc(field.reason ?? "not covered by a form")})</span>`);
  }
}

// A list item or map value that is itself a group renders its fields; a scalar item renders as one row.
function renderItem(field, data, path, h) {
  return renderForm({ ...field, name: field.kind === "group" ? field.name : "value", label: field.kind === "group" ? field.label : "Value" }, data, path, h);
}
