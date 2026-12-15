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
| `unit_type_id_duplicate` | error | `unitTypeId` repeats an earlier entry in `rentRoll.unitMix[]`. The pointer is the later occurrence. |
| `occupied_exceeds_unit_count` | error | A `rentRoll.unitMix[]` entry has `occupiedUnits > unitCount`. The pointer is `occupiedUnits`. |
| `expense_id_duplicate` | error | `expenseId` repeats an earlier expense item. The pointer is the later occurrence. |
| `unit_count_mismatch` | warning | `property.physical.unitCount` differs from the sum of `rentRoll.unitMix[].unitCount`. The pointer is `/property/physical/unitCount`. |
| `unit_mix_deductions_exceed_rent` | error | With a unit mix, concessions + non-revenue units + general vacancy exceed 100%. The pointer is `/marketAssumptions/unitMixAssumptions`. |
| `unit_mix_vacancy_uncovered` | warning | Units are vacant and `generalVacancyPercent` is below physical vacancy, so vacant units are assumed to earn rent. The pointer is `/rentRoll/unitMix`. |
| `per_unit_without_unit_count` | error | An expense item uses `amountUnit: "per_unit_per_year"` but neither `property.physical.unitCount` nor `rentRoll.unitMix[]` provides a unit count. |
| `option_field_mismatch` | error | A renewal-only field (`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`, `percentOfMarket`) is set on an option whose `type` is not `renewal`, or `terminationFee` is set on an option whose `type` is not `termination`. |
| `option_rent_incomplete` | error | A renewal option has `rentBasis` `fixed` without `fixedRent`, or `percent_of_market` without `percentOfMarket`. The pointer is the missing field. Not reported when `rentBasis` itself is illegal for the option type. |
| `rollover_profile_unknown` | error | A leasing profile's `rolloverProfile` is not a key of `marketAssumptions.leasingProfiles`. |
| `rollover_profile_chain` | error | A leasing profile's `rolloverProfile` names a profile that sets `rolloverProfile` itself (including a profile naming itself). The rollover profile applies to every later rollover, so it is one step: no chains, and therefore no cycles. |
| `leasing_profile_unused` | warning | A leasing profile prices no space: no lease or vacant suite has its key as `spaceType` (or, for the first profile, omits `spaceType`), and no profile in use names it as `rolloverProfile`. It changes no number, which usually means a missing `spaceType` or `rolloverProfile`. Not reported when the file has one profile. |
| `unit_mix_month_count` | error | A `leaseUp` or `renovation` count is not a whole number: `unitsPerMonth`, `totalUnits` (at least 1), `concessionMonths`, `downtimeMonths` (0 or more). |
| `unit_mix_schedule` | error | A `leaseUp` or `renovation` schedule is not usable: both on one type, on a rent restricted type, a start date that is not a real YYYY-MM or YYYY-MM-DD month, `totalUnits` above `unitCount`, a stabilized occupancy of 0 or below, or above 100, or `occupiedUnits` above 0 on a type in lease-up. |
| `other_income_unit_basis` | error | An `otherIncome[]` line's unit basis cannot be resolved: a per-unit `amountUnit` with no unit count, a per-occupied unit with no `unitMix[]`, a `unitTypeId` that matches no unit type, `unitTypeId` or `takeRatePercent` on a total `amountUnit`, or a `takeRatePercent` outside 0 to 100. |
| `other_income_occupied_vacancy` | warning | A per-occupied-unit `otherIncome[]` line leaves `subjectToGeneralVacancy` true, so general vacancy reduces income already counted on occupied units only. The pointer is `subjectToGeneralVacancy`. |
| `other_income_ended` | warning | An `otherIncome[]` line's `endsOn` falls in a month before the analysis start (`valuation.analysisStartDate`, else `rentRoll.asOfDate`). The line contributes nothing. The pointer is `endsOn`. |
| `other_income_amount` | error or warning | An `otherIncome[]` line's `amount` is not positive: a warning when zero (the line adds nothing), an error when negative (JSON Schema rejects it too; a reader without a validator would otherwise subtract income). The pointer is `amount`. |
| `rent_steps_unordered` | error | A `baseRent.schedule[]` step's `startDate` is not after the latest earlier step's `startDate` (steps must be in strictly ascending order; a repeated date is ambiguous). The pointer is each offending step's `startDate`. The ordering itself is stated in the rent-roll schema and data dictionary; JSON Schema cannot compare array items. |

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
2. `rentRoll.leases[].baseRent.unit`
3. `rentRoll.leases[].escalation.type`
4. `rentRoll.leases[].reimbursement.structure`
5. `rentRoll.leases[].reimbursement.expenseCap.basis`
6. `rentRoll.leases[].options[].type`
7. `rentRoll.leases[].options[].rentBasis`
8. `rentRoll.unitMix[].rentRestriction`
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
