// Portfolio container: validation, member checks, and the roll-up contract.
// The container adds membership, allocation and integrity checks; it adds no
// calculation. Rolling it up must give exactly what rolling the member files up
// directly gives.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { computePortfolio, lintPortfolio } from "../engine/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const cli = join(here, "cli.mjs");
const exampleName = "three-property-portfolio.portfolio.ore.json";
const examplePath = join(root, "examples", exampleName);

const run = (args, cwd = root) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

// A scratch directory holding the container and its three member files.
function scratch(mutate) {
  const dir = mkdtempSync(join(tmpdir(), "ore-portfolio-"));
  const container = readJson(examplePath);
  for (const m of container.portfolio.members) cpSync(join(root, "examples", m.path), join(dir, m.path));
  mutate?.(container, dir);
  const path = join(dir, "c.portfolio.ore.json");
  writeFileSync(path, JSON.stringify(container, null, 2));
  return { dir, path, container, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the example container validates and its members are real example files", () => {
  const r = run(["validate", examplePath]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /PASS  three-property-portfolio/);
});

test("container roll-up equals rolling the member files up directly", () => {
  const container = readJson(examplePath);
  const direct = computePortfolio(container.portfolio.members.map((m) => ({
    label: m.id,
    deal: readJson(join(root, "examples", m.path)),
  })));
  const r = run(["portfolio", examplePath, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const viaContainer = JSON.parse(r.stdout).rollup;
  assert.deepEqual(viaContainer, JSON.parse(JSON.stringify(direct)));
  // and the declared allocation is the sum of the member files' own prices
  assert.equal(viaContainer.totals.purchasePrice, container.portfolio.purchasePrice);
});

test("portfolio text summary prints the transaction and roll-up totals", () => {
  const r = run(["portfolio", examplePath]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 properties \(all or nothing\)/);
  assert.match(r.stdout, /Total price\s+\$50,800,000/);
});

test("other verbs refuse a container instead of misreading it", () => {
  for (const verb of ["summarize", "compute"]) {
    const r = run([verb, examplePath]);
    assert.equal(r.status, 2, verb);
    assert.match(r.stderr, /portfolio container/);
  }
  const r = run(["portfolio", join(root, "examples", "single-tenant-nnn.ore")]);
  assert.notEqual(r.status, 0);
});

test("member checks: missing file, edited file, bad allocation", () => {
  const cases = [
    ["portfolio_member_missing", (c, dir) => rmSync(join(dir, c.portfolio.members[1].path))],
    ["portfolio_member_hash_mismatch", (c, dir) => {
      const p = join(dir, c.portfolio.members[0].path);
      writeFileSync(p, readFileSync(p, "utf8").replace(/\n$/, "") + "\n\n");
    }],
    ["portfolio_allocation_member_price", (c) => {
      c.portfolio.members[0].allocatedPurchasePrice += 100000;
      c.portfolio.members[1].allocatedPurchasePrice -= 100000; // sum still matches the total
    }],
  ];
  for (const [code, mutate] of cases) {
    const s = scratch(mutate);
    try {
      const r = run(["validate", s.path]);
      assert.equal(r.status, 1, `${code}\n${r.stdout}${r.stderr}`);
      assert.match(r.stderr, new RegExp(code));
    } finally {
      s.cleanup();
    }
  }
});

test("a member that is itself a container is rejected", () => {
  const s = scratch((c, dir) => {
    cpSync(examplePath, join(dir, "inner.portfolio.ore.json"));
    c.portfolio.sharedDebt.memberIds = ["single-tenant-nnn"];
    c.portfolio.members[2] = { id: "inner", path: "inner.portfolio.ore.json", allocatedPurchasePrice: c.portfolio.members[2].allocatedPurchasePrice };
  });
  try {
    const r = run(["validate", s.path]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /portfolio_member_invalid/);
  } finally {
    s.cleanup();
  }
});

test("container-only rules (lintPortfolio)", () => {
  const base = () => readJson(examplePath);
  const codes = (c) => lintPortfolio(c).map((p) => p.code);
  assert.deepEqual(codes(base()), []);

  let c = base(); c.portfolio.members[1].id = c.portfolio.members[0].id;
  assert.ok(codes(c).includes("portfolio_member_id_duplicate"));

  c = base(); c.portfolio.members[1].path = "./" + c.portfolio.members[0].path;
  assert.ok(codes(c).includes("portfolio_member_path_duplicate"));

  for (const bad of ["../x.ore", "/etc/x.ore", "C:/x.ore", "a\\b.ore", "https://example.com/x.ore", "a/../../x.ore"]) {
    c = base(); c.portfolio.members[0].path = bad;
    assert.ok(codes(c).includes("portfolio_member_path_unsafe"), bad);
  }

  c = base(); delete c.portfolio.members[2].allocatedPurchasePrice;
  assert.ok(codes(c).includes("portfolio_allocation_partial"));

  c = base(); c.portfolio.purchasePrice += 5;
  assert.ok(codes(c).includes("portfolio_allocation_sum"));

  c = base(); delete c.portfolio.purchasePrice;
  assert.deepEqual(lintPortfolio(c).map((p) => [p.code, p.severity]), [["portfolio_allocation_without_price", "warning"]]);

  c = base(); c.portfolio.sharedDebt.memberIds.push("nope");
  assert.ok(codes(c).includes("portfolio_shared_debt_unknown_member"));
});

test("schema: a container needs two members and rejects unknown fields", () => {
  const s = scratch((c) => { c.portfolio.members.length = 1; c.portfolio.bogus = 1; });
  try {
    const r = run(["validate", s.path]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /schema:/);
  } finally {
    s.cleanup();
  }
});

test("standalone validator agrees on the container (and does not open members)", async () => {
  const mod = await import(pathToFileURL(join(here, "ore-validate-standalone.mjs")).href);
  const ok = mod.validate(readJson(examplePath));
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));
  const bad = readJson(examplePath);
  bad.portfolio.purchasePrice += 5;
  const r = mod.validate(bad);
  assert.equal(r.valid, false);
  assert.deepEqual(r.errors.map((p) => p.code), ["portfolio_allocation_sum"]);
});
