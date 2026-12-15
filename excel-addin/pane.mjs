// Task-pane logic, DOM-free. The host objects are injected (`excel` is the
// Excel namespace Office.js provides), so a stub drives this under Node.
// The calls against the real Excel object model below are NOT exercised in
// desktop Excel.
import { summarize, summaryRows } from "./core.mjs";

/**
 * Join the selected range's cells into .ore text: non-empty cells in order,
 * joined with no separator, so JSON split across cells at any point (even
 * inside a string) is rebuilt exactly. A file broken into one line per cell
 * still parses, since JSON ignores the missing newlines.
 */
export function textFromValues(values) {
  return values.flat().filter((v) => v !== "" && v !== null && v !== undefined).map(String).join("");
}

/** Read .ore text from the current selection. */
export async function readSelection(excel) {
  return excel.run(async (ctx) => {
    const range = ctx.workbook.getSelectedRange();
    range.load("values");
    await ctx.sync();
    return textFromValues(range.values);
  });
}

/** Write rows (array of arrays) to A1 of an existing named sheet; throws if the sheet is missing (callers use the Safe variants). */
export async function writeRows(excel, sheetName, rows) {
  return excel.run(async (ctx) => {
    const sheet = ctx.workbook.worksheets.getItem(sheetName);
    const width = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
    const range = sheet.getRange("A1").getResizedRange(padded.length - 1, width - 1);
    range.values = padded;
    await ctx.sync();
    return padded.length;
  });
}

/** Validate + run the text; optionally write summary then messages into a sheet. */
export async function runOnText(excel, text, { sheetName } = {}) {
  const s = summarize(text);
  if (sheetName) {
    const rows = summaryRows(s);
    rows.push(["", ""], ["Messages", ""]);
    for (const m of s.messages) rows.push([m.severity, m.text]);
    await writeRows(excel, sheetName, rows);
  }
  return s;
}

/** Selection to summary in one call (what the "Run" button does). */
export async function runOnSelection(excel, opts) {
  return runOnText(excel, await readSelection(excel), opts);
}

/**
 * Never throws: returns { ok:true, summary } or { ok:false, error } so the pane
 * can show a message (for example when the named sheet does not exist).
 */
export async function runOnSelectionSafe(excel, opts) {
  try {
    return { ok: true, summary: await runOnSelection(excel, opts) };
  } catch (e) {
    return { ok: false, error: `Could not run: ${e?.message ?? e}` };
  }
}

export async function runOnTextSafe(excel, text, opts) {
  try {
    return { ok: true, summary: await runOnText(excel, text, opts) };
  } catch (e) {
    return { ok: false, error: `Could not run: ${e?.message ?? e}` };
  }
}
