import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createStarterDeal } from "./starter-deal.js";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));

test("ore init creates a valid, computable deal and protects the output path", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ore-init-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  const name = "starter deal.ore";
  const path = join(cwd, name);

  const created = run("init", name);
  assert.equal(created.status, 0, created.stderr);
  const original = readFileSync(path, "utf8");
  assert.match(JSON.parse(original).provenance.notes, /placeholder/i);

  const validated = run("validate", name);
  assert.equal(validated.status, 0, validated.stderr);
  const computed = run("compute", name);
  assert.equal(computed.status, 0, computed.stderr);
  assert.ok(Number.isFinite(JSON.parse(computed.stdout).noi.year1NOI));

  const repeated = run("init", name);
  assert.equal(repeated.status, 2);
  assert.match(repeated.stderr, /already exists/i);
  assert.equal(readFileSync(path, "utf8"), original);

  const alternate = run("init", "starter.ore.json");
  assert.equal(alternate.status, 0, alternate.stderr);

  for (const args of [[], ["starter.json"], ["--force", name], [name, "another.ore"]]) {
    assert.equal(run("init", ...args).status, 2);
  }
});

// The CLI stamps the real clock, so the dates in a starter deal are pinned here by
// injecting `now` into createStarterDeal and running the same CLI over the result.
test("a starter deal built at a fixed instant has fixed dates and still validates and computes", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "ore-init-pinned-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const cases = [
    // [now, first of month, lease expiration]. Expiration is Date.UTC(year + 5, month, 0):
    // the last day of the month BEFORE the same month five years on.
    ["2026-01-31T23:59:59.000Z", "2026-01-01", "2030-12-31"],
    ["2026-12-17T12:00:00.000Z", "2026-12-01", "2031-11-30"],
    ["2027-03-01T00:00:00.000Z", "2027-03-01", "2032-02-29"],
  ];
  for (const [now, first, expiration] of cases) {
    const deal = createStarterDeal(new Date(now));
    const lease = deal.rentRoll.leases[0];
    assert.equal(deal.rentRoll.asOfDate, first, now);
    assert.equal(lease.commencementDate, first, now);
    assert.equal(lease.baseRent.schedule[0].startDate, first, now);
    assert.equal(lease.expirationDate, expiration, now);

    const file = join(cwd, `pinned-${first}.ore`);
    writeFileSync(file, JSON.stringify(deal, null, 2) + "\n");
    const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
    assert.equal(run("validate", file).status, 0, now);
    const computed = run("compute", file);
    assert.equal(computed.status, 0, computed.stderr);
    assert.ok(Number.isFinite(JSON.parse(computed.stdout).noi.year1NOI), now);
  }
});
