# Validation rules

JSON Schema checks the shape of one value. The rules below check relationships
across fields. The reference engine implements them in `lint()`. Any conforming
implementation — including a Python port — produces the same results.

A result has:

| Field | Meaning |
|---|---|
| `code` | Rule id from the tables below. This is the conformance id. |
| `severity` | `error` — the file is invalid. `warning` — a default or fallback still produced a result; it does not by itself fail validation. |
| `path` | JSON Pointer (RFC 6901) to the offending value. Omitted only when the whole document is the problem and no pointer applies; `not_object` uses `/`. |
| `message` | Human-readable detail. Wording is not part of the conformance contract. |

Results follow the file: structural checks, then each lease (required fields,
duplicate `leaseId`, `spaceType`, `excludedExpenses`, options, rent steps), then vacant
suites, then duplicate `expenseId`s, then each leasing profile's
`rolloverProfile` (in profile order), then `excludeExpenseIds`, then
`taxReassessment.expenseId`, then unrecognised enum values (in the order of
the [enum table](#enum-values), and within a row in file order), then unused
leasing profiles (in profile order), then warning-level advice. Option fields on a
non-renewal are reported in the order `renewalTermMonths`, `renewalCount`,
`rentBasis`, `fixedRent`, `percentOfMarket`, then `terminationFee` when that
field is present on a non-termination.

Conformance fixtures live in [`engine/golden/invalid/`](../engine/golden/invalid/).
Most are invalid; a fixture whose expected issues are all warnings (e.g.
`space-type-without-profiles`) locks a warning-level rule.
Each `*.ore` file has a sibling `*.lint.json` listing the `code`, `severity`,
and `path` that `lint()` must produce, in order, and nothing else. `schemaValid`
says whether the file also passes JSON Schema. Reference and id rules are
schema-valid on purpose: JSON Schema cannot check them. Option rules are also
expressed as `if`/`then` in the rent-roll schema, the same way `escalation`
requires `rate` or `amount`, so a schema-only check rejects them too.

Omitting `spaceType` is not an error. A space with no `spaceType` uses the
file's first leasing profile. Omitting `taxReassessment.expenseId` is not an
error either: it defaults to the `real_estate_taxes` item.

## Cross-field rules

| Id | Severity | Rule |
|---|---|---|
| `space_type_unknown` | error | A lease or vacant-suite `spaceType` is not a key of `marketAssumptions.leasingProfiles`. |
| `space_type_without_profiles` | warning | A lease or vacant-suite `spaceType` is present but the file has no leasing profiles (`marketAssumptions` omitted). Nothing is priced from it, so it is descriptive only; the file stays valid. |
| `expense_ref_unknown` | error | A string in `reimbursement.excludedExpenses`, `valuation.directCap.excludeExpenseIds`, or `valuation.taxReassessment.expenseId` is not an `expenses.items[].expenseId`. |
| `lease_id_duplicate` | error | `leaseId` repeats an earlier lease. The pointer is the later occurrence. |
| `expense_id_duplicate` | error | `expenseId` repeats an earlier expense item. The pointer is the later occurrence. |
| `option_field_mismatch` | error | A renewal-only field (`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`, `percentOfMarket`) is set on an option whose `type` is not `renewal`, or `terminationFee` is set on an option whose `type` is not `termination`. |
| `option_rent_incomplete` | error | A renewal option has `rentBasis` `fixed` without `fixedRent`, or `percent_of_market` without `percentOfMarket`. The pointer is the missing field. Not reported when `rentBasis` itself is illegal for the option type. |
| `rollover_profile_unknown` | error | A leasing profile's `rolloverProfile` is not a key of `marketAssumptions.leasingProfiles`. |
| `rollover_profile_chain` | error | A leasing profile's `rolloverProfile` names a profile that sets `rolloverProfile` itself (including a profile naming itself). The rollover profile applies to every later rollover, so it is one step: no chains, and therefore no cycles. |
| `leasing_profile_unused` | warning | A leasing profile prices no space: no lease or vacant suite has its key as `spaceType` (or, for the first profile, omits `spaceType`), and no profile in use names it as `rolloverProfile`. It changes no number, which usually means a missing `spaceType` or `rolloverProfile`. Not reported when the file has one profile. |
| `non_revenue_unit_has_rent` | warning | A lease whose `status` is `manager`, `employee`, `model`, `down` or `non_revenue` has a `baseRent.schedule[]` amount above zero. The engine ignores the rent; the unit produces none. The pointer is the lease's `status`. |
| `rent_steps_unordered` | error | A `baseRent.schedule[]` step's `startDate` is not after the latest earlier step's `startDate` (steps must be in strictly ascending order; a repeated date is ambiguous). The pointer is each offending step's `startDate`. The ordering itself is stated in the rent-roll schema and data dictionary; JSON Schema cannot compare array items. |

## Evidence and observation rules

These run after the cross-field rules and before the enum rules. All in this table are errors.

| Code | Fails when |
|---|---|
| `data_mode_unknown` | `dataMode` is not a listed value. |
| `evidence_version` | `dataMode`, `evidence` or `rentRoll.unitObservations` appears with a `formatVersion` below 0.1.1. |
| `observation_calculation_input` | An `observations` file carries `leases`, `vacantSuites`, `expenses`, `marketAssumptions`, `valuation` or `debt`. |
| `evidence_structure` | `evidence` lacks its `sources` or `assertions` array. |
| `source_id_duplicate`, `assertion_id_duplicate`, `observation_id_duplicate` | An id repeats. |
| `source_sha_invalid` | `sha256` is not 64 hexadecimal characters. |
| `source_ref_unknown`, `assertion_ref_unknown` | A cited `sourceId` or `assertionId` is not declared. |
| `assertion_pointer_invalid` | `path` is not a JSON Pointer. |
| `assertion_state_unknown`, `physical_status_unknown` | A state or status is not a listed value. |
| `assertion_value_missing` | A reported, verified or contradicted assertion has no `value`. |
| `assertion_source_missing` | A reported or verified assertion lacks `sourceIds` or `locator`. |
| `unknown_value` | An unknown assertion has a non-null `value`. |
| `assertion_target_missing` | A reported, verified or assumed assertion points at nothing. |
| `assertion_value_mismatch` | Its `value` differs from the value at `path`. Editing an input that a source supports therefore fails until the assertion is updated or changed to `contradicted`. |
| `evidence_period_invalid` | The economic period is incomplete or ends before it starts. |
| `observation_incomplete`, `unit_observation_duplicate` | An observation lacks `unitId` or `observedOn`, or a unit has two observations on one date. |

Two rules are warnings. Each reads a unit's latest observation, points at its
`physicalStatus`, and changes neither readiness nor any calculated figure.

| Code | Warns when |
|---|---|
| `observed_vacant_modeled_leased` | The observation is `vacant`, and a lease with that `suite`, in term on `observedOn`, has a base rent above zero and a `status` of `occupied` (the default). A lease row the engine does not pay (`vacant` or a non-revenue status) does not count. |
| `observed_occupied_modeled_vacant` | The observation is `occupied`, is dated on or after `rentRoll.asOfDate`, and the unit is modeled as vacant (a `vacantSuites` entry whose `status` is `vacant`, the default, or a lease row with `status` `vacant`) with no paying lease in term on `observedOn`. A non-revenue `status` is not vacancy. |

A file with none of these fields and no `expenses.items` gets the warning
`expenses_missing`, reported last.

## Output readiness

Valid is not the same as ready. For a file that uses `dataMode`, `evidence` or
`rentRoll.unitObservations`, a conforming engine decides readiness per output
and returns nothing rather than a number it cannot support. Files without those
fields calculate as they always have.

| Output | Needs |
|---|---|
| Rent schedule | No lint errors, not `observations` mode, `buildingSF`, `leases`, and every observed unit modeled as a lease or vacant suite. A unit whose latest observation is `unknown` needs `scenario` mode and an `assumed` assertion on its lease or suite. |
| Physical occupancy | Observations covering `property.physical.unitCount` on the roll date, none `unknown`. |
| NOI | Rent schedule, plus at least one expense item. A missing schedule is not zero. |
| Debt | NOI and a `debt` module. |
| Valuation | NOI and a `valuation` module. |
| Returns | Valuation, `purchasePrice` and `dcf`. Levered returns also need debt. |

An `unknown` or `contradicted` assertion on an input, on anything inside it or
on anything containing it, withholds the outputs that use that input.

Readiness is not approval. The engine always reports approval as
`not_assessed`, and an assertion marked `verified` is the producer's statement.

## Enum values

| Id | Severity | Rule |
|---|---|---|
| `enum_value_unknown` | error | A field below holds a value its schema enum does not list. The message names the snake_case spelling when the value is a camelCase or upper-case form of an allowed value (`NNN` → `nnn`, `perSFPerYear` → `per_sf_per_year`). |

JSON Schema already rejects every unlisted enum value. `lint()` repeats the
check for the enums the engine computes from, because there an unrecognised
value does not stop the arithmetic: it falls through to a default or prices
`NaN`. A reader that runs `lint()` without a schema validator would otherwise
show a wrong number with no error. Descriptive enums (`construction`,
`provenance.generatedBy.role`, and the like) change no number and are left to
the schema.

Fields checked, in result order:

1. `property.propertyType`
2. `rentRoll.leases[].status` and `rentRoll.vacantSuites[].status` (the two lists differ: `occupied` is a lease status only)
3. `rentRoll.leases[].baseRent.unit`
4. `rentRoll.leases[].escalation.type`
5. `rentRoll.leases[].reimbursement.structure`
6. `rentRoll.leases[].reimbursement.expenseCap.basis`
7. `rentRoll.leases[].options[].type`
8. `rentRoll.leases[].options[].rentBasis`
9. `expenses.items[].category`
10. `expenses.items[].amountUnit`
11. `marketAssumptions.leasingProfiles.<key>.marketRent.unit`
12. `marketAssumptions.leasingProfiles.<key>.escalation.type`
13. `marketAssumptions.leasingProfiles.<key>.reimbursementStructure`
14. `valuation.dcf.discountTiming`
15. `valuation.dcf.periodConvention`
16. `valuation.dcf.terminalValue.method`
17. `valuation.dcf.terminalValue.noiBasis`
18. `valuation.directCap.noiBasis`
19. `valuation.directCap.adjustments[].type`

The allowed values are the schema's. The reference engine keeps them in
`COMPUTED_ENUMS`, and the conformance harness fails if any list differs from
the schema enum it mirrors. A field that is absent or `null` is not checked
here; its default applies.

## Structural checks

These predate the cross-field rules. They stay in `lint()` so a file can be checked without a schema validator.

| Id | Severity | Rule |
|---|---|---|
| `not_object` | error | The document is not a JSON object. |
| `missing` | error | `formatVersion`, `property`, `property.physical.buildingSF`, `rentRoll`, `rentRoll.asOfDate`, or a required lease field is absent. |
| `version` | error | `formatVersion` is not `0.1.x`. |
| `advice` | warning | `marketAssumptions` or `valuation` is omitted. The engine can still report what the remaining inputs support. |
