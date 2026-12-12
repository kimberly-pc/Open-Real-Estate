export type RentUnit = "per_sf_per_month" | "per_sf_per_year" | "total_per_month" | "total_per_year";
export type ReimbursementStructure = "nnn" | "nn" | "mg" | "gross";
export type GrowthCurve = number | {
    fromYear: number;
    annualPercent: number;
}[];
export type ExpenseBasis = "actual" | "estimated" | "pro_forma" | "budget" | "unknown";
/** Which period the producer-stated income figures describe. */
export type StatedSummaryPeriod = "year1" | "trailing12" | "in_place" | "stabilized_at_market" | "unknown";
/** Money claims: a tolerance is a percent of the engine figure. */
export type StatedMoneyMetric = "grossPotentialRent" | "effectiveGrossRevenue" | "totalOperatingExpenses" | "noi" | "stabilizedAtMarketNOI" | "concludedValue" | "directCapValue" | "dcfValue";
/** Rate claims: a tolerance is in percentage points. */
export type StatedRateMetric = "capRatePercent" | "unleveredIrrPercent" | "leveredIrrPercent";
export interface StatedSummary {
    basis: ExpenseBasis;
    period: StatedSummaryPeriod;
    periodLabel?: string;
    asOfDate?: string;
    grossPotentialRent?: number;
    otherIncome?: number;
    effectiveGrossRevenue?: number;
    totalOperatingExpenses?: number;
    noi?: number;
    stabilizedAtMarketNOI?: number;
    askingPrice?: number;
    capRatePercent?: number;
    concludedValue?: number;
    directCapValue?: number;
    dcfValue?: number;
    unleveredIrrPercent?: number;
    leveredIrrPercent?: number;
    tolerancePercent?: Partial<Record<StatedMoneyMetric, number>>;
    tolerancePoints?: Partial<Record<StatedRateMetric, number>>;
    notes?: string;
}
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
    statedSummary?: StatedSummary;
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
    notes?: string;
}
export interface RentRoll {
    asOfDate: string;
    leases: Lease[];
    vacantSuites?: VacantSuite[];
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
    suite?: string;
    spaceType?: string;
    leasedSF: number;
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
    controllable?: boolean;
    belowTheLine?: boolean;
    growthOverridePercent?: number;
    basis?: ExpenseBasis;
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
