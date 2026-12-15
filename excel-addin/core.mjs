// DOM-free, Office-free core of the ORE Excel add-in scaffold.
//
// Takes the text of a `.ore` file, runs the standalone schema validator (which
// also runs the cross-field lint) and, when the file is valid, the reference
// engine's computeAll. Returns a flat summary. Nothing here touches Office.js
// or the DOM, so it runs unchanged under Node and in a browser.
//
// Imports are relative to the repo layout (engine/dist is built by `npm run
// build` at the repo root). Serve the repo root statically; see README.md.

import { validate } from "../validator/ore-validate-standalone.mjs";
import { computeAll } from "../engine/dist/index.js";

/** Normalised message list from a validate() result. */
function messagesFrom(v) {
  const out = [];
  if (v.parseError) out.push({ severity: "error", text: String(v.parseError) });
  for (const e of v.schemaErrors || []) out.push({ severity: "error", text: String(e) });
  for (const p of v.problems || []) {
    if (typeof p === "string") {
      out.push({ severity: "error", text: p });
    } else {
      out.push({ severity: p.severity || "error", text: [p.code, p.path, p.message].filter(Boolean).join(" ") });
    }
  }
  return out;
}

const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/**
 * @param {string|object} oreText the `.ore` content (JSON text, or a parsed object)
 * @returns flat summary; `valid:false` means no engine numbers are returned.
 */
export function summarize(oreText) {
  const v = validate(oreText);
  const messages = messagesFrom(v);
  const base = {
    valid: !!v.valid,
    messages,
    errorCount: messages.filter((m) => m.severity === "error").length,
    warningCount: messages.filter((m) => m.severity !== "error").length,
    engineVersion: null,
    year1NOI: null,
    stabilizedNOI: null,
    value: null,
    valueSource: null,
    directCapValue: null,
    dcfValue: null,
    unleveredIRRPercent: null,
    leveredIRRPercent: null,
    engineWarnings: [],
  };
  if (!v.valid) return base;
  const deal = typeof oreText === "string" ? JSON.parse(oreText) : oreText;
  const r = computeAll(deal);
  return {
    ...base,
    engineVersion: r.engineVersion ?? null,
    year1NOI: num(r.noi?.year1NOI),
    stabilizedNOI: num(r.noi?.stabilizedAtMarketNOI),
    value: num(r.concluded?.value),
    valueSource: r.concluded?.source ?? null,
    directCapValue: num(r.directCap?.indicatedValue),
    dcfValue: num(r.dcf?.indicatedValue),
    unleveredIRRPercent: num(r.returns?.unlevered?.irrPercent),
    leveredIRRPercent: num(r.returns?.levered?.irrPercent),
    engineWarnings: (r.warnings || []).map((w) => (typeof w === "string" ? w : `${w.code}: ${w.message}`)),
    _result: r,
  };
}

/** Rows for writing the summary into a sheet: [label, value] pairs. */
export function summaryRows(s) {
  const rows = [
    ["Valid", s.valid ? "yes" : "no"],
    ["Errors", s.errorCount],
    ["Warnings", s.warningCount],
  ];
  if (s.valid) {
    rows.push(
      ["Engine version", s.engineVersion],
      ["Year 1 NOI", s.year1NOI],
      ["Stabilized NOI", s.stabilizedNOI],
      ["Concluded value", s.value],
      ["Value source", s.valueSource],
      ["Direct cap value", s.directCapValue],
      ["DCF value", s.dcfValue],
      ["Unlevered IRR %", s.unleveredIRRPercent],
      ["Levered IRR %", s.leveredIRRPercent],
      ["Engine warnings", s.engineWarnings.length],
    );
  }
  return rows;
}

// One-entry cache so a column of =ORE.* cells over the same text computes once.
let last = { text: null, summary: null };
export function summarizeCached(oreText) {
  if (last.text === oreText) return last.summary;
  const summary = summarize(oreText);
  last = { text: oreText, summary };
  return summary;
}

/** Custom-function implementations, keyed by the `id` in functions.json. */
function need(oreText) {
  if (typeof oreText !== "string" || !oreText.trim()) throw new Error("ORE: first argument must be the .ore JSON text");
  const s = summarizeCached(oreText);
  if (!s.valid) throw new Error(`ORE: file is not valid (${s.errorCount} errors); first: ${s.messages[0]?.text ?? ""}`);
  return s;
}

export const customFunctions = {
  /** NOI(ore, [year]) : year 1..hold from the annual cash flows; "stabilized" for stabilized-at-market NOI; default year 1. */
  NOI(oreText, year) {
    const s = need(oreText);
    if (year === undefined || year === null || year === "" || Number(year) === 1) return s.year1NOI;
    if (Number.isNaN(Number(year)) && String(year).toLowerCase() !== "stabilized") throw new Error("ORE: year must be a number or \"stabilized\"");
    if (String(year).toLowerCase() === "stabilized") return s.stabilizedNOI;
    const row = s._result.cashFlows.annual.find((a) => a.year === Number(year));
    if (!row) throw new Error(`ORE: no year ${year} in the hold`);
    return row.noi;
  },
  /** VALUE(ore, [method]) : "concluded" (default), "dcf" or "directcap". */
  VALUE(oreText, method) {
    const s = need(oreText);
    const m = String(method ?? "concluded").toLowerCase();
    const v = m === "concluded" ? s.value : m === "dcf" ? s.dcfValue : m === "directcap" ? s.directCapValue : undefined;
    if (v === undefined) throw new Error('ORE: method must be "concluded", "dcf" or "directcap"');
    if (v === null) throw new Error(`ORE: the file has no ${m} value`);
    return v;
  },
  /** IRR(ore, [levered]) : percent; unlevered unless levered is TRUE. */
  IRR(oreText, levered) {
    const s = need(oreText);
    const lev = levered === true || String(levered).toLowerCase() === "true";
    const v = lev ? s.leveredIRRPercent : s.unleveredIRRPercent;
    if (v === null) throw new Error("ORE: no levered return (the file has no debt)");
    return v;
  },
};
