// The ORE Excel Layout: the stable table and column contract used by `ore export-xlsx`.
//
// Documented for humans in docs/excel-layout.md. Everything here is a contract:
// a table or column is never renamed or retyped within a layout major version
// (LAYOUT_VERSION); new columns are only appended at the end of a table.
//
// Column spec strings are "path" or "path|type":
//   path  dotted path inside the row object; the column name is the path in
//         camelCase with the dots removed (tenant.name -> tenantName).
//   type  t text (default), n number, d date (ISO text in the file, a real Excel
//         date in the workbook), b boolean.
// A child table's first columns are "^path" and repeat the parent row's value
// (so a step row carries its leaseId).

export const LAYOUT_VERSION = "1.0";

// base grammar: segments joined by ">" walk deal -> parent row -> child rows.
//   "a.b[]"  an array of rows     "a.b{}"  a map of rows (key becomes column "key")
//   "a.b"    one object (one row; no row at all when absent)
export const TABLES = [
  { name: "ore_Property", base: "property", cols: [
    "name", "propertyType", "propertySubtype", "tenancy", "description",
    "address.street1", "address.street2", "address.city", "address.state", "address.postalCode",
    "address.county", "address.country", "location.latitude|n", "location.longitude|n",
    "location.market", "location.submarket", "siteAreaAcres|n",
    "physical.buildingSF|n", "physical.unitCount|n", "physical.officeSF|n", "physical.mezzanineSF|n",
    "physical.clearHeightFt|n", "physical.dockHighDoors|n", "physical.gradeLevelDoors|n",
    "physical.railServed|b", "physical.yearBuilt|n", "physical.yearRenovated|n", "physical.stories|n",
    "physical.construction", "physical.sprinkler", "physical.powerAmps|n", "physical.powerVolts",
    "physical.truckCourtDepthFt|n", "physical.trailerParkingStalls|n", "physical.autoParkingStalls|n",
    "physical.coverageRatio|n", "physical.fencedYard|b", "physical.yardAcres|n", "notes",
  ] },
  { name: "ore_Parcels", base: "property.parcels[]", cols: ["apn", "landAcres|n", "zoning"] },
  { name: "ore_RentRoll", base: "rentRoll.leases[]", cols: [
    "leaseId", "tenant.name", "tenant.dba", "tenant.parentCompany", "tenant.industry", "tenant.creditNotes",
    "suite", "spaceType", "leasedSF|n", "commencementDate|d", "expirationDate|d", "baseRent.unit",
    "escalation.type", "escalation.rate|n", "escalation.amount|n", "escalation.frequencyMonths|n",
    "escalation.cpiFloorPercent|n", "escalation.cpiCapPercent|n",
    "reimbursement.structure", "reimbursement.proRataSharePercent|n", "reimbursement.baseYear|n",
    "reimbursement.baseYearExpenseAmount|n", "reimbursement.expenseStopPerSF|n",
    "reimbursement.adminFeePercent|n", "reimbursement.excludedExpenses",
    "reimbursement.expenseCap.capPercent|n", "reimbursement.expenseCap.basis",
    "reimbursement.expenseCap.baseYearControllableAmount|n", "reimbursement.notes",
    "tenantImprovements.amountPerSF|n", "tenantImprovements.totalAmount|n", "tenantImprovements.fundingDate|d",
    "leasingCommissions.amountPerSF|n", "leasingCommissions.totalAmount|n",
    "leasingCommissions.percentOfTotalRent|n", "leasingCommissions.fundingDate|d",
    "securityDeposit.amount|n", "securityDeposit.form", "guarantor", "notes",
  ] },
  { name: "ore_RentSteps", base: "rentRoll.leases[] > baseRent.schedule[]", cols: [
    "^leaseId", "^baseRent.unit", "startDate|d", "amount|n",
  ] },
  { name: "ore_FreeRent", base: "rentRoll.leases[] > freeRent[]", cols: [
    "^leaseId", "startDate|d", "endDate|d", "percentAbated|n", "abatesReimbursements|b",
  ] },
  { name: "ore_Options", base: "rentRoll.leases[] > options[]", cols: [
    "^leaseId", "type", "noticeMonths|n", "earliestExerciseDate|d", "renewalTermMonths|n", "renewalCount|n",
    "rentBasis", "fixedRent|n", "percentOfMarket|n", "terminationFee|n", "notes",
  ] },
  { name: "ore_VacantSuites", base: "rentRoll.vacantSuites[]", cols: ["suite", "sf|n", "spaceType", "notes"] },
  { name: "ore_Expenses", base: "expenses.items[]", cols: [
    "expenseId", "name", "category", "amount|n", "amountUnit", "percentOf", "recoverable|b", "controllable|b",
    "belowTheLine|b", "growthOverridePercent|n", "notes",
  ] },
  { name: "ore_MarketAssumptions", base: "marketAssumptions", cols: [
    "asOfDate|d", "growth.marketRent|n", "growth.expenses|n", "growth.cpi|n",
    "generalVacancyPercent|n", "creditLossPercent|n", "notes",
  ] },
  { name: "ore_LeasingProfiles", base: "marketAssumptions.leasingProfiles{}", cols: [
    "key", "marketRent.amount|n", "marketRent.unit", "termMonths|n", "escalation.type", "escalation.rate|n",
    "escalation.amount|n", "escalation.frequencyMonths|n", "escalation.cpiFloorPercent|n",
    "escalation.cpiCapPercent|n", "reimbursementStructure", "downtimeMonths|n", "renewalProbabilityPercent|n",
    "newTenant.tiPerSF|n", "newTenant.lcPercentOfRent|n", "newTenant.freeRentMonths|n",
    "renewal.tiPerSF|n", "renewal.lcPercentOfRent|n", "renewal.freeRentMonths|n",
    "renewalRentPercentOfMarket|n", "rolloverProfile", "notes",
  ] },
  { name: "ore_Valuation", base: "valuation", cols: [
    "analysisStartDate|d", "valueDate|d", "interestAppraised", "valuePremise", "purpose", "methods",
    "purchasePrice|n", "acquisitionCostsPercent|n",
    "dcf.holdPeriodYears|n", "dcf.holdPeriodMonths|n", "dcf.discountRatePercent|n",
    "dcf.reversionDiscountRatePercent|n", "dcf.discountTiming", "dcf.periodConvention",
    "dcf.terminalValue.method", "dcf.terminalValue.capRatePercent|n", "dcf.terminalValue.noiBasis",
    "dcf.terminalValue.deductBelowTheLineItems|b", "dcf.terminalValue.exitPricePerSF|n",
    "dcf.terminalValue.fixedValue|n", "dcf.terminalValue.annualAppreciationPercent|n",
    "dcf.terminalValue.sellingCostsPercent|n", "dcf.terminalValue.deductUnfundedObligations|b",
    "directCap.capRatePercent|n", "directCap.noiBasis", "directCap.customNOI|n",
    "directCap.applyGeneralVacancy|b", "directCap.deductBelowTheLineItems|b", "directCap.excludeExpenseIds",
    "directCap.nearTermAdjustments.periodMonths|n", "directCap.nearTermAdjustments.includeDowntimeLostRent|b",
    "directCap.nearTermAdjustments.includeFreeRent|b", "directCap.nearTermAdjustments.includeTI|b",
    "directCap.nearTermAdjustments.includeLC|b", "directCap.nearTermAdjustments.discountRatePercent|n",
    "directCap.markToMarket.discountRatePercent|n",
    "salesComparison.unitBasis", "salesComparison.concludedValuePerUnit|n", "salesComparison.indicatedValue|n",
    "costApproach.indicatedValue|n",
    "reconciliation.concludedValue|n", "reconciliation.concludedValuePerSF|n", "reconciliation.primaryMethod",
    "reconciliation.exposureTimeMonths|n", "reconciliation.marketingTimeMonths|n",
    "taxReassessment.effectiveTaxRatePercent|n", "taxReassessment.reassessOnAcquisition|b",
    "taxReassessment.reassessAtReversion|b", "taxReassessment.expenseId", "notes",
  ] },
  { name: "ore_ValuationAdjustments", base: "valuation > directCap.adjustments[]", cols: [
    "name", "type", "amount|n", "category", "notes",
  ] },
  { name: "ore_Debt", base: "debt", cols: [
    "loanAmount|n", "ltvPercent|n", "interestRatePercent|n", "rateType", "termMonths|n",
    "amortizationMonths|n", "interestOnlyMonths|n", "originationFeePercent|n", "fundingDate|d", "notes",
  ] },
];

// A growth series that is a stepped curve (an array) instead of a flat rate: one row per
// step, in ore_GrowthCurves. The flat rate columns in ore_MarketAssumptions stay blank for it.
export const GROWTH_CURVES = {
  name: "ore_GrowthCurves",
  base: "marketAssumptions.growth",
  series: ["marketRent", "expenses", "cpi"],
  cols: ["series", "fromYear|n", "annualPercent|n"],
};

// Leaf paths the layout deliberately does not carry as columns (use `ore tape` for these).
// Matched as prefixes of the normalised path (array indexes become [] and leasing-profile keys *).
export const NOT_EXPORTED = [
  "$schema", "formatVersion",
  "provenance",
  "valuation.salesComparison.comparables", "valuation.salesComparison.notes",
  "valuation.costApproach.landValue", "valuation.costApproach.improvements",
  "valuation.costApproach.depreciation", "valuation.costApproach.notes",
  "valuation.dcf.notes", "valuation.directCap.notes",
  "valuation.directCap.markToMarket.notes", "valuation.directCap.nearTermAdjustments.notes",
  "valuation.taxReassessment.notes", "valuation.reconciliation.notes", "valuation.notes",
  "valuation.directCap.adjustments", // exported as ore_ValuationAdjustments (own base)
  "valuation.dcf.terminalValue.notes",
  "rentRoll.asOfDate", // carried in ore_Meta as rentRollAsOfDate
  "expenses.notes", "rentRoll.notes",
];

// Engine tables (computed, not producer-stated).
export const ANNUAL_COLUMNS = [
  "year|n", "months|n", "scheduledBaseRent|n", "freeRent|n", "absorptionVacancy|n", "expenseRecoveries|n",
  "generalVacancy|n", "creditLoss|n", "effectiveGrossRevenue|n", "operatingExpenses|n", "managementFee|n",
  "noi|n", "belowTheLine|n", "tiCosts|n", "lcCosts|n", "cashFlow|n", "yieldOnCostPercent|n",
  "marketYieldOnCostPercent|n",
];
