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
    leases: Lease[];
    vacantSuites?: VacantSuite[];
    notes?: string;
}
export interface LeasePremises {
    buildingId?: string;
    suite: string;
    leasedSF: number;
    spaceType?: string;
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
    }[];
    tenantImprovements?: {
        amountPerSF?: number;
        totalAmount?: number;
        fundingDate?: string;
    };
    leasingCommissions?: {
        amountPerSF?: number;
        totalAmount?: number;
        percentOfTotalRent?: number;
        fundingDate?: string;
    };
    options?: {
        type: string;
        [k: string]: unknown;
    }[];
    securityDeposit?: {
        amount: number;
        form?: string;
    };
    guarantor?: string;
    sublease?: Sublease;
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
    expenseStopPerSF?: number;
    adminFeePercent?: number;
    excludedExpenses?: string[];
    expenseCap?: ExpenseCap;
    notes?: string;
}
export interface ExpenseCap {
    capPercent: number;
    basis?: "non_cumulative" | "cumulative" | "cumulative_compounded";
    baseYearControllableAmount?: number;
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
    notes?: string;
}
export interface ExpenseItem {
    expenseId: string;
    name: string;
    category?: string;
    amount: number;
    amountUnit: "total_per_year" | "per_sf_per_year" | "percent_of_egr";
    /** Fee base for a percent item; default "egr". Only valid with amountUnit "percent_of_egr". */
    percentOf?: "egr" | "scheduled_rent" | "scheduled_total";
    recoverable: boolean;
    /** property.recoveryPools[].poolId: the pool whose shares recover this item. Absent: the lease's proRataSharePercent. */
    poolId?: string;
    controllable?: boolean;
    belowTheLine?: boolean;
    growthOverridePercent?: number;
    notes?: string;
}
export interface MarketAssumptions {
    asOfDate?: string;
    growth: {
        marketRent: GrowthCurve;
        expenses: GrowthCurve;
        cpi?: GrowthCurve;
    };
    generalVacancyPercent?: number;
    creditLossPercent?: number;
    leasingProfiles: Record<string, LeasingProfile>;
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
export interface Debt {
    loanAmount?: number;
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
