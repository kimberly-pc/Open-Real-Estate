// End-to-end test: start the server over stdio with a real MCP client, list the
// tools, call each one on two examples and check the results against the
// engine goldens. Run: node mcp/test.mjs  (or npm test inside mcp/)
// Needs engine/dist built (npm run build at the repo root).

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadDeal } from "./ore.mjs";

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

await test("path policy: non-.ore files are refused, and path with ore is refused", async () => {
  const a = await call("validate", { path: "package-lock.json" });
  assert.equal(a.isError, true);
  assert.match(a.text, /Only \.ore/);
  const c = await call("validate", { path: "examples/single-tenant-nnn.ore", ore: "{}" });
  assert.equal(c.isError, true);
  assert.match(c.text, /exactly one/);
});

// Path policy against real files in a throwaway folder outside the server's root.
// Everything written there is synthetic.
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "ore-mcp-test-")));
const deal = join(tmp, "deal.ore");
writeFileSync(deal, example("single-tenant-nnn"));

function withRoots(value, fn) {
  const before = process.env.ORE_MCP_ROOTS;
  process.env.ORE_MCP_ROOTS = value;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.ORE_MCP_ROOTS;
    else process.env.ORE_MCP_ROOTS = before;
  }
}

await test("path policy: a file outside the root is refused, whether or not it exists", async () => {
  for (const path of [deal, join(tmp, "missing.ore")]) {
    const r = await call("validate", { path });
    assert.equal(r.isError, true);
    assert.match(r.text, /outside the folders/);
  }
});

await test("path policy: a .ore link to another kind of file is refused without reading it", async () => {
  // Creating a file symlink needs a privilege on Windows, so the link is
  // stood in for by the resolver.
  const target = join(tmp, ".env");
  writeFileSync(target, "API_KEY=synthetic-not-a-secret\n");
  const link = join(tmp, "x.ore");
  const realpath = (p) => (p === link ? target : realpathSync(p));
  withRoots(tmp, () =>
    assert.throws(
      () => loadDeal({ path: link }, { realpath }),
      (e) => /Only \.ore/.test(e.message) && !e.message.includes("synthetic"),
    ),
  );
});

await test("path policy: a network path outside the roots is never touched", async () => {
  // The resolver is a stub for this host, so nothing goes on the network.
  const touched = [];
  const realpath = (p) => {
    if (!p.includes("ore-test.invalid")) return realpathSync(p);
    touched.push(p);
    throw new Error("touched");
  };
  withRoots(tmp, () => assert.throws(() => loadDeal({ path: "//ore-test.invalid/share/x.ore" }, { realpath }), /outside the folders/));
  assert.deepEqual(touched, []);
});

await test("path policy: a drive or filesystem root works as a root", async () => {
  withRoots(parse(tmp).root, () => assert.equal(loadDeal({ path: deal }).name, "deal.ore"));
});

await test("path policy: root letter case does not matter on Windows", async () => {
  if (process.platform !== "win32") return;
  withRoots(tmp.toLowerCase(), () => assert.equal(loadDeal({ path: deal }).name, "deal.ore"));
  withRoots(tmp.toUpperCase(), () => assert.equal(loadDeal({ path: deal }).name, "deal.ore"));
});

await test("path policy: a root that does not exist does not block the others", async () => {
  withRoots([join(tmp, "no-such-folder"), tmp].join(delimiter), () => assert.equal(loadDeal({ path: deal }).name, "deal.ore"));
});

await test("inline objects are held to the same 5 MB cap as strings", async () => {
  assert.throws(() => loadDeal({ ore: { pad: "x".repeat(5 * 1024 * 1024) } }), /over 5 MB/);
});

await test("compare keeps outputs that only one deal has, in both directions", async () => {
  const withDebt = JSON.parse(example("small-multifamily"));
  const noDebt = structuredClone(withDebt);
  delete noDebt.debt;
  const loan = golden("small-multifamily").debt.loanAmount;
  assert.ok(loan > 0, "the example has a loan");
  const fwd = (await call("compare", { oreA: withDebt, oreB: noDebt })).json.outputDeltas;
  const rev = (await call("compare", { oreA: noDebt, oreB: withDebt })).json.outputDeltas;
  const pick = (d) => d.find((x) => x.output === "debt.loanAmount");
  assert.deepEqual(pick(fwd), { output: "debt.loanAmount", a: loan, b: null });
  assert.deepEqual(pick(rev), { output: "debt.loanAmount", a: null, b: loan });
  assert.ok(fwd.some((x) => x.output.startsWith("returns.levered.") && x.a !== null && x.b === null));
  for (const d of [...fwd, ...rev]) assert.ok(d.a !== null || d.b !== null, `empty delta ${d.output}`);
});

await test("cash_flows: a window starts at fromMonth; a window with no months is an error", async () => {
  const path = "examples/single-tenant-nnn.ore";
  const m = (await call("cash_flows", { path, monthly: true, fromMonth: 13 })).json.monthly;
  assert.deepEqual([m.length, m[0]?.month, m.at(-1)?.month], [12, 13, 24]);
  for (const args of [{ fromMonth: 12, toMonth: 3 }, { fromMonth: 1000 }]) {
    const r = await call("cash_flows", { path, monthly: true, ...args });
    assert.equal(r.isError, true, JSON.stringify(args));
    assert.match(r.text, /No months/);
  }
});

await test("explain_field: names every object has are unknown fields, not a crash", async () => {
  for (const path of ["constructor", "property.toString", "__proto__", "valuation.hasOwnProperty"]) {
    const r = await call("explain_field", { path });
    assert.equal(r.isError, false, `${path}: ${r.text}`);
    assert.equal(r.json.found, false, path);
  }
});

rmSync(tmp, { recursive: true, force: true });
await client.close();
console.log(`\n${passed} passed${process.exitCode ? ", with failures" : ""}`);
