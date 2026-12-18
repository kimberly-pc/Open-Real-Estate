// `run-golden.mjs --update` must never re-lock goldens without a stated reason.
// Only the refusal paths run here: they exit before any golden is touched.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("./run-golden.mjs", import.meta.url));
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
