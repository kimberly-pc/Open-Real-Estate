// The viewer's annual table must add across: NOI plus every column to its right
// of NOI equals cash flow. The table function is read out of demo/index.html.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeAll, computePortfolio } from "../engine/dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "demo", "index.html"), "utf8");
const escSrc = html.match(/const esc = [^\n]+/)[0];
const source = html.match(/function annualCfTable\(rows\) \{[\s\S]*?\n\}/)[0];
const annualCfTable = new Function("usd", `${escSrc}\n${source}\nreturn annualCfTable;`)((n) => `{${n}}`);

function checkRows(label, rows) {
  const table = annualCfTable(rows);
  const heads = [...table.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => m[1]);
  const body = [...table.split("<tbody>")[1].matchAll(/<tr>(.*?)<\/tr>/g)];
  assert.equal(body.length, rows.length, label);
  for (const [, tr] of body) {
    const cells = [...tr.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
    assert.equal(cells.length, heads.length, `${label}: cells match headers`);
    const values = cells.map((c) => Number(c.match(/\{(.*?)\}/)?.[1]));
    const noi = heads.indexOf("NOI"), cf = heads.indexOf("Cash flow");
    const across = values.slice(noi, cf).reduce((s, x) => s + x, 0);
    // each column is rounded to whole dollars on its own
    assert.ok(Math.abs(across - values[cf]) <= 2, `${label} year ${cells[0]}: ${across} != ${values[cf]}`);
  }
}

const files = ["examples", "excel/fixtures"].flatMap((dir) =>
  readdirSync(join(root, dir)).filter((f) => f.endsWith(".ore")).sort().map((f) => join(root, dir, f)));
const entries = files.map((path) => ({ label: path, deal: JSON.parse(readFileSync(path, "utf8")) }));

test("viewer annual table adds up to cash flow for every example and fixture", () => {
  for (const { label, deal } of entries) checkRows(label, computeAll(deal).cashFlows.annual);
});

test("viewer annual table adds up to cash flow for a combined portfolio", () => {
  checkRows("portfolio", computePortfolio(entries).cashFlows.annual);
});
