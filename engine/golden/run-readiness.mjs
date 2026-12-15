#!/usr/bin/env node
// Evidence and readiness conformance. All data here is synthetic.
//   node engine/golden/run-readiness.mjs

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computeAll, computeAvailable, usesEvidence, computePortfolio, assessReadiness, exportBlockers, lint, IncompleteInputError } from "../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const load = (...p) => JSON.parse(readFileSync(join(root, ...p), "utf8"));

const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const f of readdirSync(join(root, "spec", "schema")).filter((f) => f.endsWith(".schema.json"))) {
  ajv.addSchema(load("spec", "schema", f));
}
const schema = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");
const errors = (d) => lint(d).filter((p) => p.severity === "error").map((p) => p.code);

const observed = () => load("engine", "golden", "evidence", "observations-only.ore");
const plain = () => load("examples", "single-tenant-nnn.ore"); // has valuation and debt

/** The example restated as a scenario whose one unit was never established. */
function scenario({ assume = true, mode = "scenario" } = {}) {
  const d = plain();
  d.formatVersion = "0.1.1";
  d.dataMode = mode;
  d.rentRoll.leases[0].suite = "A";
  d.rentRoll.unitObservations = [{ observationId: "o1", unitId: "A", observedOn: d.rentRoll.asOfDate, physicalStatus: "unknown" }];
  d.evidence = { sources: [], assertions: assume ? [{ assertionId: "a1", path: "/rentRoll/leases/0", state: "assumed" }] : [] };
  return d;
}
const doubt = (d, path) => {
  d.evidence.assertions.push({ assertionId: `doubt:${path}`, path, state: "contradicted", value: null });
  return d;
};

const tests = {
  "observation file is valid and is never calculated"() {
    const d = observed();
    assert.ok(schema(d), JSON.stringify(schema.errors));
    assert.deepEqual(errors(d), []);
    assert.throws(() => computeAll(d), IncompleteInputError);
    const a = computeAvailable(d);
    assert.equal(a.results, null);
    assert.equal(a.unitObservations[0].statedRentMonthly, null);
    for (const o of Object.values(a.readiness.outputs)) assert.equal(o.ready, false);
    assert.deepEqual(a.readiness.physicalObservations, { asOfDate: "2025-01-15", occupied: 0, vacant: 2, unknown: 2, observed: 4, completeInventory: true });
    assert.ok(exportBlockers(d).length > 0);
  },
  "observation file cannot carry calculation inputs"() {
    for (const [key, value] of [["leases", []], ["vacantSuites", []]]) {
      const d = observed();
      d.rentRoll[key] = value;
      assert.equal(schema(d), false);
      assert.ok(errors(d).includes("observation_calculation_input"));
    }
  },
  "relaxed requirements apply to observation files only"() {
    for (const strip of [(d) => delete d.property.address, (d) => delete d.property.physical, (d) => delete d.property.physical.buildingSF, (d) => delete d.rentRoll.leases]) {
      const d = plain();
      strip(d);
      assert.equal(schema(d), false);
    }
  },
  "files without evidence fields are untouched"() {
    const d = plain();
    assert.equal("readiness" in computeAll(d), false);
    assert.deepEqual(exportBlockers(d), []);
    delete d.expenses;
    assert.ok(computeAll(d).noi);
    assert.ok(lint(d).some((p) => p.code === "expenses_missing" && p.severity === "warning"));
  },
  "evidence file without expenses has no NOI"() {
    const d = scenario();
    delete d.expenses;
    delete d.valuation;
    delete d.debt;
    assert.throws(() => computeAll(d), /operating-expense/);
  },
  "unknown unit needs an explicit assumption in scenario mode"() {
    assert.throws(() => computeAll(scenario({ assume: false })), /requires an explicit assumed/);
    assert.throws(() => computeAll(scenario({ mode: "underwriting" })), /requires an explicit assumed/);
    const d = scenario();
    assert.ok(schema(d), JSON.stringify(schema.errors));
    const { readiness, ...out } = computeAll(d);
    assert.deepEqual(out, computeAll(plain()), "evidence must not change the arithmetic");
    assert.equal(readiness.mode, "scenario");
    assert.equal(readiness.approval, "not_assessed");
    assert.equal(readiness.outputs.physicalOccupancy.ready, false);
  },
  "a later observation supersedes an unknown one"() {
    const d = scenario({ assume: false, mode: "underwriting" });
    d.rentRoll.unitObservations.push({ observationId: "o2", unitId: "A", observedOn: "2030-01-01", physicalStatus: "occupied" });
    assert.equal(assessReadiness(d).outputs.rentSchedule.ready, true);
  },
  "contradicted valuation input keeps NOI and withholds value"() {
    const out = computeAll(doubt(scenario(), "/valuation/dcf/discountRatePercent"));
    assert.ok(out.noi.year1NOI);
    assert.deepEqual([out.directCap, out.dcf, out.sensitivity, out.concluded.value, out.returns.unlevered], [null, null, null, null, null]);
  },
  "contradicted loan input keeps unlevered returns only"() {
    const d = doubt(scenario(), "/debt");
    const out = computeAll(d);
    assert.equal(out.debt, null);
    assert.equal(out.returns.levered, null);
    assert.ok(out.returns.unlevered);
    assert.ok(exportBlockers(d).length > 0);
  },
  "portfolio returns exclude a deal that is not ready for them"() {
    const p = computePortfolio([{ label: "ok", deal: plain() }, { label: "doubt", deal: doubt(scenario(), "/valuation") }]);
    assert.deepEqual(p.returns.includedDeals, ["ok"]);
    assert.deepEqual(p.returns.excludedDeals, ["doubt"]);
  },
  "observed-vacant unit modeled as a paying lease warns and does not block"() {
    const code = "observed_vacant_modeled_leased";
    const build = (mutate = () => {}) => {
      const d = scenario();
      d.rentRoll.unitObservations[0].physicalStatus = "vacant";
      mutate(d, d.rentRoll.unitObservations[0], d.rentRoll.leases[0]);
      return d;
    };
    const found = (d) => lint(d).filter((p) => p.code === code);
    const d = build();
    assert.deepEqual(found(d).map((p) => [p.severity, p.path]), [["warning", "/rentRoll/unitObservations/0/physicalStatus"]]);
    assert.equal(assessReadiness(d).outputs.noi.ready, true);
    const quiet = {
      occupied: (_, u) => (u.physicalStatus = "occupied"),
      "lease not yet started": (_, u, l) => (u.observedOn = "2000-01-01"),
      "lease already ended": (_, u) => (u.observedOn = "2099-01-01"),
      "no rent": (_, u, l) => l.baseRent.schedule.forEach((s) => (s.amount = 0)),
      "later observation occupied": (d, u) => d.rentRoll.unitObservations.push({ ...u, observationId: "later", observedOn: "2099-01-01", physicalStatus: "occupied" }),
    };
    for (const [name, mutate] of Object.entries(quiet)) assert.deepEqual(found(build(mutate)), [], name);
  },
  "observed-occupied unit modeled as a vacant suite warns and does not block"() {
    const code = "observed_occupied_modeled_vacant";
    const build = (mutate = () => {}) => {
      const d = scenario();
      const [lease] = d.rentRoll.leases.splice(0, 1);
      d.rentRoll.vacantSuites = [{ suite: lease.suite, sf: lease.leasedSF }];
      d.evidence.assertions = [];
      const u = d.rentRoll.unitObservations[0];
      u.physicalStatus = "occupied";
      mutate(d, u, lease);
      return d;
    };
    const found = (d) => lint(d).filter((p) => p.code === code);
    const d = build();
    assert.deepEqual(found(d).map((p) => [p.severity, p.path]), [["warning", "/rentRoll/unitObservations/0/physicalStatus"]]);
    assert.equal(assessReadiness(d).outputs.noi.ready, true);
    const quiet = {
      vacant: (_, u) => (u.physicalStatus = "vacant"),
      "seen before the roll date": (_, u) => (u.observedOn = "2000-01-01"),
      "also carried as a lease in term": (d, _, l) => d.rentRoll.leases.push(l),
      "later observation vacant": (d, u) => d.rentRoll.unitObservations.push({ ...u, observationId: "later", observedOn: "2099-01-01", physicalStatus: "vacant" }),
    };
    for (const [name, mutate] of Object.entries(quiet)) assert.deepEqual(found(build(mutate)), [], name);
  },
  "observed-vacant unit on a lease row the engine does not pay is not a conflict"() {
    const found = (d) => lint(d).filter((p) => p.code === "observed_vacant_modeled_leased");
    const build = (status) => {
      const d = scenario();
      d.rentRoll.unitObservations[0].physicalStatus = "vacant";
      if (status) d.rentRoll.leases[0].status = status;
      return d;
    };
    assert.equal(found(build()).length, 1, "a paying lease still warns");
    assert.equal(found(build("occupied")).length, 1, "status occupied pays rent and warns");
    // The engine ignores the rent on these rows, so the model already agrees with the observation.
    for (const status of ["vacant", "manager", "employee", "model", "down", "non_revenue"]) {
      assert.deepEqual(found(build(status)), [], status);
    }
  },
  "observed-occupied unit modeled as vacant follows the row status"() {
    const found = (d) => lint(d).filter((p) => p.code === "observed_occupied_modeled_vacant");
    const build = ({ lease, suite }) => {
      const d = scenario();
      const [row] = d.rentRoll.leases.splice(0, 1);
      d.evidence.assertions = [];
      d.rentRoll.unitObservations[0].physicalStatus = "occupied";
      if (lease) d.rentRoll.leases.push({ ...row, status: lease });
      if (suite) d.rentRoll.vacantSuites = [{ suite: row.suite, sf: row.leasedSF, ...(suite === true ? {} : { status: suite }) }];
      return d;
    };
    assert.equal(found(build({ suite: true })).length, 1, "a vacant suite with no status warns");
    assert.equal(found(build({ suite: "vacant" })).length, 1, "a vacant suite with status vacant warns");
    assert.equal(found(build({ lease: "vacant" })).length, 1, "a lease row marked vacant is modeled as vacant");
    // A non-revenue status is not vacancy, so it is not the conflict this warning describes.
    for (const status of ["manager", "employee", "model", "down", "non_revenue"]) {
      assert.deepEqual(found(build({ suite: status })), [], `suite ${status}`);
      assert.deepEqual(found(build({ lease: status })), [], `lease ${status}`);
    }
  },
  "evidence on a file with unit status leaves the status results unchanged"() {
    const d = load("examples", "unit-status-multifamily.ore");
    const before = JSON.stringify(computeAll(d));
    assert.equal(usesEvidence(d), false);
    const e = structuredClone(d);
    e.formatVersion = "0.1.1";
    e.dataMode = "scenario";
    e.evidence = { sources: [], assertions: [] };
    const after = computeAll(e);
    assert.deepEqual(after.occupancy.units, JSON.parse(before).occupancy.units);
    assert.equal(after.occupancy.occupancyPercent, JSON.parse(before).occupancy.occupancyPercent);
  },
  "evidence lint rules"() {
    const cases = [
      ["evidence_version", (d) => (d.formatVersion = "0.1.0")],
      ["source_ref_unknown", (d) => (d.evidence.assertions[0].sourceIds = ["nope"])],
      ["assertion_source_missing", (d) => delete d.evidence.assertions[0].locator],
      ["assertion_value_mismatch", (d) => (d.evidence.assertions[0].value = 1999)],
      ["assertion_target_missing", (d) => (d.evidence.assertions[0].path = "/rentRoll/unitObservations/9/sf")],
      ["unknown_value", (d) => (d.evidence.assertions[1].value = "collecting")],
      ["assertion_ref_unknown", (d) => (d.rentRoll.unitObservations[0].assertionIds = ["nope"])],
      ["unit_observation_duplicate", (d) => (d.rentRoll.unitObservations[1].unitId = "1")],
      ["evidence_period_invalid", (d) => Object.assign(d.evidence.assertions[0], { periodStart: "2025-02-01", periodEnd: "2025-01-01" })],
    ];
    for (const [code, mutate] of cases) {
      const d = observed();
      mutate(d);
      assert.ok(errors(d).includes(code), `${code}: got ${errors(d)}`);
    }
  },
};

let failures = 0;
for (const [name, fn] of Object.entries(tests)) {
  try {
    fn();
    console.log(`PASS  readiness: ${name}`);
  } catch (e) {
    failures++;
    console.error(`FAIL  readiness: ${name}\n      ${e.message}`);
  }
}
process.exit(failures === 0 ? 0 : 1);
