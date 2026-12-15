# Implementer guide: reading and writing `.ore` from an existing system

This guide is for a developer whose data already lives somewhere else (a
database, a spreadsheet, a property-management or accounting export) and who
wants that system to **write** `.ore` files, **read** them, or both.

A `.ore` file is one self-contained JSON document. Any language that can read
and write JSON can produce and consume it. You do not need the reference engine
to write a valid file, and you do not need an ORE library to read one.

The normative definitions are the JSON Schemas in [`spec/schema/`](../spec/schema/).
This guide points at them and does not restate them. When this page and a
schema disagree, the schema is right; please open an issue.

Contents: [Minimal file](#1-the-smallest-valid-file) ·
[Modules](#2-modules-required-and-optional) ·
[Mapping tables](#3-mapping-your-tables-to-ore) ·
[Conventions](#4-units-and-conventions) ·
[Provenance](#5-provenance) ·
[Unknowns](#6-unknowns-omit-do-not-guess) ·
[Validating](#7-validating) ·
[Common errors](#8-common-errors-real-messages) ·
[Worked example](#9-worked-example-writing-a-file) ·
[Reading](#10-worked-example-reading-a-file) ·
[Round-trip tests](#11-round-trip-tests) ·
[LLM-authored files](#12-files-written-by-an-llm) ·
[What not to do](#13-what-not-to-do)

## 1. The smallest valid file

Three top-level keys are required: `formatVersion`, `property`, and `rentRoll`.

```json
{
  "formatVersion": "0.1.0",
  "property": {
    "name": "Example Plaza",
    "propertyType": "retail",
    "address": { "street1": "1 Main St", "city": "Springfield", "state": "IL", "postalCode": "62701" },
    "physical": { "buildingSF": 20000 }
  },
  "rentRoll": {
    "asOfDate": "2026-12-01",
    "leases": [
      {
        "leaseId": "L-1",
        "tenant": { "name": "Tenant A" },
        "leasedSF": 20000,
        "commencementDate": "2024-01-01",
        "expirationDate": "2028-12-31",
        "baseRent": { "unit": "per_sf_per_year", "schedule": [{ "startDate": "2024-01-01", "amount": 24 }] },
        "reimbursement": { "structure": "gross" }
      }
    ]
  }
}
```

Saved as `min.ore`, the CLI says:

```
$ node validator/cli.mjs validate min.ore
PASS  min.ore
      advice: /marketAssumptions No marketAssumptions: rollover, lease-up, and stabilized values cannot be modeled.
      advice: /valuation No valuation module: engine reports operating metrics only.
```

`PASS` with two `advice` lines is the expected result for a file that carries
only what it knows. Warnings do not fail validation.

The required fields at each level, from the schemas:

| Object | Required |
|---|---|
| root | `formatVersion`, `property`, `rentRoll` |
| `property` | `name`, `propertyType`, `address`, `physical` |
| `property.address` | `street1`, `city`, `state`, `postalCode` |
| `property.physical` | `buildingSF` |
| `rentRoll` | `asOfDate`, `leases` (an empty array is allowed for a fully vacant property) |
| each lease | `leaseId`, `tenant` (with `name`), `leasedSF`, `commencementDate`, `expirationDate`, `baseRent` (with `unit` and `schedule`), `reimbursement` (with `structure`) |
| each `schedule[]` step | `startDate`, `amount` |

Everything else is optional. The [data dictionary](../spec/data-dictionary.md)
marks required fields with **(R)**.

## 2. Modules: required and optional

| Module | Root key | Required? | Write it when your system has |
|---|---|---|---|
| Property | `property` | yes | Always: identity, address, building area. |
| Rent roll | `rentRoll` | yes | Leases in place on a stated date, plus vacant suites. |
| Expenses | `expenses` | no | An operating statement or budget by line item. |
| Market assumptions | `marketAssumptions` | no | Market rent, growth, downtime and renewal assumptions you can stand behind. |
| Valuation | `valuation` | no | A discount rate, cap rate and similar inputs someone has actually chosen. |
| Debt | `debt` | no | Loan terms. |
| Provenance | `provenance` | no, but write it | Who produced the file and from what. |

A system that holds only a rent roll and a ledger should write `property`,
`rentRoll`, `expenses` and `provenance`, and stop. Valuation and market
assumptions are *judgments*, not records. An export job has no business
supplying them (see [section 6](#6-unknowns-omit-do-not-guess)).

The file carries **inputs only**. Never write NOI, value, or IRR into it;
those are one engine call away from the inputs.

## 3. Mapping your tables to ORE

Field names below are exact. Enum values (in backticks) are the only values the
schema accepts.

### Property (one row per file)

| Source column | ORE field | Notes |
|---|---|---|
| property name | `property.name` | |
| use type | `property.propertyType` | One of `industrial`, `office`, `medical_office`, `life_science`, `retail`, `multifamily`, `student_housing`, `senior_housing`, `manufactured_housing`, `self_storage`, `data_center`, `hospitality`, `mixed_use`, `land`, `other`. Use `other` plus `property.description` if none fit. |
| street, city, state, ZIP | `property.address.street1`, `city`, `state`, `postalCode` | `state` is a two-letter code (`IL`, not `Illinois`). `postalCode` is `12345` or `12345-6789`. US only. |
| rentable area | `property.physical.buildingSF` | Square feet, a number, greater than zero. |
| unit count | `property.physical.unitCount` | For unit-counted property. |
| lot size | `property.siteAreaAcres` | Acres. |
| parcel number | `property.parcels[].apn` | |

### Rent roll (one row per lease)

| Source column | ORE field | Notes |
|---|---|---|
| lease / contract id | `rentRoll.leases[].leaseId` | Unique within the file. Use your stable key. |
| tenant name | `leases[].tenant.name` | |
| suite / unit | `leases[].suite` | |
| leased area | `leases[].leasedSF` | Square feet. |
| lease start / end | `leases[].commencementDate`, `expirationDate` | ISO dates. |
| current rent | `leases[].baseRent.schedule[]` (`startDate`, `amount`) with `baseRent.unit` | `unit` is one of `per_sf_per_month`, `per_sf_per_year`, `total_per_month`, `total_per_year`. Write the unit your source uses; do not convert. |
| future rent steps | more `baseRent.schedule[]` entries | Strictly ascending `startDate`. |
| a recurring bump | `leases[].escalation` (`type`: `fixed_percent`, `fixed_amount`, `cpi`, `none`) | `fixed_percent` needs `rate`; `fixed_amount` needs `amount`. |
| lease type | `leases[].reimbursement.structure` | `nnn`, `nn`, `mg`, `gross`. |
| tenant's share | `reimbursement.proRataSharePercent` | Omit to default to leased area over building area. |
| free rent remaining | `leases[].freeRent[]` | Only periods still ahead of `asOfDate`. |
| deposit | `leases[].securityDeposit.amount` | |
| renewal / termination terms | `leases[].options[]` | See `option_field_mismatch` in [section 8](#8-common-errors-real-messages). |
| anything else | `leases[].notes` | |
| vacant space | `rentRoll.vacantSuites[]` (`suite`, `sf`) | `sf` is required. |

### Expenses (one row per ledger line)

| Source column | ORE field | Notes |
|---|---|---|
| line id | `expenses.items[].expenseId` | Unique within the file. |
| account name | `items[].name` | Keep your own label here. |
| account group | `items[].category` | One of `real_estate_taxes`, `insurance`, `cam`, `repairs_maintenance`, `utilities`, `management_fee`, `administrative`, `reserves`, `other`. Keep the mapping table in your code and send unmapped accounts to `other`. |
| annual amount | `items[].amount` with `items[].amountUnit` | `amountUnit` is `total_per_year`, `per_sf_per_year`, or `percent_of_egr`. |
| passed through to tenants? | `items[].recoverable` | Required. Decide it from the leases. |
| a management fee as a percent | `amountUnit: "percent_of_egr"`, `amount: 3` | `3` means 3%. `percentOf` is valid only with this unit. |
| capital reserves | `items[].belowTheLine: true` | Excluded from NOI. |

Expense amounts are annual, as of `rentRoll.asOfDate`. A monthly ledger needs
rolling up to a twelve-month figure first; the file has no monthly expense
field.

### Property types that have no structure yet

The format has no unit mix. For apartments, storage units and similar, write
one lease per unit and put the unit number in `suite`. The
[authoring guide in `llms.txt`](../llms.txt) ("Property that is not industrial")
gives the conventions. Percentage rent, parking income and load factors have no
field: put them in `notes`, never in an invented field.

## 4. Units and conventions

These are the places a writer most often goes wrong. The validator catches some
of them and cannot catch others; the last two rows below are silent.

| Convention | Rule | Caught by the validator? |
|---|---|---|
| Dates | ISO 8601 `YYYY-MM-DD` strings. A signed-but-not-commenced lease has a `commencementDate` after `asOfDate`. | Yes, on shape (`must match format "date"`) |
| Date-times | `provenance.generatedAt` is a full ISO 8601 date-time with a zone, e.g. `2026-12-01T09:30:00Z`. | Yes |
| Percentages | Percent values: `3.5` means 3.5%. This applies to every field whose name ends in `Percent`, to `escalation.rate`, and to `percent_of_egr` amounts. The exceptions are ratios documented as decimals, such as `coverageRatio`. | **No.** `0.03` is a valid number and means 0.03%. |
| Rent units | Every rent amount is in the unit declared by `baseRent.unit`. Per-SF units are multiplied by `leasedSF`; annual units are divided by 12 for monthly cash flow. | **No.** `15` under `per_sf_per_month` validates and is a very large rent. |
| Money | USD. | n/a |
| Area, land | Square feet; acres. | n/a |
| Enums | snake_case, lowercase: `per_sf_per_year`, `fixed_percent`, `nnn`. Never `perSFPerYear` or `NNN`. | Yes, with a hint (see [section 8](#8-common-errors-real-messages)) |
| Field names | camelCase, exactly as in the schema. | Yes: unknown fields are errors |
| Numbers | JSON numbers, not strings. Write `50000`, not `"50,000"`. | Yes |

**Conventions are declared in the file, never inferred.** That is why
`baseRent.unit` and `expenses.items[].amountUnit` exist: a reader never has to
guess whether `1.25` is dollars per square foot per month or per year. Always
write the unit your source used, and do not convert silently while writing. If
you do convert, convert to a unit the schema offers and say so in `notes`.

Because two of those mistakes pass validation, a writer should **reconcile its
output against its source** (see [section 11](#11-round-trip-tests)).

## 5. Provenance

Write a `provenance` block. It is how a recipient decides what to trust and
what to re-verify. If you write it, two fields are required: `generatedAt` and
`generatedBy.name`.

```json
"provenance": {
  "generatedAt": "2026-12-01T09:30:00Z",
  "generatedBy": { "name": "Export job", "role": "owner" },
  "software": { "name": "plaza-export", "version": "1.0.0" },
  "sourceDocuments": [
    { "name": "rent_roll.csv", "type": "rent_roll", "date": "2026-12-01" },
    { "name": "ledger.csv", "type": "operating_statement" }
  ]
}
```

- `generatedBy.role` is one of `listing_broker`, `buyer`, `appraiser`, `owner`,
  `lender`, `other`. Recipients read assumptions differently depending on who
  set them.
- `software` names the tool that wrote the file (for conformance triage when
  two tools disagree).
- `sourceDocuments[].type` is one of `lease`, `lease_amendment`, `rent_roll`,
  `operating_statement`, `budget`, `tax_bill`, `offering_memorandum`,
  `site_plan`, `estoppel`, `other`. The documents themselves do not travel in
  the file.
- If the data came from a person or a model rather than a system of record,
  say so in `provenance.notes`.

## 6. Unknowns: omit, do not guess

- **Optional field you do not have: leave it out.** Do not write `0`, `""`,
  `"N/A"` or `null`. An absent field takes its documented default; a made-up
  value looks like data.
- **Required field you do not have: fix the export, not the file.** The file is
  invalid without it. Placeholders such as `1900-01-01` pass validation and
  corrupt the result.
- **Something true that the schema cannot carry: use `notes`.** Every module
  and most objects have a `notes` string, including each lease and each expense
  item.
- **Structured data the format has no field for: use an `x-` key.** Any object
  except a keyed map may carry keys that start with `x-`, named after the
  producer (`x-acme-crmId`). Readers ignore them and must keep them on save. An
  `x-` key may not change how a number is computed; if it would, open an issue.
- **An assumption nobody has chosen** (discount rate, exit cap rate, market
  rent): leave `valuation` and `marketAssumptions` out. The engine then reports
  operating metrics only and says so in a warning.

## 7. Validating

There are three layers; use all three in a writer's test suite.

1. **JSON Schema.** The root schema is
   [`spec/schema/ore.schema.json`](../spec/schema/ore.schema.json) (it
   references the module schemas beside it). Declare it in the file with the
   optional root `"$schema": "https://oreformat.org/schema/0.1.0/ore.schema.json"`
   so an editor, a validator or an LLM can resolve definitions from the file
   alone. Every object in the schema is closed: a misspelled field is an error.
2. **Cross-field rules** ("lint"). JSON Schema cannot check that a `spaceType`
   names a real leasing profile or that ids are unique. These rules, with their
   ids, are in [`spec/validation.md`](../spec/validation.md).
3. **The engine** (optional). `compute` runs the full model and reports
   `warnings` for anything it assumed.

Commands, from a clone of this repository after `npm install`:

```bash
node validator/cli.mjs validate deal.ore      # schema + lint; exit 0 pass, 1 fail
node validator/cli.mjs validate exports/      # a whole directory
node validator/cli.mjs summarize deal.ore     # occupancy, WALT, rent, NOI (needs a valid file)
node validator/cli.mjs compute deal.ore       # full engine output as JSON
```

(`npm run cli -- validate deal.ore` is the same command. The package is not
yet published; once it is, `ore validate deal.ore` replaces the `node` form.)

With no install at all, the single-file validator has the schemas and the lint
rules inside it. Copy
[`validator/ore-validate-standalone.mjs`](../validator/ore-validate-standalone.mjs)
next to your file:

```bash
node ore-validate-standalone.mjs deal.ore
node ore-validate-standalone.mjs exports/ --json
```

From Node code it is importable (`import { validate } from "./ore-validate-standalone.mjs"`;
`validate(textOrObject)` returns `{ valid, schemaValid, parseError, schemaErrors,
problems, errors, warnings, ... }`). For another language, use any JSON Schema
2020-12 validator for layer 1 and implement the rules in `spec/validation.md`
for layer 2; the fixtures in [`engine/golden/invalid/`](../engine/golden/invalid/)
(each `.ore` has a sibling `.lint.json` of expected results) are the test cases.

A result has a `code`, a `severity` (`error` fails the file, `warning` does
not), and a `path`, a JSON Pointer to the offending value. Match on `code` and
`path`; the wording of `message` is not part of the contract.

## 8. Common errors, real messages

Each block below is the unedited output of `node validator/cli.mjs validate`
on a file made by deliberately breaking the starter file from
`node validator/cli.mjs init deal.ore`. The `schema:` lines come from layer 1
and the named codes from layer 2.

**Not JSON** (a stray comma):

```
FAIL  trailing-comma.ore
      Not valid JSON: Expected double-quoted property name in JSON at position 96 (line 3 column 28). A .ore file is standard JSON — check for trailing commas or comments.
```

**An enum in the wrong case.** The lint rule names the right spelling:

```
FAIL  enum-camel.ore
      schema: /rentRoll/leases/0/baseRent/unit must be equal to one of the allowed values
      enum_value_unknown: /rentRoll/leases/0/baseRent/unit unit "perSFPerMonth" is not a recognised value. Use "per_sf_per_month". Allowed: per_sf_per_month, per_sf_per_year, total_per_month, total_per_year.
```

```
FAIL  enum-nnn.ore
      schema: /rentRoll/leases/0/reimbursement/structure must be equal to one of the allowed values
      enum_value_unknown: /rentRoll/leases/0/reimbursement/structure structure "NNN" is not a recognised value. Use "nnn". Allowed: nnn, nn, mg, gross.
```

**An invented or misspelled field** (here, `tenantName` on a lease). The schema
error points at the object that holds the field. The message does not name the
field; read the object at that pointer:

```
FAIL  unknown-field.ore
      schema: /rentRoll/leases/0 must NOT have additional properties
```

**A date in the source's local format** (`12/01/2026`):

```
FAIL  bad-date.ore
      schema: /rentRoll/leases/0/commencementDate must match format "date"
```

**A number written as a string** (`"50,000"`):

```
FAIL  string-number.ore
      schema: /rentRoll/leases/0/leasedSF must be number
```

**A missing required field** (no `baseRent`). Both layers report it:

```
FAIL  missing-baserent.ore
      schema: /rentRoll/leases/0 must have required property 'baseRent'
      missing: /rentRoll/leases/0/baseRent leases[0] missing baseRent.
```

**A state written out in full** (`California`):

```
FAIL  state.ore
      schema: /property/address/state must match pattern "^[A-Z]{2}$"
```

**An escalation without its rate** (`fixed_percent` needs `rate`):

```
FAIL  esc-no-rate.ore
      schema: /rentRoll/leases/0/escalation must have required property 'rate'
      schema: /rentRoll/leases/0/escalation must match "then" schema
```

**Format version outside 0.1.x**:

```
FAIL  version.ore
      schema: /formatVersion must match pattern "^0\.1\.\d+$"
      version: /formatVersion formatVersion 1.0.0 is not 0.1.x.
```

**Cross-field rules**, which are valid against the schema and caught only by
lint:

```
FAIL  dup-lease.ore
      lease_id_duplicate: /rentRoll/leases/1/leaseId leaseId "L-1" is duplicated (also at /rentRoll/leases/0/leaseId).
```

```
FAIL  expense-ref.ore
      expense_ref_unknown: /rentRoll/leases/0/reimbursement/excludedExpenses/0 excludedExpenses "E-TAXES" does not match an expenses.items expenseId.
```

```
FAIL  steps.ore
      rent_steps_unordered: /rentRoll/leases/0/baseRent/schedule/1/startDate Rent step startDate 2026-12-01 is not after an earlier step's 2026-12-01; steps must be in strictly ascending startDate order.
```

```
FAIL  spacetype.ore
      space_type_unknown: /rentRoll/leases/0/spaceType Space type "dock" is not a key of marketAssumptions.leasingProfiles. Profiles in this file: default.
```

`option_field_mismatch`, `option_rent_incomplete`, `rollover_profile_unknown`
and the others in [`spec/validation.md`](../spec/validation.md) work the same
way; each has a fixture in `engine/golden/invalid/`.

**A warning, not an error** (a file with no `marketAssumptions` or `valuation`):

```
PASS  advice.ore
      advice: /marketAssumptions No marketAssumptions: rollover, lease-up, and stabilized values cannot be modeled.
      advice: /valuation No valuation module: engine reports operating metrics only.
```

## 9. Worked example: writing a file

The synthetic source is a rent roll and a ledger. Dates are in the source's
local `MM/DD/YYYY` form, and a blank tenant means the suite is vacant.

`rent_roll.csv`:

```csv
unit,tenant,sf,start,end,monthly_rent
101,Tenant A,2000,02/01/2025,01/31/2028,3500
102,Tenant B,1500,07/01/2024,06/30/2027,2700
103,,1200,,,
```

`ledger.csv`:

```csv
account,annual
Property tax,18000
Insurance,4800
Repairs,6000
Management,7200
```

The decisions the script makes, each from the sections above: rent stays in the
source's unit (`total_per_month`); dates are converted to ISO; blank tenant
becomes a `vacantSuites` entry, never a lease with an empty name; account names
map to `category` through a table with an `other` fallback; every ledger line
is `total_per_year`; the leases are gross, so nothing is recoverable.

**Node** (no dependencies; the CSV has no quoted commas, so a plain split is
enough here. Use a CSV parser for real data):

```js
// write.mjs
import { readFileSync, writeFileSync } from "node:fs";

const rows = (file) =>
  readFileSync(file, "utf8").trim().split("\n").slice(1).map((line) => line.split(","));
const iso = (d) => {
  const [m, day, y] = d.split("/");
  return `${y}-${m.padStart(2, "0")}-${day.padStart(2, "0")}`;
};
const CATEGORY = { "Property tax": "real_estate_taxes", Insurance: "insurance",
  Repairs: "repairs_maintenance", Management: "management_fee" };

const leases = [], vacantSuites = [];
for (const [unit, tenant, sf, start, end, rent] of rows("rent_roll.csv")) {
  if (!tenant) { vacantSuites.push({ suite: unit, sf: Number(sf) }); continue; }
  leases.push({
    leaseId: `L-${unit}`,
    tenant: { name: tenant },
    suite: unit,
    leasedSF: Number(sf),
    commencementDate: iso(start),
    expirationDate: iso(end),
    baseRent: { unit: "total_per_month", schedule: [{ startDate: iso(start), amount: Number(rent) }] },
    reimbursement: { structure: "gross" },
  });
}

const deal = {
  formatVersion: "0.1.0",
  property: {
    name: "Example Plaza",
    propertyType: "retail",
    address: { street1: "1 Main St", city: "Springfield", state: "IL", postalCode: "62701" },
    physical: { buildingSF: 4700 },
  },
  rentRoll: { asOfDate: "2026-12-01", leases, vacantSuites },
  expenses: {
    items: rows("ledger.csv").map(([account, annual], i) => ({
      expenseId: `E-${i + 1}`,
      name: account,
      category: CATEGORY[account] ?? "other",
      amount: Number(annual),
      amountUnit: "total_per_year",
      recoverable: false,
    })),
  },
  provenance: {
    generatedAt: new Date().toISOString(),
    generatedBy: { name: "Export job", role: "owner" },
    software: { name: "plaza-export", version: "1.0.0" },
    sourceDocuments: [
      { name: "rent_roll.csv", type: "rent_roll", date: "2026-12-01" },
      { name: "ledger.csv", type: "operating_statement" },
    ],
  },
};
writeFileSync("plaza.ore", JSON.stringify(deal, null, 2));
```

**Python** (standard library only; writes the same file):

```python
# write.py
import csv, json
from datetime import datetime, timezone

def iso(d):
    return datetime.strptime(d, "%m/%d/%Y").strftime("%Y-%m-%d")

CATEGORY = {"Property tax": "real_estate_taxes", "Insurance": "insurance",
            "Repairs": "repairs_maintenance", "Management": "management_fee"}

leases, vacant = [], []
with open("rent_roll.csv", newline="") as f:
    for r in csv.DictReader(f):
        if not r["tenant"]:
            vacant.append({"suite": r["unit"], "sf": float(r["sf"])})
            continue
        leases.append({
            "leaseId": f"L-{r['unit']}",
            "tenant": {"name": r["tenant"]},
            "suite": r["unit"],
            "leasedSF": float(r["sf"]),
            "commencementDate": iso(r["start"]),
            "expirationDate": iso(r["end"]),
            "baseRent": {"unit": "total_per_month",
                         "schedule": [{"startDate": iso(r["start"]), "amount": float(r["monthly_rent"])}]},
            "reimbursement": {"structure": "gross"},
        })

with open("ledger.csv", newline="") as f:
    expenses = [{
        "expenseId": f"E-{i}",
        "name": r["account"],
        "category": CATEGORY.get(r["account"], "other"),
        "amount": float(r["annual"]),
        "amountUnit": "total_per_year",
        "recoverable": False,
    } for i, r in enumerate(csv.DictReader(f), start=1)]

deal = {
    "formatVersion": "0.1.0",
    "property": {
        "name": "Example Plaza",
        "propertyType": "retail",
        "address": {"street1": "1 Main St", "city": "Springfield", "state": "IL", "postalCode": "62701"},
        "physical": {"buildingSF": 4700},
    },
    "rentRoll": {"asOfDate": "2026-12-01", "leases": leases, "vacantSuites": vacant},
    "expenses": {"items": expenses},
    "provenance": {
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generatedBy": {"name": "Export job", "role": "owner"},
        "software": {"name": "plaza-export", "version": "1.0.0"},
        "sourceDocuments": [
            {"name": "rent_roll.csv", "type": "rent_roll", "date": "2026-12-01"},
            {"name": "ledger.csv", "type": "operating_statement"},
        ],
    },
}
with open("plaza.ore", "w") as f:
    json.dump(deal, f, indent=2)
```

Both scripts were run on the two CSVs above. Each produced a file that passes
`ore validate`, and the two files are identical apart from `generatedAt`:

```
$ node validator/cli.mjs validate plaza.ore
PASS  plaza.ore
      advice: /marketAssumptions No marketAssumptions: rollover, lease-up, and stabilized values cannot be modeled.
      advice: /valuation No valuation module: engine reports operating metrics only.
```

The engine then computes from it without any further input. The warnings it
returns here are honest about what the file left out (`no_market_profile`,
`vacant_no_profile`, and a `property_type_coverage` note for retail).

## 10. Worked example: reading a file

A reader does three things: parse the JSON, validate it (reject, do not
repair), and either map fields into its own model or hand the file to the
engine.

If you map fields yourself, the one thing a reader must do is **honor
`baseRent.unit`**: the same number means different money under each unit. This
reader converts the rent in force on `asOfDate` to dollars per month:

```js
// read.mjs
import { readFileSync } from "node:fs";

const deal = JSON.parse(readFileSync("plaza.ore", "utf8"));
const asOf = deal.rentRoll.asOfDate;

function monthlyRent(lease) {
  const { unit, schedule } = lease.baseRent;
  const step = schedule.filter((s) => s.startDate <= asOf).at(-1); // ISO dates sort as strings
  if (!step) return 0; // not yet commenced
  return { per_sf_per_month: step.amount * lease.leasedSF,
           per_sf_per_year: (step.amount * lease.leasedSF) / 12,
           total_per_month: step.amount,
           total_per_year: step.amount / 12 }[unit];
}

console.log(deal.rentRoll.leases.reduce((sum, l) => sum + monthlyRent(l), 0));
```

```python
# read.py
import json

deal = json.load(open("plaza.ore"))
as_of = deal["rentRoll"]["asOfDate"]

def monthly_rent(lease):
    unit = lease["baseRent"]["unit"]
    steps = [s for s in lease["baseRent"]["schedule"] if s["startDate"] <= as_of]
    if not steps:
        return 0.0  # not yet commenced
    amount, sf = steps[-1]["amount"], lease["leasedSF"]
    return {"per_sf_per_month": amount * sf, "per_sf_per_year": amount * sf / 12,
            "total_per_month": amount, "total_per_year": amount / 12}[unit]

print(sum(monthly_rent(l) for l in deal["rentRoll"]["leases"]))
```

Both print `6200` for the file above (`6200.0` in Python). This is only a
base-rent snapshot; it ignores escalations, free rent and rollover. A reader
that needs a real cash flow, NOI or value should call the reference engine
rather than re-implement it, because the rules (partial-year steps, recovery
caps, rollover probabilities) are subtle. Conformance for a *calculating*
reader means reproducing the golden outputs in
[`engine/golden/`](../engine/golden/) exactly.

Reader rules:

- Ignore keys starting with `x-`; keep them if you save the file.
- Reject files that fail validation. Do not "fix" them.
- Treat an absent optional field as absent, not as zero. The data dictionary
  states each field's default.

## 11. Round-trip tests

Because the validator cannot see a wrong unit or a fractional percent, test
the *meaning* of what you write, not just its shape.

**A writer** should have, at minimum:

1. **Validity.** Every file the writer produces from a set of fixture sources
   passes `validate` with exit code 0 (warnings allowed).
2. **Reconciliation.** Totals read back out of the file equal the source:
   lease count, leased area, monthly base rent as of `asOfDate`, total annual
   expenses. The reader above does this for rent (it returned `6200`, the sum
   of the `monthly_rent` column).
3. **Negative tests.** Feed the writer a source with a blank required value, a
   local-format date and a string number, and confirm it fails loudly rather
   than writing a bad file.
4. **Stability.** Write, read, and write again; the two files are identical
   (apart from `provenance.generatedAt`).

**A reader** should have:

1. The fixtures in `engine/golden/invalid/`: a file whose `*.lint.json` says
   `schemaValid: false`, or lists an issue with severity `error`, must be
   rejected. A fixture that lists only warnings (for example
   `space-type-without-profiles`) must be accepted, with those warnings.
2. Every file in `examples/`: accepted.
3. If it calculates, the golden outputs in `engine/golden/`.
4. An `x-` key added to every object must change nothing it reads, and survive a
   load-and-save.

In this repository `npm test` runs the same checks for the reference
implementation.

## 12. Files written by an LLM

An LLM can author a `.ore` file as a producer like any other: schema
validation gates its form, the engine gates its coherence, and `provenance`
discloses authorship. The authoring guide is the opening of
[`llms.txt`](../llms.txt) ("How to use this document", "Core rules", "Property
that is not industrial", and "After you write a file: check your own work").
Give the model that file, or the same content as one page,
[`reference.html`](../reference.html).

Practical advice for a pipeline that does this:

- Run the model's output through `validate` and feed errors back; the `code`
  and `path` make a precise repair prompt.
- Do not let the model compute NOI, value or returns. It should write inputs;
  the engine computes.
- Require the reconciliation in `llms.txt` ("check your own work"): file
  against source for unit count, area, rent, and expenses, plus the commonly
  dropped items (free rent, options, caps, deposits).
- Set `provenance.generatedBy` to say a model produced the file, and list the
  source documents.
- Tell it to leave out discount rates, cap rates and market rents that the
  source does not give.

## 13. What not to do

- **Do not add fields outside the schema.** Use `notes`, or an `x-` key. If the
  format cannot carry something you need, open an issue; that is how it grows.
- **Do not ship a file whose totals do not reproduce.** If the source says the
  rent roll totals one figure and the file says another, find out why before
  sending it.
- **Do not store computed outputs** (NOI, value, IRR) in the file.
- **Do not convert units silently** or infer a convention a field declares.
- **Do not write a version you have not implemented.** `formatVersion` must
  match `0.1.x` today; a file with any other value fails validation (`version`).
- **Do not fill unknowns with defaults you made up.** Omit them.

## Where to go next

- [`spec/README.md`](../spec/README.md): conventions and the `x-` extension rules
- [`spec/data-dictionary.md`](../spec/data-dictionary.md): every field, typed and defined
- [`spec/validation.md`](../spec/validation.md): the cross-field rules and their ids
- [`spec/coverage.md`](../spec/coverage.md): what the format carries and the engine computes, by property type
- [`validator/README.md`](../validator/README.md): the CLI and the single-file validator
- [`examples/`](../examples/): eight complete files
