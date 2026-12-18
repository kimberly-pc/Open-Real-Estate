// `run-golden.mjs --update` must never re-lock goldens without a stated reason.
// Only the refusal paths run here: they exit before any golden is touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("./run-golden.mjs", import.meta.url));
const here = dirname(runner);
const run = (...args) => spawnSync(process.execPath, [runner, ...args], { encoding: "utf8" });

for (const args of [
  ["--update"],
  ["--update", "--reason"],
  ["--update", "--reason", ""],
  ["--update", "--reason", "   "],
  ["--reason", "--update"],
]) {
  test(`refuses to re-lock without a reason: ${JSON.stringify(args)}`, () => {
    const r = run(...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--reason/);
    assert.doesNotMatch(r.stdout, /WROTE/);
  });
}

test("a plain check run needs no reason", () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /WROTE/);
});

// A throwaway tree shaped like the repo (engine/golden, engine/dist, examples) with a
// stub engine, so the pre-write check and MISSING hint run without touching real goldens.
function fakeTree(t, { goldens, badExample = true, badPortfolio = false, portfolioGolden = true }) {
  const dir = mkdtempSync(join(tmpdir(), "ore-golden-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const g = join(dir, "engine", "golden");
  mkdirSync(g, { recursive: true });
  mkdirSync(join(dir, "engine", "dist"));
  mkdirSync(join(dir, "examples"));
  for (const f of ["run-golden.mjs", "extensions.mjs"]) copyFileSync(join(here, f), join(g, f));
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(dir, "engine", "dist", "index.js"),
    "export const computeAll = (d) => ({ v: d.bad ? NaN : 1 });\nexport const computePortfolio = (es) => ({ ok: es.some((e) => e.deal.badPortfolio) ? NaN : 1 });\n",
  );
  writeFileSync(join(dir, "examples", "a.ore"), "{}");
  if (badExample) writeFileSync(join(dir, "examples", "b.ore"), '{"bad":true}');
  if (badPortfolio) writeFileSync(join(dir, "examples", "c.ore"), '{"badPortfolio":true}');
  if (goldens) {
    writeFileSync(join(g, "a.golden.json"), '{"v":1}\n');
    if (portfolioGolden) writeFileSync(join(g, "portfolio.golden.json"), '{"ok":1}\n');
  }
  return { g, script: join(g, "run-golden.mjs") };
}

test("--update with a non-finite output anywhere writes nothing at all", (t) => {
  const { g, script } = fakeTree(t, { goldens: true });
  const before = readFileSync(join(g, "a.golden.json"), "utf8");
  const r = spawnSync(process.execPath, [script, "--update", "--reason", "test"], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Refusing to re-lock/);
  assert.doesNotMatch(r.stdout, /WROTE/);
  assert.equal(readFileSync(join(g, "a.golden.json"), "utf8"), before);
  assert.equal(existsSync(join(g, "b.golden.json")), false);
});

test("a MISSING golden hint tells the reader to pass --reason", (t) => {
  const { script } = fakeTree(t, { goldens: false });
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.match(r.stderr, /MISSING golden for a\.ore.*--update --reason/);
});

test("a MISSING portfolio golden hint runs without error and mentions --reason", (t) => {
  const { script } = fakeTree(t, { goldens: true, badExample: false, portfolioGolden: false });
  const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.doesNotMatch(r.stderr, /ReferenceError|SyntaxError/);
  assert.match(r.stderr, /MISSING portfolio golden.*--reason/);
});

test("--update with only the portfolio output non-finite writes nothing", (t) => {
  const { g, script } = fakeTree(t, { goldens: true, badExample: false, badPortfolio: true });
  const before = readFileSync(join(g, "a.golden.json"), "utf8");
  const r = spawnSync(process.execPath, [script, "--update", "--reason", "test"], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /portfolio:/);
  assert.doesNotMatch(r.stdout, /WROTE/);
  assert.equal(readFileSync(join(g, "a.golden.json"), "utf8"), before);
  assert.equal(readFileSync(join(g, "portfolio.golden.json"), "utf8"), '{"ok":1}\n');
});
