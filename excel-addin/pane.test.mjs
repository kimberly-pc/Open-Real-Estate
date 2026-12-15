// Drives pane.mjs with a stub of the Excel object model (a fake; says nothing
// about how real Office.js behaves).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runOnSelection, runOnText, textFromValues, runOnSelectionSafe } from "./pane.mjs";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");

function stubExcel(selectionValues) {
  const written = {};
  const mk = (sheetName) => ({
    getRange: () => ({
      getResizedRange: (r, c) => ({
        _dims: [r + 1, c + 1],
        set values(v) { written[sheetName] = v; },
      }),
    }),
  });
  const excel = {
    written,
    run: async (fn) => fn({
      sync: async () => {},
      workbook: {
        getSelectedRange: () => ({ values: selectionValues, load() {} }),
        worksheets: { getItem: (n) => mk(n) },
      },
    }),
  };
  return excel;
}

test("textFromValues drops empties and joins with no separator", () => {
  assert.equal(textFromValues([["a", ""], [null, 3]]), "a3");
});

test("JSON split across cells, even inside a string, is rebuilt", () => {
  const json = JSON.stringify({ k: "hello world", n: [1, 2] });
  const chunks = [json.slice(0, 9), json.slice(9, 15), json.slice(15)].map((c) => [c]);
  assert.equal(textFromValues(chunks), json);
});

test("a missing sheet is reported, not thrown", async () => {
  const text = readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8");
  const excel = stubExcel([[text]]);
  const orig = excel.run;
  excel.run = (fn) => orig((ctx) => fn({ ...ctx, workbook: { ...ctx.workbook, worksheets: { getItem: () => { throw new Error("The requested resource doesn't exist"); } } } }));
  const r = await runOnSelectionSafe(excel, { sheetName: "Nope" });
  assert.equal(r.ok, false);
  assert.match(r.error, /Could not run/);
});

test("selection holding a real example is read, run and written to a sheet", async () => {
  const text = readFileSync(join(root, "examples", "single-tenant-nnn.ore"), "utf8");
  const excel = stubExcel(text.split("\n").map((l) => [l]));
  const s = await runOnSelection(excel, { sheetName: "ORE" });
  assert.equal(s.valid, true);
  const rows = excel.written.ORE;
  assert.deepEqual(rows[0], ["Valid", "yes"]);
  assert.equal(rows.find((r) => r[0] === "Year 1 NOI")[1], s.year1NOI);
  assert.ok(rows.every((r) => r.length === 2));
});

test("invalid selection writes the verdict and messages, no numbers", async () => {
  const excel = stubExcel([["{\"formatVersion\": "]]);
  const s = await runOnSelection(excel, { sheetName: "ORE" });
  assert.equal(s.valid, false);
  const rows = excel.written.ORE;
  assert.deepEqual(rows[0], ["Valid", "no"]);
  assert.ok(rows.some((r) => r[0] === "error"));
  assert.ok(!rows.some((r) => r[0] === "Year 1 NOI"));
});

test("no sheet name: nothing is written", async () => {
  const excel = stubExcel([[""]]);
  const s = await runOnText(excel, "{}");
  assert.equal(s.valid, false);
  assert.deepEqual(excel.written, {});
});
