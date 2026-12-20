export type RentUnit = "per_sf_per_month" | "per_sf_per_year" | "total_per_month" | "total_per_year";
export type ReimbursementStructure = "nnn" | "nn" | "mg" | "gross";
export type GrowthCurve = number | {
    fromYear: number;
    annualPercent: number;
}[];
export interface OreFile {
    $schema?: string;
    formatVersion: string;
    property: Property;
    rentRoll: RentRoll;
    expenses?: Expenses;
    marketAssumptions?: MarketAssumptions;
    valuation?: Valuation;
    debt?: Debt;
    provenance?: unknown;
}
export interface Property {
    name: string;
    propertyType: string;
    propertySubtype?: string;
    tenancy?: "single" | "multi";
    description?: string;
    address: {
        street1: string;
        city: string;
        state: string;
        postalCode: string;
        county?: string;
        country?: string;
    };
    location?: {
        latitude?: number;
        longitude?: number;
        market?: string;
        submarket?: string;
    };
    parcels?: {
        apn: string;
        landAcres?: number;
        zoning?: string;
    }[];
    siteAreaAcres?: number;
    physical: {
        buildingSF: number;
        unitCount?: number;
        grossAreaSF?: number;
        netRentableAreaSF?: number;
        measurementStandard?: string;
        officeSF?: number;
        clearHeightFt?: number;
        dockHighDoors?: number;
        gradeLevelDoors?: number;
        yearBuilt?: number;
        yearRenovated?: number;
        coverageRatio?: number;
        [k: string]: unknown;
    };
    buildings?: Building[];
    /** Recovery pools: named expense groups with their own denominator (areaSF). N8, #130. */
    recoveryPools?: RecoveryPool[];
    notes?: string;
}
export interface RecoveryPool {
    poolId: string;
    /** Denominator of the pool's pro-rata shares, in square feet. */
    areaSF: number;
    /** property.parcels[].apn values the pool covers. */
    parcels?: string[];
    /** property.buildings[].buildingId values the pool covers. */
    buildings?: string[];
    notes?: string;
}
export interface Building {
    buildingId: string;
    name: string;
    buildingSF?: number;
    unitCount?: number;
    yearBuilt?: number;
    yearRenovated?: number;
    parcelApn?: string;
    address?: {
        street1?: string;
        street2?: string;
        city?: string;
        state?: string;
        postalCode?: string;
        county?: string;
        country?: string;
    };
    notes?: string;
}
export interface RentRoll {
    asOfDate: string;
    leases?: Lease[];
    unitMix?: UnitType[];
    vacantSuites?: VacantSuite[];
    otherIncome?: OtherIncomeSection;
    notes?: string;
}
export interface OtherIncomeSection {
    items: OtherIncome[];
    notes?: string;
}
export type OtherIncomeCategory = "laundry" | "parking" | "storage" | "fee" | "pass_through" | "other";
export interface OtherIncome {
    category: OtherIncomeCategory;
    amount: number;
    amountUnit: "total_per_year" | "total_per_month";
    growth?: number;
    endsOn?: string;
    subjectToGeneralVacancy?: boolean;
    notes?: string;
}
export interface LeasePremises {
    buildingId?: string;
    suite: string;
    leasedSF: number;
    spaceType?: string;
    notes?: string;
}
export interface UnitType {
    unitTypeId: string;
    name: string;
    bedrooms?: number;
    bathrooms?: number;
    unitCount: number;
    averageUnitSF?: number;
    occupiedUnits: number;
    inPlaceRentPerUnitPerMonth: number;
    marketRentPerUnitPerMonth: number;
    rentRestriction?: "market" | "affordable" | "rent_controlled" | "other";
    notes?: string;
}
/** Per-lease override of the leasing profile, for this lease's first rollover only. */
export interface LeaseRollover {
    vacate?: boolean;
    renewalProbabilityPercent?: number;
    downtimeMonths?: number;
    renewalRentPercentOfMarket?: number;
    notes?: string;
}
export interface Lease {
    leaseId: string;
    tenant: {
        name: string;
        dba?: string;
        parentCompany?: string;
        industry?: string;
        creditNotes?: string;
    };
    buildingId?: string;
    suite?: string;
    spaceType?: string;
    /** Reporting only; default "executed". Every lease is computed as written. */
    status?: "executed" | "out_for_signature" | "in_negotiation" | "speculative";
    leasedSF?: number;
    premises?: LeasePremises[];
    commencementDate: string;
    expirationDate: string;
    baseRent: {
        unit: RentUnit;
        schedule: {
            startDate: string;
            amount: number;
        }[];
    };
    escalation?: Escalation;
    reimbursement: Reimbursement;
    freeRent?: {
        startDate: string;
        endDate: string;
        percentAbated?: number;
        abatesReimbursements?: boolean;
        creditedAtClosing?: boolean;
    }[];
    tenantImprovements?: {
        amountPerSF?: number;
        totalAmount?: number;
        fundingDate?: string;
        creditedAtClosing?: boolean;
    };
    leasingCommissions?: {
        amountPerSF?: number;
        totalAmount?: number;
        percentOfTotalRent?: number;
        fundingDate?: string;
        creditedAtClosing?: boolean;
    };
    options?: {
        type: string;
        noticeDaysMin?: number;
        noticeDaysMax?: number;
        [k: string]: unknown;
    }[];
    landlordRights?: LandlordRight[];
    rollover?: LeaseRollover;
    securityDeposit?: {
        amount: number;
        form?: string;
    };
    guarantor?: string;
    /** Disclosure only: outside area (yard, parking, storage) attached to the premises and not in leasedSF. */
    outdoorAreaSF?: number;
    sublease?: Sublease;
    /** Leave this lease's rent and recoveries out of the base the general-vacancy allowance is charged on. */
    excludeFromGeneralVacancy?: boolean;
    notes?: string;
}
/** A landlord-held right. Disclosure plus a terminable-SF schedule; no valuation figure uses it. */
export interface LandlordRight {
    type: "termination_redevelopment" | "termination_other" | "relocation";
    noticeDays?: number;
    earliestExerciseDate?: string;
    terminationFee?: number;
    landlordPaysCosts?: boolean;
    notes?: string;
}
/** Disclosure only: the prime lease still drives every cash flow. */
export interface Sublease {
    subtenant: {
        name: string;
        industry?: string;
        description?: string;
    };
    sf?: number;
    primeTenantRemainsObligated?: boolean;
    expirationDate?: string;
    rentKnown?: boolean;
    notes?: string;
}
export interface Escalation {
    type: "fixed_percent" | "fixed_amount" | "cpi" | "none";
    rate?: number;
    amount?: number;
    frequencyMonths?: number;
    cpiFloorPercent?: number;
    cpiCapPercent?: number;
}
export interface Reimbursement {
    structure: ReimbursementStructure;
    proRataSharePercent?: number;
    /** Per-pool pro-rata shares in percent, keyed by property.recoveryPools[].poolId. */
    shares?: Record<string, number>;
    baseYear?: number;
    baseYearExpenseAmount?: number;
    baseYearExpenseIds?: string[];
    expenseStopPerSF?: number;
    adminFeePercent?: number;
    excludedExpenses?: string[];
    expenseCap?: ExpenseCap;
    /** Gross-up occupancy for this lease, percent (0 = none); overrides expenses.grossUpOccupancyPercent. */
    grossUpOccupancyPercent?: number;
    notes?: string;
}
export interface ExpenseCap {
    capPercent: number;
    basis?: "non_cumulative" | "cumulative" | "cumulative_compounded";
    baseYearControllableAmount?: number;
    /** expenseIds this lease's cap does not apply to: they pass through uncapped, as if non-controllable. */
    excludedExpenseIds?: string[];
}
export interface VacantSuite {
    buildingId?: string;
    suite?: string;
    sf: number;
    spaceType?: string;
    notes?: string;
}
export interface Expenses {
    items: ExpenseItem[];
    /** Building default gross-up occupancy, percent; applies to variable recoverable items in NNN/NN recoveries. */
    grossUpOccupancyPercent?: number;
    capitalItems?: CapitalItem[];
    notes?: string;
}
export type CapitalItemCategory = "roof" | "hvac" | "exterior" | "interior_renovation" | "structural" | "sitework" | "seismic" | "tenant_base_building" | "other";
export type CapitalItemAmountUnit = "total" | "per_sf" | "per_unit";
export interface CapitalItem {
    itemId: string;
    name: string;
    category?: CapitalItemCategory;
    startMonth?: number;
    endMonth?: number;
    date?: string;
    amount: number;
    amountUnit?: CapitalItemAmountUnit;
    escalate?: boolean;
    /** Spread the amount straight-line over this many years as an operating expense instead of a below-NOI outlay. */
    amortizationYears?: number;
    /** With amortizationYears: tenants reimburse the amortized charge through their recovery structure. Default false. */
    recoverable?: boolean;
    notes?: string;
}
export interface ExpenseItem {
    expenseId: string;
    name: string;
    category?: string;
    amount: number;
    amountUnit: "total_per_year" | "per_sf_per_year" | "per_unit_per_year" | "percent_of_egr";
    /** Fee base for a percent item; default "egr". Only valid with amountUnit "percent_of_egr". */
    percentOf?: "egr" | "scheduled_rent" | "scheduled_total";
    recoverable: boolean;
    /** property.recoveryPools[].poolId: the pool whose shares recover this item. Absent: the lease's proRataSharePercent. */
    poolId?: string;
    controllable?: boolean;
    /** Varies with occupancy: eligible for the gross-up provision (recoveries only). Default false. */
    variable?: boolean;
    belowTheLine?: boolean;
    growthOverridePercent?: number;
    /** Calendar month (1-12) this item's growth steps in; overrides marketAssumptions.growth.stepMonth. */
    growthStepMonth?: number;
    notes?: string;
}
export interface UnitMixAssumptions {
    lossToLeaseBurnOffMonths?: number;
    concessionsPercent?: number;
    nonRevenueUnitsPercent?: number;
    annualTurnoverPercent?: number;
    turnCostPerUnit?: number;
}
export interface MarketAssumptions {
    asOfDate?: string;
    growth: {
        marketRent: GrowthCurve;
        expenses: GrowthCurve;
        cpi?: GrowthCurve;
        stepMonth?: number;
    };
    growthCompounding?: "annual_anniversary" | "monthly";
    generalVacancyPercent?: number;
    creditLossPercent?: number;
    leasingProfiles?: Record<string, LeasingProfile>;
    unitMixAssumptions?: UnitMixAssumptions;
    notes?: string;
}
export interface LeasingProfile {
    marketRent: {
        amount: number;
        unit: "per_sf_per_month" | "per_sf_per_year";
    };
    termMonths: number;
    escalation?: Escalation;
    reimbursementStructure?: ReimbursementStructure;
    baseYearExpenseIds?: string[];
    downtimeMonths: number;
    renewalProbabilityPercent: number;
    newTenant?: LeasingCosts;
    renewal?: LeasingCosts;
    renewalRentPercentOfMarket?: number;
    rolloverProfile?: string;
    notes?: string;
}
export interface LeasingCosts {
    tiPerSF?: number;
    lcPercentOfRent?: number;
    freeRentMonths?: number;
}
export interface Valuation {
    analysisStartDate: string;
    valueDate?: string;
    interestAppraised?: "fee_simple" | "leased_fee" | "leasehold";
    valuePremise?: string;
    purpose?: string;
    methods: ("dcf" | "direct_cap" | "sales_comparison" | "cost")[];
    purchasePrice?: number;
    acquisitionCostsPercent?: number;
    dcf?: Dcf;
    directCap?: DirectCap;
    salesComparison?: unknown;
    costApproach?: unknown;
    reconciliation?: {
        concludedValue: number;
        concludedValuePerSF?: number;
        primaryMethod?: string;
        notes?: string;
    };
    taxReassessment?: TaxReassessment;
    notes?: string;
}
export interface TaxReassessment {
    effectiveTaxRatePercent?: number;
    reassessOnAcquisition?: boolean;
    reassessAtReversion?: boolean;
    expenseId?: string;
}
export interface Dcf {
    holdPeriodYears?: number;
    holdPeriodMonths?: number;
    discountRatePercent: number;
    reversionDiscountRatePercent?: number;
    discountTiming?: "monthly" | "annual";
    periodConvention?: "end" | "mid";
    irrConvention?: "monthly_compounded" | "annual_cash_flows";
    terminalValue: TerminalValue;
    notes?: string;
}
export interface TerminalValue {
    method: "direct_cap" | "exit_price_psf" | "fixed_value" | "grown_purchase_price";
    capRatePercent?: number;
    noiBasis?: "forward_year" | "trailing_year" | "stabilized_at_market";
    deductBelowTheLineItems?: boolean;
    exitPricePerSF?: number;
    fixedValue?: number;
    annualAppreciationPercent?: number;
    sellingCostsPercent?: number;
    deductUnfundedObligations?: boolean;
    notes?: string;
}
export interface DirectCap {
    capRatePercent: number;
    noiBasis: "year1" | "in_place" | "stabilized_at_market" | "trailing12" | "custom";
    customNOI?: number;
    applyGeneralVacancy?: boolean;
    deductBelowTheLineItems?: boolean;
    excludeExpenseIds?: string[];
    nearTermAdjustments?: {
        periodMonths: number;
        includeDowntimeLostRent?: boolean;
        includeFreeRent?: boolean;
        includeTI?: boolean;
        includeLC?: boolean;
        discountRatePercent?: number;
        notes?: string;
    };
    markToMarket?: {
        discountRatePercent: number;
        notes?: string;
    };
    adjustments?: {
        name: string;
        type: "deduction" | "addition";
        amount: number;
        category?: string;
        notes?: string;
    }[];
    notes?: string;
}
export interface DebtSizing {
    noiBasis: "year1" | "stabilized_at_market";
    maxLTVPercent?: number;
    valueBasis?: "purchase_price" | "concluded_value";
    minDSCR?: number;
    dscrDebtService?: "interest_only" | "amortizing";
    dscrRatePercent?: number;
    dscrAmortizationMonths?: number;
    minDebtYieldPercent?: number;
    notes?: string;
}
export interface Debt {
    loanAmount?: number;
    sizing?: DebtSizing;
    ltvPercent?: number;
    interestRatePercent: number;
    rateType?: "fixed";
    termMonths: number;
    amortizationMonths?: number;
    interestOnlyMonths?: number;
    originationFeePercent?: number;
    fundingDate?: string;
    notes?: string;
}
export interface Warning {
    code: string;
    message: string;
}
/**
 * One `lint()` result. `severity: "error"` means the file is invalid.
 * `severity: "warning"` names a default or fallback that still produced a result.
 * Rule ids and paths are specified in `spec/validation.md`.
 */
export interface LintProblem extends Warning {
    severity: "error" | "warning";
    /** JSON Pointer (RFC 6901) to the offending value, when the issue has a location. */
    path?: string;
}
