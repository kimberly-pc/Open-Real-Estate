#!/usr/bin/env node
// Tenant records (top-level tenants[] and lease.tenantId).
//   node engine/golden/tenants/run-tenants.mjs
//
// Checks: a file with tenants[] validates against the schema and runs through
// the engine; two differently spelled names that share one tenantId roll up as
// one tenant in computePortfolio; leases without tenantId still group by name;
// a lease with neither tenant nor tenantId is rejected by schema and lint.

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { computePortfolio, computeAll, lint } from "../../dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
for (const f of readdirSync(join(root, "spec", "schema")).filter((f) => f.endsWith(".schema.json"))) {
  ajv.addSchema(JSON.parse(readFileSync(join(root, "spec", "schema", f), "utf8")));
}
const validate = ajv.getSchema("https://oreformat.org/schema/0.1.0/ore.schema.json");

function lease(id, tenantPart, rent, sf = 5000) {
  return {
    leaseId: id,
    ...tenantPart,
    leasedSF: sf,
    commencementDate: "2026-01-01",
    expirationDate: "2031-01-01",
    baseRent: { unit: "per_sf_per_year", schedule: [{ startDate: "2026-01-01", amount: rent }] },
    reimbursement: { structure: "nnn" },
  };
}
function deal(name, tenants, leases) {
  return {
    formatVersion: "0.1.0",
    ...(tenants ? { tenants } : {}),
    property: {
      name, propertyType: "industrial",
      address: { street1: "1 Fixture St", city: "Testville", state: "CA", postalCode: "90000" },
      physical: { buildingSF: 20000 },
    },
    rentRoll: { asOfDate: "2026-01-01", leases },
    expenses: { items: [{ expenseId: "E-TAX", name: "Taxes", amount: 10000, amountUnit: "total_per_year", recoverable: true }] },
    marketAssumptions: {
      growth: { marketRent: 3, expenses: 3 },
      leasingProfiles: { std: { marketRent: { amount: 12, unit: "per_sf_per_year" }, termMonths: 60, downtimeMonths: 3, renewalProbabilityPercent: 75 } },
    },
    valuation: { analysisStartDate: "2026-01-01", methods: ["direct_cap"], directCap: { capRatePercent: 6, noiBasis: "year1" } },
  };
}

// Two deals; the same tenant is spelled two ways, joined by tenantId.
const dealA = deal("Fixture A", [{ tenantId: "T-ACME", name: "Acme Inc.", industry: "logistics" }],
  [lease("A-1", { tenantId: "T-ACME" }, 12), lease("A-2", { tenant: { name: "Other Co" } }, 10)]);
const dealB = deal("Fixture B", [{ tenantId: "T-ACME", name: "Acme, Inc." }],
  [lease("B-1", { tenantId: "T-ACME" }, 14)]);
// The same two spellings with no tenantId stay two tenants (today's behavior).
const dealC = deal("Fixture C", undefined, [lease("C-1", { tenant: { name: "Acme Inc." } }, 12), lease("C-2", { tenant: { name: "Acme, Inc." } }, 12)]);

let failures = 0;
function check(label, fn) {
  try { fn(); console.log(`PASS  ${label}`); } catch (e) { failures++; console.error(`FAIL  ${label}\n      ${e.message.split("\n")[0]}`); }
}

check("files with tenants[] validate and lint clean", () => {
  for (const d of [dealA, dealB, dealC]) {
    assert.equal(validate(d), true, JSON.stringify(validate.errors));
    assert.deepEqual(lint(d).filter((p) => p.severity === "error"), []);
  }
  computeAll(dealA);
});

check("lease with only tenantId and no embedded tenant computes", () => {
  const out = computeAll(dealA);
  assert.ok(out.warnings.every((w) => !/tenant/i.test(w.code)));
});

check("two spellings sharing a tenantId roll up as one tenant", () => {
  const p = computePortfolio([{ label: "a", deal: dealA }, { label: "b", deal: dealB }]);
  const acme = p.topTenants.filter((t) => t.tenantId === "T-ACME");
  assert.equal(acme.length, 1);
  assert.equal(acme[0].name, "Acme Inc."); // first-seen record name
  assert.equal(acme[0].sf, 10000);
  assert.deepEqual(acme[0].deals, ["a", "b"]);
  assert.equal(acme[0].annualRent, 5000 * 12 + 5000 * 14);
  assert.equal(p.topTenants.length, 2);
});

check("without tenantId, differently spelled names stay separate (unchanged)", () => {
  const p = computePortfolio([{ label: "c", deal: dealC }]);
  assert.equal(p.topTenants.length, 2);
  assert.ok(p.topTenants.every((t) => !("tenantId" in t)));
});

check("a name equal to a tenantId does not merge with it", () => {
  const d = deal("Fixture D", [{ tenantId: "Same", name: "Same" }],
    [lease("D-1", { tenantId: "Same" }, 12), lease("D-2", { tenant: { name: "Same" } }, 12)]);
  const p = computePortfolio([{ label: "d", deal: d }]);
  assert.equal(p.topTenants.length, 2);
});

check("a lease with neither tenant nor tenantId fails schema and lint", () => {
  const d = deal("Fixture E", undefined, [lease("E-1", {}, 12)]);
  assert.equal(validate(d), false);
  const codes = lint(d).map((p) => `${p.code}@${p.path}`);
  assert.ok(codes.includes("missing@/rentRoll/leases/0/tenant"), codes.join(","));
});

check("a tenants[] record without a name fails schema; empty tenants[] is valid", () => {
  assert.equal(validate(deal("F", [{ tenantId: "T-1" }], [lease("F-1", { tenantId: "T-1" }, 12)])), false);
  assert.equal(validate(deal("G", [], [lease("G-1", { tenant: { name: "X" } }, 12)])), true);
});

process.exit(failures ? 1 : 0);
