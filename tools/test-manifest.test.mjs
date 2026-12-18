import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readSuites } from "./run-tests.mjs";

// The suites `npm test` ran on main when the list file was introduced, in order.
// Later suites may be added around them; none may be dropped or reordered.
const MAIN_SUITES = [
  "npm run build",
  "npm run validate",
  "npm run golden",
  "npm run golden:fee-basis",
  "npm run lint:fixtures",
  "node --test validator/init.test.mjs",
  "node --test engine/golden/debt.test.mjs",
  "npm run test:standalone",
];

test("the suite list still contains every suite main runs, in order", () => {
  const suites = readSuites();
  let from = 0;
  for (const want of MAIN_SUITES) {
    const at = suites.indexOf(want, from);
    assert.notEqual(at, -1, `missing or out of order in tools/test-suites.txt: ${want}`);
    from = at + 1;
  }
});

test("the list has no duplicate commands", () => {
  const suites = readSuites();
  assert.equal(new Set(suites).size, suites.length);
});

test("npm test is one call to the runner and the list file merges as a union", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.scripts.test, "node tools/run-tests.mjs");
  const attrs = readFileSync(new URL("../.gitattributes", import.meta.url), "utf8");
  assert.match(attrs, /^tools\/test-suites\.txt\s+merge=union\s*$/m);
});

test("the runner runs commands in order and stops at the first failure with its exit code", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ore-runner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = join(dir, "list.txt");
  writeFileSync(list, [
    "# comment",
    "",
    'node -e "console.log(\'RAN-FIRST\')"',
    'node -e "process.exit(3)"',
    'node -e "console.log(\'RAN-THIRD\')"',
  ].join("\n"));
  const runner = fileURLToPath(new URL("./run-tests.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [runner, "--file", list], { encoding: "utf8" });
  assert.equal(r.status, 3);
  assert.match(r.stdout, /RAN-FIRST/);
  assert.doesNotMatch(r.stdout, /RAN-THIRD/);
  assert.match(r.stderr, /FAILED/);
});

test("the runner exits 2 on a missing --file value and on a list with no commands", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ore-runner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const runner = fileURLToPath(new URL("./run-tests.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [runner, ...args], { encoding: "utf8" });
  assert.equal(run("--file").status, 2);
  const empty = join(dir, "empty.txt");
  writeFileSync(empty, "# only a comment\n\n");
  const r = run("--file", empty);
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stdout, /passed/);
});

test("the runner exits 2 when the --file list does not exist", () => {
  const runner = fileURLToPath(new URL("./run-tests.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [runner, "--file", join(tmpdir(), "ore-no-such-list.txt")], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot read the list file/);
  assert.doesNotMatch(r.stderr, /ENOENT[\s\S]*at /);
});

test("every `node --test <path>` entry names one existing file, with no glob characters", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  for (const cmd of readSuites().filter((c) => c.startsWith("node --test "))) {
    const path = cmd.slice("node --test ".length).trim();
    assert.doesNotMatch(path, /[*?[\]{}\s]/, `glob or extra args in: ${cmd}`);
    assert.ok(existsSync(join(root, path)) && statSync(join(root, path)).isFile(), `not an existing file (a directory does not count) for: ${cmd}`);
  }
});

// A test file may be left out of the list only with a reason written here.
const UNLISTED_TESTS = {
  // "path/to/file.test.mjs": "why it is not part of npm test",
};

test("every *.test.mjs in the repo is in the suite list or the allow-list with a reason", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const found = [];
  // Convention: only files named *.test.mjs count, and dot directories are skipped.
  const walk = (dir) => {
    for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git" || e.name.startsWith(".")) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith(".test.mjs")) found.push(rel);
    }
  };
  walk("");
  assert.ok(found.length >= 4, "the walk found no tests; the check itself is broken");
  const norm = (p) => p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  const listed = new Set(readSuites().filter((c) => c.startsWith("node --test ")).map((c) => norm(c.slice(12))));
  for (const f of found) {
    if (listed.has(f)) continue;
    assert.ok(UNLISTED_TESTS[f], `${f} is not in tools/test-suites.txt; add a line there or list it in UNLISTED_TESTS with a reason`);
  }
  for (const [f, why] of Object.entries(UNLISTED_TESTS)) {
    assert.ok(why && existsSync(join(root, f)), `stale or reasonless allow-list entry: ${f}`);
  }
});
