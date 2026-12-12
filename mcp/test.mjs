// End-to-end test: start the server over stdio with a real MCP client, list the
// tools, call each one on two examples and check the results against the
// engine goldens. Run: node mcp/test.mjs  (or npm test inside mcp/)
// Needs engine/dist built (npm run build at the repo root).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const golden = (n) => JSON.parse(readFileSync(join(root, "engine", "golden", `${n}.golden.json`), "utf8"));
const example = (n) => readFileSync(join(root, "examples", `${n}.ore`), "utf8");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [join(here, "server.mjs")],
  cwd: root, // the default read root is the server's working directory
  stderr: "pipe",
});
const client = new Client({ name: "ore-mcp-test", version: "0.0.0" });
await client.connect(transport);

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content[0].text;
  return { isError: !!r.isError, text, json: r.isError ? null : JSON.parse(text) };
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (e) {
    console.error(`FAIL  ${name}\n      ${e.message.split("\n").join("\n      ")}`);
    process.exitCode = 1;
  }
}

const DEALS = ["single-tenant-nnn", "small-multifamily"];

await test("lists the six tools with descriptions", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["cash_flows", "compare", "explain_field", "noi_bridge", "run_valuation", "validate"]);
  for (const t of tools) assert.ok(t.description.length > 80, `${t.name} needs a real description`);
});

for (const n of DEALS) {
  const g = golden(n);
  const path = `examples/${n}.ore`;

  await test(`validate ${n} (path)`, async () => {
    const { json } = await call("validate", { path });
    assert.equal(json.valid, true);
    assert.equal(json.schemaErrorCount, 0);
    assert.ok(!json.lint.some((p) => p.severity === "error"));
  });

  await test(`run_valuation ${n} matches golden`, async () => {
    const { json } = await call("run_valuation", { path });
    assert.deepEqual(json.concluded, g.concluded);
    assert.deepEqual(json.directCap, g.directCap);
    assert.deepEqual(json.dcf, g.dcf);
    assert.deepEqual(json.returns, g.returns);
    assert.deepEqual(json.noi, g.noi);
    assert.deepEqual(json.debt, g.debt);
    assert.deepEqual(json.warnings, g.warnings);
    assert.equal(json.sensitivity, undefined, "sensitivity is opt-in");
    const withS = (await call("run_valuation", { path, includeSensitivity: true })).json;
    assert.deepEqual(withS.sensitivity, g.sensitivity);
  });

  await test(`run_valuation ${n} accepts the same deal inline`, async () => {
    const a = (await call("run_valuation", { ore: example(n) })).json;
    assert.deepEqual(a.concluded, g.concluded);
  });

  await test(`cash_flows ${n} annual matches golden; monthly is opt-in and ties out`, async () => {
    const { json } = await call("cash_flows", { path });
    assert.deepEqual(json.annual, g.cashFlows.annual);
    assert.equal(json.monthly, undefined);
    const m = (await call("cash_flows", { path, monthly: true, fromMonth: 1, toMonth: 12 })).json;
    assert.equal(m.monthly.length, 12);
    const y1 = (k) => m.monthly.reduce((s, r) => s + r[k], 0);
    assert.ok(Math.abs(y1("noi") - g.cashFlows.annual[0].noi) <= 12, `monthly NOI ${y1("noi")} vs annual ${g.cashFlows.annual[0].noi}`);
    assert.ok(Math.abs(y1("scheduledBaseRent") - g.cashFlows.annual[0].scheduledBaseRent) <= 12);
  });

  await test(`noi_bridge ${n} year 1 matches golden; year 2 works; year 99 errors`, async () => {
    const { json } = await call("noi_bridge", { path });
    assert.deepEqual(json.bridge, g.noiBridgeYear1);
    const y2 = (await call("noi_bridge", { path, year: 2 })).json;
    assert.deepEqual(y2.bridge, (({ yieldOnCostPercent, marketYieldOnCostPercent, ...r }) => r)(g.cashFlows.annual[1]));
    const bad = await call("noi_bridge", { path, year: 99 });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /No year 99/);
  });
}

await test("compare two different deals: output deltas equal golden differences", async () => {
  const [a, b] = DEALS.map(golden);
  const { json } = await call("compare", { pathA: `examples/${DEALS[0]}.ore`, pathB: `examples/${DEALS[1]}.ore` });
  const d = json.outputDeltas.find((x) => x.output === "concluded.value");
  assert.deepEqual([d.a, d.b, d.change], [a.concluded.value, b.concluded.value, b.concluded.value - a.concluded.value]);
  const irr = json.outputDeltas.find((x) => x.output === "returns.unlevered.irrPercent");
  assert.equal(irr.a, a.returns.unlevered.irrPercent);
  assert.equal(irr.b, b.returns.unlevered.irrPercent);
  assert.ok(json.inputChangeCount > 10);
});

await test("compare a deal with an edited copy: one input change, DCF value falls", async () => {
  const base = JSON.parse(example("single-tenant-nnn"));
  const edited = structuredClone(base);
  edited.valuation.dcf.discountRatePercent += 1;
  const { json } = await call("compare", { oreA: base, oreB: edited });
  assert.equal(json.inputChangeCount, 1);
  assert.equal(json.inputChanges[0].path, "valuation.dcf.discountRatePercent");
  const dcf = json.outputDeltas.find((x) => x.output === "dcf.indicatedValue");
  assert.ok(dcf.change < 0, "a higher discount rate must lower the DCF value");
  assert.equal(dcf.a, golden("single-tenant-nnn").dcf.indicatedValue);
});

await test("validate reports a broken inline file with rule ids and paths", async () => {
  const broken = JSON.parse(example("small-multifamily"));
  delete broken.rentRoll.asOfDate;
  broken.rentRoll.leases[0].leasedSF = "lots";
  const { json } = await call("validate", { ore: broken });
  assert.equal(json.valid, false);
  assert.ok(json.schemaErrorCount > 0);
  assert.ok(json.schemaErrors.every((e) => e.path && e.message));
  assert.ok(json.lint.some((p) => p.severity === "error" && p.code && p.path));
});

await test("validate reports non-JSON text; the engine tools refuse an invalid file", async () => {
  const bad = await call("validate", { ore: "{ not json," });
  assert.equal(bad.json.valid, false);
  assert.match(bad.json.parseError, /Not valid JSON/);
  const r = await call("run_valuation", { ore: { formatVersion: "0.1.0" } });
  assert.equal(r.isError, true);
  assert.match(r.text, /fails validation/);
});

await test("explain_field: nested field, array item field, pointer, unknown path", async () => {
  const dr = (await call("explain_field", { path: "valuation.dcf.discountRatePercent" })).json;
  assert.equal(dr.found, true);
  assert.ok(dr.description.length > 20, "has a definition");
  const lease = (await call("explain_field", { path: "rentRoll.leases[0].leasedSF" })).json;
  assert.equal(lease.found, true);
  const ptr = (await call("explain_field", { path: "/property/physical/buildingSF" })).json;
  assert.equal(ptr.found, true);
  const top = (await call("explain_field", { path: "" })).json;
  assert.ok(top.children.includes("rentRoll") && top.children.includes("valuation"));
  const nope = (await call("explain_field", { path: "rentRoll.leases.nonsense" })).json;
  assert.equal(nope.found, false);
  assert.ok(nope.validNext.includes("leaseId"));
});

await test("path policy: files outside the root and non-.ore files are refused", async () => {
  const a = await call("validate", { path: "package-lock.json" });
  assert.equal(a.isError, true);
  assert.match(a.text, /Only \.ore/);
  const b = await call("validate", { path: join(root, "..", "..", "..", "..", "anything.ore") });
  assert.equal(b.isError, true);
  const c = await call("validate", { path: "examples/single-tenant-nnn.ore", ore: "{}" });
  assert.equal(c.isError, true);
  assert.match(c.text, /exactly one/);
});

await client.close();
console.log(`\n${passed} passed${process.exitCode ? ", with failures" : ""}`);
