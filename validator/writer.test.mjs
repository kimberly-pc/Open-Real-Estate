import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, linkSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// A starter deal with `extra` spliced into the source text as further top-level members.
function withMembers(cwd, extra) {
  const path = join(cwd, "d.ore");
  const text = readFileSync(path, "utf8").replace(/\n\}\n$/, `,\n  ${extra}\n}\n`);
  writeFileSync(path, text);
  return text;
}
const bytes = (cwd) => readFileSync(join(cwd, "d.ore"));
const writes = [["fmt", "d.ore"], ["set", "property.name=Z", "d.ore"], ["set", "property.name=Z", "d.ore", "--force"]];

test("ore fmt and set keep a __proto__ key found in the file", (t) => {
  for (const args of writes) {
    const { cwd, run } = sandbox(t);
    withMembers(cwd, '"x-a": {"__proto__": {"v": 1}, "w": 2}');
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(bytes(cwd).toString(), /"__proto__": \{\s*"v": 1/);
  }
});

test("ore fmt and set refuse a file they cannot rewrite without loss", (t) => {
  const { cwd, run } = sandbox(t);
  const starter = bytes(cwd);
  for (const [extra, message] of [
    ['"x-id": 12345678901234567890', /number 12345678901234567890 at \/x-id \(line \d+\) would be rewritten/],
    ['"x-big": 1e400', /would be rewritten as null/],
    ['"x-p": [1, 0.1000000000000000000001]', /at \/x-p\/1 /],
    ['"x-z": -0', /number -0 /],
    ['"x-d": {"k": 1, "k": 2}', /duplicate key "k" at \/x-d\/k/],
    ['"x-e": [{"k": 1, "\\u006b": 2}]', /duplicate key .* at \/x-e\/0\/k/],
  ]) {
    writeFileSync(join(cwd, "d.ore"), starter);
    withMembers(cwd, extra);
    const before = bytes(cwd);
    for (const args of [...writes, ["fmt", "d.ore", "--check"]]) {
      const r = run(...args);
      assert.equal(r.status, 2, `${extra} ${args}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, message);
      assert.deepEqual(bytes(cwd), before, extra);
    }
  }
});

test("ore fmt keeps every value when only the spelling of a number or string changes", (t) => {
  const { cwd, run, read } = sandbox(t);
  withMembers(cwd, '"x-n": [1.50, 1E2, 0.0, 1e21, 100.00e-2], "x-s": "1e400 \\"k\\": {[,", "x-t": {"k": {"k": 1}}, "x-u": [{"k": 1}, {"k": 2}]');
  const before = read();
  const r = run("fmt", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(read(), before);
});

test("ore set refuses a value it cannot store as typed", (t) => {
  const { cwd, run, read } = sandbox(t);
  const before = bytes(cwd);
  for (const assignment of [
    "property.physical.buildingSF=9007199254740993",
    "x-id=12345678901234567890",
    "x-a=1e400",
    'x-a={"k":1,"k":2}',
  ]) {
    const r = run("set", assignment, "d.ore");
    assert.equal(r.status, 2, `${assignment}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /--string/);
    assert.deepEqual(bytes(cwd), before, assignment);
  }
  assert.equal(run("set", "x-id=12345678901234567890", "--string", "d.ore").status, 0);
  assert.equal(read()["x-id"], "12345678901234567890");
  // where the schema says string, long digit text is stored untouched
  assert.equal(run("set", "property.name=12345678901234567890", "d.ore").status, 0);
  assert.equal(read().property.name, "12345678901234567890");
});

test("ore fmt and set refuse bytes that are not UTF-8, and a byte order mark", (t) => {
  const { cwd, run } = sandbox(t);
  const text = bytes(cwd).toString().replace("New property", "Caf\u00e9");
  for (const [content, message] of [
    [Buffer.from(text, "latin1"), /not UTF-8/],
    [Buffer.from("\uFEFF" + text, "utf8"), /byte order mark/],
  ]) {
    writeFileSync(join(cwd, "d.ore"), content);
    for (const args of writes) {
      const r = run(...args);
      assert.equal(r.status, 2, `${args}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, message);
      assert.deepEqual(bytes(cwd), content);
    }
  }
});

test("ore fmt and set reject unknown flags and write nothing", (t) => {
  const { cwd, run } = sandbox(t);
  writeFileSync(join(cwd, "d.ore"), JSON.stringify(JSON.parse(bytes(cwd)))); // needs formatting
  const before = bytes(cwd);
  for (const args of [
    ["fmt", "d.ore", "--dry-run"],
    ["fmt", "d.ore", "--check=true"],
    ["fmt", "d.ore", "--chek"],
    ["fmt", "d.ore", "-c"],
    ["fmt", "d.ore", "-v"],
    ["set", "property.name=Z", "d.ore", "--dry-run"],
    ["set", "property.name=Z", "d.ore", "-v"],
    ["set", "property.name=Z", "d.ore", "-o", "other.ore"],
  ]) {
    const r = run(...args);
    assert.equal(r.status, 2, `${args}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /Unknown flag/);
    assert.deepEqual(bytes(cwd), before, args.join(" "));
  }
  assert.equal(run("fmt", "--help").status, 0);
});

test("ore fmt and set refuse when npm has swallowed their flag", (t) => {
  const { cwd } = sandbox(t);
  writeFileSync(join(cwd, "d.ore"), JSON.stringify(JSON.parse(bytes(cwd))));
  const before = bytes(cwd);
  for (const [variable, args] of [["npm_config_check", ["fmt", "d.ore"]], ["npm_config_string", ["set", "x-a=1", "d.ore"]]]) {
    const env = { ...process.env, npm_lifecycle_event: "cli", [variable]: "true" };
    const r = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /npm run cli --/);
    assert.deepEqual(bytes(cwd), before);
  }
});

test("ore fmt and set keep CRLF line endings, and --check accepts them", (t) => {
  const { cwd, run } = sandbox(t);
  const crlf = bytes(cwd).toString().replaceAll("\n", "\r\n");
  writeFileSync(join(cwd, "d.ore"), crlf);
  let r = run("fmt", "d.ore", "--check");
  assert.equal(r.status, 0, r.stderr);
  r = run("set", "property.name=Z", "d.ore");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(bytes(cwd).toString(), crlf.replace("New property", "Z"));
});

test("ore fmt and set replace the file by rename, never truncate it in place", (t) => {
  for (const args of writes.slice(0, 2)) {
    const { cwd, run } = sandbox(t);
    writeFileSync(join(cwd, "d.ore"), JSON.stringify(JSON.parse(bytes(cwd))));
    const before = bytes(cwd);
    linkSync(join(cwd, "d.ore"), join(cwd, "alias")); // shares the inode: an in-place write would show here
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.notDeepEqual(bytes(cwd), before);
    assert.deepEqual(readFileSync(join(cwd, "alias")), before);
    assert.deepEqual(readdirSync(cwd).sort(), ["alias", "d.ore"]);
  }
});

test("ore fmt and set exit 2 on a read-only file", { skip: process.getuid?.() === 0 }, (t) => {
  const { cwd, run } = sandbox(t);
  writeFileSync(join(cwd, "d.ore"), JSON.stringify(JSON.parse(bytes(cwd))));
  const before = bytes(cwd);
  chmodSync(join(cwd, "d.ore"), 0o444);
  t.after(() => { try { chmodSync(join(cwd, "d.ore"), 0o644); } catch { /* already removed */ } });
  for (const args of writes) {
    const r = run(...args);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /^error: Could not write/);
    assert.deepEqual(bytes(cwd), before);
    assert.deepEqual(readdirSync(cwd), ["d.ore"]);
  }
  chmodSync(join(cwd, "d.ore"), 0o644);
});

test("ore fmt writes nothing when a later file is bad", (t) => {
  const { cwd, run } = sandbox(t);
  writeFileSync(join(cwd, "d.ore"), JSON.stringify(JSON.parse(bytes(cwd))));
  writeFileSync(join(cwd, "bad.ore"), "{ nope");
  const before = bytes(cwd);
  assert.equal(run("fmt", "d.ore", "bad.ore").status, 2);
  assert.deepEqual(bytes(cwd), before);
});

test("ore set says when the file was already failing validation", (t) => {
  const { cwd, run } = sandbox(t);
  assert.equal(run("set", "property.physical.buildingSF=-1", "d.ore", "--force").status, 0);
  assert.equal(run("set", "property.propertyType=spaceport", "d.ore", "--force").status, 0);
  const before = bytes(cwd);
  const r = run("set", "property.physical.buildingSF=1000", "d.ore");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /already failed validation and would still fail/);
  assert.deepEqual(bytes(cwd), before);
});

test("ore set refuses a path that Git Bash rewrote into a file system path", (t) => {
  const { cwd, run } = sandbox(t);
  const before = bytes(cwd);
  const r = run("set", "C:/Program Files/Git/property/name=Test", "d.ore", "--force");
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /MSYS_NO_PATHCONV/);
  assert.deepEqual(bytes(cwd), before);
});

test("ore set treats prototype names as ordinary new keys", (t) => {
  const { run } = sandbox(t);
  for (const path of ["toString", "property.constructor"]) {
    const r = run("set", `${path}=1`, "d.ore", "--force");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /: \(unset\) -> .* \(new\)/);
  }
  assert.equal(run("set", "constructor.name=1", "d.ore").status, 2);
});

test("ore set: text fields inside arrays keep number-looking text", (t) => {
  const { run, read } = sandbox(t);
  for (const [path, get] of [
    ["rentRoll.leases[0].suite", (d) => d.rentRoll.leases[0].suite],
    ["rentRoll.leases[0].leaseId", (d) => d.rentRoll.leases[0].leaseId],
    ["/expenses/items/0/name", (d) => d.expenses.items[0].name],
  ]) {
    const r = run("set", `${path}=1001`, "d.ore");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(get(read()), "1001");
  }
});

test("ore fmt: a read-only file leaves the others untouched", (t) => {
  const { cwd, run } = sandbox(t);
  const messy = JSON.stringify(JSON.parse(readFileSync(join(cwd, "d.ore"), "utf8")));
  writeFileSync(join(cwd, "a.ore"), messy);
  writeFileSync(join(cwd, "b.ore"), messy);
  chmodSync(join(cwd, "b.ore"), 0o444);
  const r = run("fmt", "a.ore", "b.ore");
  chmodSync(join(cwd, "b.ore"), 0o644); // before the sandbox is removed
  assert.equal(r.status, 2, r.stdout);
  assert.equal(readFileSync(join(cwd, "a.ore"), "utf8"), messy);
});
