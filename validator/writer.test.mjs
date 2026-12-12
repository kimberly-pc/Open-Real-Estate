import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const examples = fileURLToPath(new URL("../examples/", import.meta.url));

function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), "ore-writer-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  assert.equal(run("init", "d.ore").status, 0);
  const read = () => JSON.parse(readFileSync(join(cwd, "d.ore"), "utf8"));
  return { cwd, run, read };
}

test("ore set: nested path, pointer path, array index, append", (t) => {
  const { run, read } = sandbox(t);
  let r = run("set", "property.name=Test Park", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\/property\/name: "New property" -> "Test Park"/);
  assert.equal(read().property.name, "Test Park");

  r = run("set", "/rentRoll/leases/0/leasedSF=40000", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read().rentRoll.leases[0].leasedSF, 40000);

  r = run("set", "rentRoll.leases[0].baseRent.schedule[0].amount=1.5", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read().rentRoll.leases[0].baseRent.schedule[0].amount, 1.5);

  // append at exactly length, via the - index
  r = run("set", "expenses.items[-]={\"expenseId\":\"E-X\",\"name\":\"Extra\",\"category\":\"other\",\"amount\":0.1,\"amountUnit\":\"per_sf_per_year\",\"recoverable\":false}", "d.ore");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(read().expenses.items.at(-1).expenseId, "E-X");
  // a brand-new optional field is reported as new
  r = run("set", "property.physical.clearHeightFt=32", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\(new\)/);
  assert.equal(read().property.physical.clearHeightFt, 32);
});

test("ore set: type coercion follows JSON, then the schema", (t) => {
  const { run, read } = sandbox(t);
  // number-looking text stays text where the schema wants a string
  assert.equal(run("set", "property.address.postalCode=90210", "d.ore").status, 0);
  assert.equal(read().property.address.postalCode, "90210");
  // numbers stay numbers; true/false/null parse as JSON
  assert.equal(run("set", "valuation.directCap.capRatePercent=6.25", "d.ore").status, 0);
  assert.equal(read().valuation.directCap.capRatePercent, 6.25);
  assert.equal(run("set", "expenses.items[0].recoverable=false", "d.ore").status, 0);
  assert.equal(read().expenses.items[0].recoverable, false);
  // --string forces text; an object value is parsed
  assert.equal(run("set", "property.name=123", "--string", "d.ore").status, 0);
  assert.equal(read().property.name, "123");
  assert.equal(run("set", "provenance.notes=plain words, not JSON", "d.ore").status, 0);
  assert.equal(read().provenance.notes, "plain words, not JSON");
});

test("ore set: invalid paths change nothing", (t) => {
  const { run, read } = sandbox(t);
  const original = JSON.stringify(read());
  for (const bad of [
    "rentRoll.leases[5].leasedSF=1",   // index past the end
    "rentRoll.leases[9]=1",            // index past length
    "nothere.child=1",                 // missing parent
    "property.name.deeper=1",          // through a string
    "rentRoll.leases.first=1",         // non-index on an array
    "property..name=1",                // empty segment
    "noequals",                        // no assignment
    "=5",                              // no path
    "property.__proto__=1",            // prototype key, not a field
    "/property/__proto__/x=1",
  ]) {
    const r = run("set", bad, "d.ore");
    assert.equal(r.status, 2, `${bad}: ${r.stdout}${r.stderr}`);
    assert.equal(JSON.stringify(read()), original, bad);
  }
  assert.equal(run("set", "property.name=x", "missing.ore").status, 2);
});

test("ore set: refuses a result that fails validation unless --force", (t) => {
  const { run, read } = sandbox(t);
  const before = JSON.stringify(read());

  let r = run("set", "property.physical.buildingSF=-5", "d.ore");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refused/);
  assert.equal(JSON.stringify(read()), before);

  r = run("set", "property.propertyType=spaceport", "d.ore");
  assert.equal(r.status, 1);
  assert.equal(JSON.stringify(read()), before);

  r = run("set", "property.propertyType=spaceport", "d.ore", "--force");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /now fails validation/);
  assert.equal(read().property.propertyType, "spaceport");
  assert.equal(run("validate", "d.ore").status, 1);
});

test("ore fmt: canonical order, idempotent, --check", (t) => {
  const { cwd, run, read } = sandbox(t);
  const deal = read();
  // scramble key order and indentation
  const scrambled = { provenance: deal.provenance, valuation: deal.valuation, property: { physical: deal.property.physical, name: deal.property.name, ...deal.property }, formatVersion: deal.formatVersion, $schema: deal.$schema, rentRoll: deal.rentRoll, expenses: deal.expenses, marketAssumptions: deal.marketAssumptions };
  writeFileSync(join(cwd, "d.ore"), JSON.stringify(scrambled));

  let r = run("fmt", "d.ore", "--check");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs formatting/);
  assert.equal(readFileSync(join(cwd, "d.ore"), "utf8"), JSON.stringify(scrambled)); // --check never writes

  r = run("fmt", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  const once = readFileSync(join(cwd, "d.ore"), "utf8");
  assert.deepEqual(Object.keys(JSON.parse(once)).slice(0, 4), ["$schema", "formatVersion", "property", "rentRoll"]);
  assert.deepEqual(Object.keys(JSON.parse(once).property).slice(0, 2), ["name", "propertyType"]);
  assert.match(once, /^\{\n  "\$schema"/);
  assert.ok(once.endsWith("}\n"));
  assert.deepEqual(JSON.parse(once), JSON.parse(JSON.stringify(scrambled))); // same data

  r = run("fmt", "d.ore");
  assert.equal(r.stdout, "");
  assert.equal(readFileSync(join(cwd, "d.ore"), "utf8"), once); // idempotent
  assert.equal(run("fmt", "d.ore", "--check").status, 0);
  assert.equal(run("validate", "d.ore").status, 0);

  writeFileSync(join(cwd, "bad.ore"), "{ nope");
  assert.equal(run("fmt", "bad.ore").status, 2);
  assert.equal(run("fmt").status, 2);
});

test("ore fmt is idempotent on every example and keeps the data", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ore-fmt-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  const names = readdirSync(examples).filter((f) => f.endsWith(".ore"));
  assert.ok(names.length >= 3);
  for (const n of names) {
    copyFileSync(join(examples, n), join(cwd, n));
    assert.equal(run("fmt", n).status, 0, n);
    const once = readFileSync(join(cwd, n), "utf8");
    assert.deepEqual(JSON.parse(once), JSON.parse(readFileSync(join(examples, n), "utf8")), n);
    assert.equal(run("fmt", n, "--check").status, 0, n);
    run("fmt", n);
    assert.equal(readFileSync(join(cwd, n), "utf8"), once, n);
    assert.equal(run("validate", n).status, 0, n);
  }
});

test("the viewer's New deal button uses the shared starter (source check, no DOM)", () => {
  const html = readFileSync(fileURLToPath(new URL("../demo/index.html", import.meta.url)), "utf8");
  assert.match(html, /import \{ createStarterDeal \} from "\.\.\/validator\/starter-deal\.js"/);
  assert.match(html, /data-act="new"/);
  assert.match(html, /act === "new"\) newDeal\(\)/);
  assert.match(html, /serialize\(createStarterDeal\(\)\)/);
});
