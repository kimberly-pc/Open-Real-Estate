// The viewer's edit operations on leases that list premises. The page is one
// inline module, so runOp is lifted out of it and run against stubs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const page = readFileSync(new URL("../demo/index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = /\nfunction runOp\([\s\S]*?\n}\n/.exec(page)[0];

function run(op, args, deal, promptAnswer) {
  const commit = (entry, mutate) => { mutate(entry.deal); return true; };
  const runOp = new Function("commit", "confirm", "prompt", "flash", "render", `${source}; return runOp;`)(
    commit, () => true, () => promptAnswer, () => {}, () => {},
  );
  runOp({ deal, open: new Set() }, op, args);
  return deal;
}

const campus = () => JSON.parse(readFileSync(new URL("../examples/hierarchy/multi-building-campus.ore", import.meta.url), "utf8"));

test("marking a multi-premises lease vacant lists each space with its area", () => {
  const deal = campus();
  const i = deal.rentRoll.leases.findIndex((l) => l.leaseId === "L-003");
  const before = deal.rentRoll.vacantSuites?.length ?? 0;
  run("vacateLease", { i }, deal);
  assert.deepEqual(deal.rentRoll.vacantSuites.slice(before), [
    { buildingId: "BLDG-B", suite: "220", sf: 8000, spaceType: "flex" },
    { buildingId: "BLDG-C", suite: "300", sf: 30000, spaceType: "distribution" },
  ]);
});

test("marking a single-suite lease vacant keeps its building", () => {
  const deal = campus();
  const before = deal.rentRoll.vacantSuites?.length ?? 0;
  run("vacateLease", { i: 0 }, deal);
  assert.deepEqual(deal.rentRoll.vacantSuites[before], { buildingId: "BLDG-A", suite: "100", sf: 80000, spaceType: "distribution" });
});

const premisesTypes = (deal) => deal.rentRoll.leases.flatMap((l) => (l.premises ?? []).map((p) => p.spaceType));

test("renaming a leasing profile repoints premises", () => {
  const deal = run("renameProfile", { k: "flex" }, campus(), "flex_office");
  assert.ok(premisesTypes(deal).includes("flex_office"));
  assert.ok(!premisesTypes(deal).includes("flex"));
});

test("removing a leasing profile clears it from premises", () => {
  const deal = run("rmProfile", { k: "flex" }, campus());
  assert.ok(!premisesTypes(deal).includes("flex"));
});
