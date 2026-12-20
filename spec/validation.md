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

Results follow the file: structural checks, then `property.buildings[]`
(duplicate `buildingId`, `building_sf_mismatch`), then each lease (required
fields, duplicate `leaseId`, `buildingId`, `premises[]` (`buildingId`,
`spaceType`, `premises_sf_mismatch`), `spaceType`, `status`, `excludedExpenses`, options,
landlord rights, rent steps), then vacant suites (`buildingId`, `spaceType`), then duplicate
`expenseId`s, then each leasing profile's `rolloverProfile` (in profile order),
then `excludeExpenseIds`, then `taxReassessment.expenseId`, then unrecognised
enum values (in the order of the [enum table](#enum-values), and within a row
in file order), then unused leasing profiles (in profile order), then
warning-level advice. Option fields on a non-renewal are reported in the order
`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`,
`percentOfMarket`, `rentFloor`, then `terminationFee` when that field is present on a
non-termination.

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
| `building_id_duplicate` | error | `property.buildings[].buildingId` repeats an earlier building. The pointer is the later occurrence. |
| `building_id_unknown` | error | `lease.buildingId`, `lease.premises[].buildingId`, or `vacantSuites[].buildingId` references a `buildingId` not in `property.buildings[]`. |
| `building_sf_mismatch` | warning | When `buildingSF` is set on every item of `property.buildings[]`, their sum differs from `property.physical.buildingSF` by more than 1%. The pointer is `/property/buildings`. |
| `premises_sf_mismatch` | warning | When `lease.premises[]` is present alongside `lease.leasedSF`, the sum of `premises[].leasedSF` differs from `lease.leasedSF` by more than 0.5%. The pointer is the lease's `premises` array. |
| `space_type_unknown` | error | A lease, lease-premises, or vacant-suite `spaceType` is not a key of `marketAssumptions.leasingProfiles`. |
| `space_type_without_profiles` | warning | A lease, lease-premises, or vacant-suite `spaceType` is present but the file has no leasing profiles (`marketAssumptions` omitted). Nothing is priced from it, so it is descriptive only; the file stays valid. |
| `expense_ref_unknown` | error | A string in `reimbursement.excludedExpenses`, `reimbursement.baseYearExpenseIds`, `reimbursement.expenseCap.excludedExpenseIds`, a leasing profile's `baseYearExpenseIds`, `valuation.directCap.excludeExpenseIds`, or `valuation.taxReassessment.expenseId` is not an `expenses.items[].expenseId`. |
| `lease_not_executed` | warning | A lease's `status` is `out_for_signature`, `in_negotiation` or `speculative`. The lease is still computed as written, so it changes no number; the warning lists each lease whose rent is not yet contractually fixed. The pointer is the lease's `status`. One warning per such lease, in file order. |
| `pool_id_duplicate` | error | Two `property.recoveryPools[]` entries share a `poolId`. The pointer is the second entry's `poolId`. |
| `pool_id_unknown` | error | `expenses.items[].poolId`, or a key of `rentRoll.leases[].reimbursement.shares`, names a `poolId` not in `property.recoveryPools[]`. |
| `pool_building_unknown` | error | `property.recoveryPools[].buildings[]` names a `buildingId` not in `property.buildings[]`. |
| `lease_id_duplicate` | error | `leaseId` repeats an earlier lease. The pointer is the later occurrence. |
| `unit_type_id_duplicate` | error | `unitTypeId` repeats an earlier entry in `rentRoll.unitMix[]`. The pointer is the later occurrence. |
| `occupied_exceeds_unit_count` | error | A `rentRoll.unitMix[]` entry has `occupiedUnits > unitCount`. The pointer is `occupiedUnits`. |
| `expense_id_duplicate` | error | `expenseId` repeats an earlier expense item. The pointer is the later occurrence. |
| `capital_item_id_duplicate` | error | `expenses.capitalItems[].itemId` repeats an earlier capital item. The pointer is the later occurrence. |
| `capital_item_month_range` | error | A capital item's `endMonth` is less than its `startMonth`. The pointer is `endMonth`. |
| `capital_item_unit_count_missing` | error | A capital item uses `amountUnit: "per_unit"` when neither `property.physical.unitCount` nor `rentRoll.unitMix[]` provides a unit count, so it cannot be priced (the engine, if run anyway, models $0 and says so). The pointer is `amountUnit`. |
| `capital_item_before_start` | warning | A capital item is dated in a month before `valuation.analysisStartDate` (`rentRoll.asOfDate` when absent), so it is in no cash flow. The pointer is the capital item. |
| `capital_item_after_horizon` | warning | The file has no `valuation.dcf` and a capital item runs past month 12, the last month reported, so later outlays are in no output. The pointer is the capital item. |
| `capital_item_after_hold` | warning | A capital item's timing extends past the DCF hold period (`> holdPeriodMonths` / `holdPeriodYears * 12`), so outlays after the hold are excluded from DCF cash flows. The pointer is the capital item. |
| `capital_item_recoverable_unamortized` | warning | A capital item sets `recoverable: true` without `amortizationYears`. Only an amortized item is charged as an operating expense, so the flag does nothing. The pointer is `recoverable`. |
| `per_unit_without_unit_count` | error | An expense item uses `amountUnit: "per_unit_per_year"` but neither `property.physical.unitCount` nor `rentRoll.unitMix[]` provides a unit count. |
| `option_field_mismatch` | error | A renewal-only field (`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`, `percentOfMarket`) is set on an option whose `type` is not `renewal`, or `terminationFee` is set on an option whose `type` is not `termination`. |
| `option_notice_range_inverted` | error | An option's `noticeDaysMin` is greater than its `noticeDaysMax`. The pointer is `noticeDaysMin`. |
| `option_field_mismatch` | error | A renewal-only field (`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`, `percentOfMarket`, `rentFloor`) is set on an option whose `type` is not `renewal`, or `terminationFee` is set on an option whose `type` is not `termination`. |
| `option_rent_incomplete` | error | A renewal option has `rentBasis` `fixed` without `fixedRent`, or `percent_of_market` without `percentOfMarket`. The pointer is the missing field. Not reported when `rentBasis` itself is illegal for the option type. |
| `rollover_profile_unknown` | error | A leasing profile's `rolloverProfile` is not a key of `marketAssumptions.leasingProfiles`. |
| `rollover_profile_chain` | error | A leasing profile's `rolloverProfile` names a profile that sets `rolloverProfile` itself (including a profile naming itself). The rollover profile applies to every later rollover, so it is one step: no chains, and therefore no cycles. |
| `leasing_profile_unused` | warning | A leasing profile prices no space: no lease or vacant suite has its key as `spaceType` (or, for the first profile, omits `spaceType`), and no profile in use names it as `rolloverProfile`. It changes no number, which usually means a missing `spaceType` or `rolloverProfile`. Not reported when the file has one profile. |
| `other_income_ended` | warning | An `otherIncome.items[]` line's `endsOn` falls in a month before the analysis start (`valuation.analysisStartDate`, else `rentRoll.asOfDate`). The line contributes nothing. The pointer is `endsOn`. |
| `other_income_amount` | error or warning | An `otherIncome.items[]` line's `amount` is not positive: a warning when zero (the line adds nothing), an error when negative (JSON Schema rejects it too; a reader without a validator would otherwise subtract income). The pointer is `amount`. |
| `landlord_right_after_expiry` | warning | A `landlordRights[]` entry's `earliestExerciseDate` is not before the lease's `expirationDate`, so the lease ends before the right can be exercised. It changes no number. The pointer is the `earliestExerciseDate`. |
| `renewal_below_in_place` | warning | A lease with an expiry on or after the analysis start renews through a leasing profile (`renewalProbabilityPercent` above 0) at `renewalRentPercentOfMarket` x projected market at expiry, which is below the contract rent the lease pays in its last month, and the lease has no renewal option with a `rentFloor` (nor a stated-rent option: `fixed`, `percent_of_market`). Market is priced as the engine does, from the profile the space maps to; not reported under `interestAppraised` `fee_simple`. The pointer is the lease's `expirationDate`. If the lease floors renewal rent at the expiring rent, add `rentFloor`. |
| `sizing_amortization_missing` | error | `debt.sizing.minDSCR` is set with `dscrDebtService` `amortizing`, and neither `debt.sizing.dscrAmortizationMonths` nor `debt.amortizationMonths` is present. The pointer is `/debt/sizing/dscrAmortizationMonths`. JSON Schema cannot see across the two objects. |
| `rent_steps_unordered` | error | A `baseRent.schedule[]` step's `startDate` is not after the latest earlier step's `startDate` (steps must be in strictly ascending order; a repeated date is ambiguous). The pointer is each offending step's `startDate`. The ordering itself is stated in the rent-roll schema and data dictionary; JSON Schema cannot compare array items. |
| `rollover_value_range` | error | A `lease.rollover` number is out of range: `renewalProbabilityPercent` outside 0 to 100, `downtimeMonths` below 0, or `renewalRentPercentOfMarket` at or below 0. The pointer is the offending field. JSON Schema rejects the same values; the rule repeats them so a file read without a schema validator is still caught. |
| `rollover_vacate_conflict` | warning | A `lease.rollover` sets `vacate: true` together with `renewalProbabilityPercent` above 0 or any `renewalRentPercentOfMarket`. A vacating tenant has no renewal branch, so both are ignored. The pointer is the ignored field. |

A sized loan above the purchase price is not a lint rule, because finding it needs the computed loan. The engine reports it as the warning `sized_loan_above_price` (see `debt.sizing` in the data dictionary).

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
1. `rentRoll.leases[].status`
2. `rentRoll.leases[].options[].type`
3. `rentRoll.leases[].options[].rentBasis`
4. `rentRoll.leases[].landlordRights[].type`
5. `rentRoll.unitMix[].rentRestriction`
6. `expenses.items[].category`
7. `expenses.items[].amountUnit`
8. `expenses.capitalItems[].category`
9. `expenses.capitalItems[].amountUnit`
10. `marketAssumptions.leasingProfiles.<key>.marketRent.unit`
11. `marketAssumptions.leasingProfiles.<key>.escalation.type`
12. `marketAssumptions.leasingProfiles.<key>.reimbursementStructure`
13. `valuation.dcf.discountTiming`
14. `valuation.dcf.irrConvention`
15. `marketAssumptions.growthCompounding`
16. `valuation.dcf.periodConvention`
17. `valuation.dcf.terminalValue.method`
18. `valuation.dcf.terminalValue.noiBasis`
19. `valuation.directCap.noiBasis`
20. `valuation.directCap.adjustments[].type`
21. `debt.sizing.noiBasis`
22. `debt.sizing.valueBasis`
23. `debt.sizing.dscrDebtService`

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
| `area_order` | warning | `property.physical.netRentableAreaSF` exceeds `grossAreaSF`. Net rentable area is normally the smaller; the file stays valid. |
| `advice` | warning | `marketAssumptions` or `valuation` is omitted. The engine can still report what the remaining inputs support. |
