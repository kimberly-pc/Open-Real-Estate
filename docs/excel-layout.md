# ORE Excel Layout

`ore export-xlsx deal.ore` writes a workbook of **typed, named Excel tables**. The
table and column names below are a published contract: a shop wires its house model
to them once (structured references such as `ore_RentRoll[leasedSF]`, or a Power
Query), and every later deal file plugs in with no re-keying.

This is the data layer only. The workbook holds the deal's inputs exactly as the
file states them, plus the reference engine's results (read-only values, computed by
the engine, never by Excel formulas). If you want a workbook that recomputes the
deal in native formulas, that is the separate [ORE Workbook](../excel/README.md).
Design background: [llm-and-excel.md](design/llm-and-excel.md).

```bash
ore export-xlsx deal.ore                 # writes deal.xlsx
ore export-xlsx deal.ore -o model-in.xlsx
ore export-xlsx deal.ore --no-engine     # inputs only: no ore_Outputs, ore_AnnualCashFlows, ore_Warnings
npm run cli -- export-xlsx examples/multi-tenant-infill.ore    # from a checkout
```

The file must pass `ore validate`; otherwise the command exits 1 and writes nothing.

## Conventions

- **One sheet per table.** The sheet has the same name as its table (`ore_RentRoll`),
  and the table starts at `A1` with a frozen header row. Tables are on separate
  sheets so that adding rows never collides with a neighbour.
- **Names.** Every table is named `ore_<Name>`. A column is the field's path in the
  `.ore` file, camelCased with the dots removed: `tenant.name` becomes `tenantName`,
  `reimbursement.expenseCap.capPercent` becomes `reimbursementExpenseCapCapPercent`.
  The field names themselves carry units (`...SF`, `...Percent`, `...Months`); there
  is no separate units column, and no value is converted.
- **Types.** Numbers are numbers, true/false fields are Excel booleans, and dates are
  real Excel dates (formatted `yyyy-mm-dd`). Everything else is text. An absent field
  is an empty cell, never `0` or `""`.
- **One row per thing.** One row per lease, expense, leasing profile and so on.
  Child tables (`ore_RentSteps`, `ore_FreeRent`, `ore_Options`) repeat the parent
  `leaseId` in their first column so they join back to `ore_RentRoll`.
- **Lists of plain values** (`methods`, `excludedExpenses`, `excludeExpenseIds`) are
  joined into one text cell with `; `.
- **Empty tables.** Excel does not accept a table with no body row, so a table with
  no data in a given deal (no debt block, no free-rent periods) keeps its header and
  one blank row. Treat an all-blank row as "no rows". `ore_Meta` never has one. The Power Query snippet drops blank rows for you.
- **Duplicates are not merged.** If a file repeats an id, both rows are exported.
- **Extension fields** (keys starting `x-`) and the items listed under *Not exported*
  are left out. A conforming `.ore` file is never changed by an export.

## Stability

The layout has its own version, `1.0`, recorded in `ore_Meta` (`layoutVersion`). Within
a major version a table or column is never renamed, retyped or reordered; new columns
are only appended at the end of a table, and new tables are added after the existing
ones. A change that breaks a formula or query is a new major version. The layout
tracks the ORE format: a new field in the schema gets its column in the next minor
layout version. `node --test validator/export-xlsx.test.mjs` fails if an example
file carries a field that is neither exported nor listed as not exported, and if this
page and the code disagree.

## Tables

| Table | Rows | Always present |
|---|---|---|
| `ore_Meta` | key/value facts about the export | yes |
| `ore_Property` | the property | yes |
| `ore_Parcels` | parcels | yes |
| `ore_RentRoll` | leases | yes |
| `ore_RentSteps` | base-rent steps | yes |
| `ore_FreeRent` | free-rent periods | yes |
| `ore_Options` | lease options | yes |
| `ore_VacantSuites` | vacant suites | yes |
| `ore_Expenses` | operating expense items | yes |
| `ore_MarketAssumptions` | market assumptions (one row) | yes |
| `ore_LeasingProfiles` | leasing profiles by space type | yes |
| `ore_GrowthCurves` | steps of stepped growth curves | yes |
| `ore_Valuation` | valuation settings (one row) | yes |
| `ore_ValuationAdjustments` | direct-cap adjustments | yes |
| `ore_Debt` | loan terms (one row) | yes |
| `ore_Outputs` | engine results as path/value pairs | unless `--no-engine` |
| `ore_AnnualCashFlows` | engine annual cash flow | unless `--no-engine` |
| `ore_Warnings` | engine warnings | unless `--no-engine` |

### `ore_Meta`

| Column | Type | Meaning |
|---|---|---|
| `key` | text | one of the keys below |
| `value` | text | its value (blank when unknown) |

Keys, in order: `layoutVersion`, `formatVersion`, `engineVersion`, `sourceFile`,
`propertyName`, `rentRollAsOfDate`, `marketAssumptionsAsOfDate`,
`engineOutputsIncluded` (`yes` or `no`).

### `ore_Outputs`

One row per scalar engine result, as a `path` and a `value` (a number, or text for
labels such as `directCap.basis`). Paths are the field paths of `ore compute`
(`noi.year1NOI`, `dcf.indicatedValue`, `returns.unlevered.irrPercent`,
`concluded.value`). Arrays are not in this table (`ore_AnnualCashFlows` carries the
cash flow); results that do not exist for a deal (no debt means no levered returns)
are simply absent. Look values up by path, for example
`=XLOOKUP("noi.year1NOI", ore_Outputs[path], ore_Outputs[value])`.

### `ore_Warnings`

`code` and `message`, one row per engine warning (the same list `ore compute` prints).

### `ore_Property`

One row. The property block.

| Column | Type | Source |
|---|---|---|
| `name` | text | `name` |
| `propertyType` | text | `propertyType` |
| `propertySubtype` | text | `propertySubtype` |
| `tenancy` | text | `tenancy` |
| `description` | text | `description` |
| `addressStreet1` | text | `address.street1` |
| `addressStreet2` | text | `address.street2` |
| `addressCity` | text | `address.city` |
| `addressState` | text | `address.state` |
| `addressPostalCode` | text | `address.postalCode` |
| `addressCounty` | text | `address.county` |
| `addressCountry` | text | `address.country` |
| `locationLatitude` | number | `location.latitude` |
| `locationLongitude` | number | `location.longitude` |
| `locationMarket` | text | `location.market` |
| `locationSubmarket` | text | `location.submarket` |
| `siteAreaAcres` | number | `siteAreaAcres` |
| `physicalBuildingSF` | number | `physical.buildingSF` |
| `physicalUnitCount` | number | `physical.unitCount` |
| `physicalOfficeSF` | number | `physical.officeSF` |
| `physicalMezzanineSF` | number | `physical.mezzanineSF` |
| `physicalClearHeightFt` | number | `physical.clearHeightFt` |
| `physicalDockHighDoors` | number | `physical.dockHighDoors` |
| `physicalGradeLevelDoors` | number | `physical.gradeLevelDoors` |
| `physicalRailServed` | yes/no | `physical.railServed` |
| `physicalYearBuilt` | number | `physical.yearBuilt` |
| `physicalYearRenovated` | number | `physical.yearRenovated` |
| `physicalStories` | number | `physical.stories` |
| `physicalConstruction` | text | `physical.construction` |
| `physicalSprinkler` | text | `physical.sprinkler` |
| `physicalPowerAmps` | number | `physical.powerAmps` |
| `physicalPowerVolts` | text | `physical.powerVolts` |
| `physicalTruckCourtDepthFt` | number | `physical.truckCourtDepthFt` |
| `physicalTrailerParkingStalls` | number | `physical.trailerParkingStalls` |
| `physicalAutoParkingStalls` | number | `physical.autoParkingStalls` |
| `physicalCoverageRatio` | number | `physical.coverageRatio` |
| `physicalFencedYard` | yes/no | `physical.fencedYard` |
| `physicalYardAcres` | number | `physical.yardAcres` |
| `notes` | text | `notes` |

### `ore_Parcels`

One row per parcel (`property.parcels[]`).

| Column | Type | Source |
|---|---|---|
| `apn` | text | `apn` |
| `landAcres` | number | `landAcres` |
| `zoning` | text | `zoning` |

### `ore_RentRoll`

One row per lease (`rentRoll.leases[]`). Nested objects are flattened into prefixed columns.

| Column | Type | Source |
|---|---|---|
| `leaseId` | text | `leaseId` |
| `tenantName` | text | `tenant.name` |
| `tenantDba` | text | `tenant.dba` |
| `tenantParentCompany` | text | `tenant.parentCompany` |
| `tenantIndustry` | text | `tenant.industry` |
| `tenantCreditNotes` | text | `tenant.creditNotes` |
| `suite` | text | `suite` |
| `spaceType` | text | `spaceType` |
| `leasedSF` | number | `leasedSF` |
| `commencementDate` | date | `commencementDate` |
| `expirationDate` | date | `expirationDate` |
| `baseRentUnit` | text | `baseRent.unit` |
| `escalationType` | text | `escalation.type` |
| `escalationRate` | number | `escalation.rate` |
| `escalationAmount` | number | `escalation.amount` |
| `escalationFrequencyMonths` | number | `escalation.frequencyMonths` |
| `escalationCpiFloorPercent` | number | `escalation.cpiFloorPercent` |
| `escalationCpiCapPercent` | number | `escalation.cpiCapPercent` |
| `reimbursementStructure` | text | `reimbursement.structure` |
| `reimbursementProRataSharePercent` | number | `reimbursement.proRataSharePercent` |
| `reimbursementBaseYear` | number | `reimbursement.baseYear` |
| `reimbursementBaseYearExpenseAmount` | number | `reimbursement.baseYearExpenseAmount` |
| `reimbursementExpenseStopPerSF` | number | `reimbursement.expenseStopPerSF` |
| `reimbursementAdminFeePercent` | number | `reimbursement.adminFeePercent` |
| `reimbursementExcludedExpenses` | text | `reimbursement.excludedExpenses` |
| `reimbursementExpenseCapCapPercent` | number | `reimbursement.expenseCap.capPercent` |
| `reimbursementExpenseCapBasis` | text | `reimbursement.expenseCap.basis` |
| `reimbursementExpenseCapBaseYearControllableAmount` | number | `reimbursement.expenseCap.baseYearControllableAmount` |
| `reimbursementNotes` | text | `reimbursement.notes` |
| `tenantImprovementsAmountPerSF` | number | `tenantImprovements.amountPerSF` |
| `tenantImprovementsTotalAmount` | number | `tenantImprovements.totalAmount` |
| `tenantImprovementsFundingDate` | date | `tenantImprovements.fundingDate` |
| `leasingCommissionsAmountPerSF` | number | `leasingCommissions.amountPerSF` |
| `leasingCommissionsTotalAmount` | number | `leasingCommissions.totalAmount` |
| `leasingCommissionsPercentOfTotalRent` | number | `leasingCommissions.percentOfTotalRent` |
| `leasingCommissionsFundingDate` | date | `leasingCommissions.fundingDate` |
| `securityDepositAmount` | number | `securityDeposit.amount` |
| `securityDepositForm` | text | `securityDeposit.form` |
| `guarantor` | text | `guarantor` |
| `notes` | text | `notes` |

### `ore_RentSteps`

One row per base-rent step (`baseRent.schedule[]`). Join to ore_RentRoll on `leaseId`.

| Column | Type | Source |
|---|---|---|
| `leaseId` | text | parent lease `leaseId` |
| `baseRentUnit` | text | parent lease `baseRent.unit` |
| `startDate` | date | `startDate` |
| `amount` | number | `amount` |

### `ore_FreeRent`

One row per free-rent period (`freeRent[]`). Join on `leaseId`.

| Column | Type | Source |
|---|---|---|
| `leaseId` | text | parent lease `leaseId` |
| `startDate` | date | `startDate` |
| `endDate` | date | `endDate` |
| `percentAbated` | number | `percentAbated` |
| `abatesReimbursements` | yes/no | `abatesReimbursements` |

### `ore_Options`

One row per lease option (`options[]`). Join on `leaseId`.

| Column | Type | Source |
|---|---|---|
| `leaseId` | text | parent lease `leaseId` |
| `type` | text | `type` |
| `noticeMonths` | number | `noticeMonths` |
| `earliestExerciseDate` | date | `earliestExerciseDate` |
| `renewalTermMonths` | number | `renewalTermMonths` |
| `renewalCount` | number | `renewalCount` |
| `rentBasis` | text | `rentBasis` |
| `fixedRent` | number | `fixedRent` |
| `percentOfMarket` | number | `percentOfMarket` |
| `terminationFee` | number | `terminationFee` |
| `notes` | text | `notes` |

### `ore_VacantSuites`

One row per vacant suite (`rentRoll.vacantSuites[]`).

| Column | Type | Source |
|---|---|---|
| `suite` | text | `suite` |
| `sf` | number | `sf` |
| `spaceType` | text | `spaceType` |
| `notes` | text | `notes` |

### `ore_Expenses`

One row per operating expense item (`expenses.items[]`).

| Column | Type | Source |
|---|---|---|
| `expenseId` | text | `expenseId` |
| `name` | text | `name` |
| `category` | text | `category` |
| `amount` | number | `amount` |
| `amountUnit` | text | `amountUnit` |
| `percentOf` | text | `percentOf` |
| `recoverable` | yes/no | `recoverable` |
| `controllable` | yes/no | `controllable` |
| `belowTheLine` | yes/no | `belowTheLine` |
| `growthOverridePercent` | number | `growthOverridePercent` |
| `notes` | text | `notes` |

### `ore_MarketAssumptions`

One row. Growth rates that are flat numbers sit here; a series given as a stepped curve is blank here and listed in ore_GrowthCurves.

| Column | Type | Source |
|---|---|---|
| `asOfDate` | date | `asOfDate` |
| `growthMarketRent` | number | `growth.marketRent` |
| `growthExpenses` | number | `growth.expenses` |
| `growthCpi` | number | `growth.cpi` |
| `generalVacancyPercent` | number | `generalVacancyPercent` |
| `creditLossPercent` | number | `creditLossPercent` |
| `notes` | text | `notes` |

### `ore_LeasingProfiles`

One row per leasing profile (`marketAssumptions.leasingProfiles`, keyed by space type; the key is the `key` column).

| Column | Type | Source |
|---|---|---|
| `key` | text | the profile key |
| `marketRentAmount` | number | `marketRent.amount` |
| `marketRentUnit` | text | `marketRent.unit` |
| `termMonths` | number | `termMonths` |
| `escalationType` | text | `escalation.type` |
| `escalationRate` | number | `escalation.rate` |
| `escalationAmount` | number | `escalation.amount` |
| `escalationFrequencyMonths` | number | `escalation.frequencyMonths` |
| `escalationCpiFloorPercent` | number | `escalation.cpiFloorPercent` |
| `escalationCpiCapPercent` | number | `escalation.cpiCapPercent` |
| `reimbursementStructure` | text | `reimbursementStructure` |
| `downtimeMonths` | number | `downtimeMonths` |
| `renewalProbabilityPercent` | number | `renewalProbabilityPercent` |
| `newTenantTiPerSF` | number | `newTenant.tiPerSF` |
| `newTenantLcPercentOfRent` | number | `newTenant.lcPercentOfRent` |
| `newTenantFreeRentMonths` | number | `newTenant.freeRentMonths` |
| `renewalTiPerSF` | number | `renewal.tiPerSF` |
| `renewalLcPercentOfRent` | number | `renewal.lcPercentOfRent` |
| `renewalFreeRentMonths` | number | `renewal.freeRentMonths` |
| `renewalRentPercentOfMarket` | number | `renewalRentPercentOfMarket` |
| `rolloverProfile` | text | `rolloverProfile` |
| `notes` | text | `notes` |

### `ore_GrowthCurves`

One row per step of a stepped growth curve (`marketAssumptions.growth.<series>[]`). `series` is marketRent, expenses or cpi.

| Column | Type | Source |
|---|---|---|
| `series` | text | the growth series |
| `fromYear` | number | `fromYear` |
| `annualPercent` | number | `annualPercent` |

### `ore_Valuation`

One row. Valuation settings and the producer-stated reconciliation, flattened (`methods` and `excludeExpenseIds` are joined with `; `).

| Column | Type | Source |
|---|---|---|
| `analysisStartDate` | date | `analysisStartDate` |
| `valueDate` | date | `valueDate` |
| `interestAppraised` | text | `interestAppraised` |
| `valuePremise` | text | `valuePremise` |
| `purpose` | text | `purpose` |
| `methods` | text | `methods` |
| `purchasePrice` | number | `purchasePrice` |
| `acquisitionCostsPercent` | number | `acquisitionCostsPercent` |
| `dcfHoldPeriodYears` | number | `dcf.holdPeriodYears` |
| `dcfHoldPeriodMonths` | number | `dcf.holdPeriodMonths` |
| `dcfDiscountRatePercent` | number | `dcf.discountRatePercent` |
| `dcfReversionDiscountRatePercent` | number | `dcf.reversionDiscountRatePercent` |
| `dcfDiscountTiming` | text | `dcf.discountTiming` |
| `dcfPeriodConvention` | text | `dcf.periodConvention` |
| `dcfTerminalValueMethod` | text | `dcf.terminalValue.method` |
| `dcfTerminalValueCapRatePercent` | number | `dcf.terminalValue.capRatePercent` |
| `dcfTerminalValueNoiBasis` | text | `dcf.terminalValue.noiBasis` |
| `dcfTerminalValueDeductBelowTheLineItems` | yes/no | `dcf.terminalValue.deductBelowTheLineItems` |
| `dcfTerminalValueExitPricePerSF` | number | `dcf.terminalValue.exitPricePerSF` |
| `dcfTerminalValueFixedValue` | number | `dcf.terminalValue.fixedValue` |
| `dcfTerminalValueAnnualAppreciationPercent` | number | `dcf.terminalValue.annualAppreciationPercent` |
| `dcfTerminalValueSellingCostsPercent` | number | `dcf.terminalValue.sellingCostsPercent` |
| `dcfTerminalValueDeductUnfundedObligations` | yes/no | `dcf.terminalValue.deductUnfundedObligations` |
| `directCapCapRatePercent` | number | `directCap.capRatePercent` |
| `directCapNoiBasis` | text | `directCap.noiBasis` |
| `directCapCustomNOI` | number | `directCap.customNOI` |
| `directCapApplyGeneralVacancy` | yes/no | `directCap.applyGeneralVacancy` |
| `directCapDeductBelowTheLineItems` | yes/no | `directCap.deductBelowTheLineItems` |
| `directCapExcludeExpenseIds` | text | `directCap.excludeExpenseIds` |
| `directCapNearTermAdjustmentsPeriodMonths` | number | `directCap.nearTermAdjustments.periodMonths` |
| `directCapNearTermAdjustmentsIncludeDowntimeLostRent` | yes/no | `directCap.nearTermAdjustments.includeDowntimeLostRent` |
| `directCapNearTermAdjustmentsIncludeFreeRent` | yes/no | `directCap.nearTermAdjustments.includeFreeRent` |
| `directCapNearTermAdjustmentsIncludeTI` | yes/no | `directCap.nearTermAdjustments.includeTI` |
| `directCapNearTermAdjustmentsIncludeLC` | yes/no | `directCap.nearTermAdjustments.includeLC` |
| `directCapNearTermAdjustmentsDiscountRatePercent` | number | `directCap.nearTermAdjustments.discountRatePercent` |
| `directCapMarkToMarketDiscountRatePercent` | number | `directCap.markToMarket.discountRatePercent` |
| `salesComparisonUnitBasis` | text | `salesComparison.unitBasis` |
| `salesComparisonConcludedValuePerUnit` | number | `salesComparison.concludedValuePerUnit` |
| `salesComparisonIndicatedValue` | number | `salesComparison.indicatedValue` |
| `costApproachIndicatedValue` | number | `costApproach.indicatedValue` |
| `reconciliationConcludedValue` | number | `reconciliation.concludedValue` |
| `reconciliationConcludedValuePerSF` | number | `reconciliation.concludedValuePerSF` |
| `reconciliationPrimaryMethod` | text | `reconciliation.primaryMethod` |
| `reconciliationExposureTimeMonths` | number | `reconciliation.exposureTimeMonths` |
| `reconciliationMarketingTimeMonths` | number | `reconciliation.marketingTimeMonths` |
| `taxReassessmentEffectiveTaxRatePercent` | number | `taxReassessment.effectiveTaxRatePercent` |
| `taxReassessmentReassessOnAcquisition` | yes/no | `taxReassessment.reassessOnAcquisition` |
| `taxReassessmentReassessAtReversion` | yes/no | `taxReassessment.reassessAtReversion` |
| `taxReassessmentExpenseId` | text | `taxReassessment.expenseId` |
| `notes` | text | `notes` |

### `ore_ValuationAdjustments`

One row per direct-cap adjustment (`valuation.directCap.adjustments[]`).

| Column | Type | Source |
|---|---|---|
| `name` | text | `name` |
| `type` | text | `type` |
| `amount` | number | `amount` |
| `category` | text | `category` |
| `notes` | text | `notes` |

### `ore_Debt`

One row. Simple loan terms; blank row when the deal has no debt block.

| Column | Type | Source |
|---|---|---|
| `loanAmount` | number | `loanAmount` |
| `ltvPercent` | number | `ltvPercent` |
| `interestRatePercent` | number | `interestRatePercent` |
| `rateType` | text | `rateType` |
| `termMonths` | number | `termMonths` |
| `amortizationMonths` | number | `amortizationMonths` |
| `interestOnlyMonths` | number | `interestOnlyMonths` |
| `originationFeePercent` | number | `originationFeePercent` |
| `fundingDate` | date | `fundingDate` |
| `notes` | text | `notes` |

### `ore_AnnualCashFlows`

Engine output, one row per analysis year (`cashFlows.annual[]` from `ore compute`). Absent with `--no-engine`.

| Column | Type | Source |
|---|---|---|
| `year` | number | `year` |
| `months` | number | `months` |
| `scheduledBaseRent` | number | `scheduledBaseRent` |
| `freeRent` | number | `freeRent` |
| `absorptionVacancy` | number | `absorptionVacancy` |
| `expenseRecoveries` | number | `expenseRecoveries` |
| `generalVacancy` | number | `generalVacancy` |
| `creditLoss` | number | `creditLoss` |
| `effectiveGrossRevenue` | number | `effectiveGrossRevenue` |
| `operatingExpenses` | number | `operatingExpenses` |
| `managementFee` | number | `managementFee` |
| `noi` | number | `noi` |
| `belowTheLine` | number | `belowTheLine` |
| `tiCosts` | number | `tiCosts` |
| `lcCosts` | number | `lcCosts` |
| `cashFlow` | number | `cashFlow` |
| `yieldOnCostPercent` | number | `yieldOnCostPercent` |
| `marketYieldOnCostPercent` | number | `marketYieldOnCostPercent` |

## Not exported

Use `ore tape deal.ore` (every value, lossless) for these:

- `provenance` (generator, source documents, contacts, confidentiality).
- Sales-comparison comparables and the cost approach's land, improvement and
  depreciation detail (only the indicated values are in `ore_Valuation`).
- The free-text `notes` of `expenses`, `rentRoll` and of the valuation sub-blocks
  other than the ones listed as columns above.
- `$schema`, and any `x-` extension field.

## Power Query

Two snippets in [`excel/power-query/`](../excel/power-query/):

- [`ore-tables.pq`](../excel/power-query/ore-tables.pq): a function that reads one
  layout table from every exported workbook in a folder and stacks them, with a
  `dealFile` column. `ORE("ore_RentRoll")` returns the rent roll of every deal in the
  folder, which is the portfolio view without any copy and paste.
- [`ore-json.pq`](../excel/power-query/ore-json.pq): the zero-install path. It reads a
  `.ore` file directly (it is JSON) and returns Property, Leases and Expenses tables
  with the core columns under their layout names. No export step and no ORE tooling.

To use either: Data > Get Data > From Other Sources > Blank Query > Advanced Editor,
paste the file, name the query (`ORE` or `OREFile`), and set the folder path or file
path as the comments say.
