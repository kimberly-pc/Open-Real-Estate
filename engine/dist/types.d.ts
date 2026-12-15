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
    dataMode?: "underwriting" | "scenario";
    evidence?: Evidence;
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
    unitObservations?: UnitObservation[];
    asOfDate: string;
    leases: Lease[];
    vacantSuites?: VacantSuite[];
    notes?: string;
}
export type UnitStatus = "occupied" | "vacant" | "manager" | "employee" | "model" | "down" | "non_revenue";
export interface Lease {
    leaseId: string;
    status?: UnitStatus;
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
    status?: Exclude<UnitStatus, "occupied">;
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
/** Source observations are not calculation-ready leases. Unknown area is omitted, never zero. */
export interface ObservationFile {
    formatVersion: string;
    dataMode: "observations";
    property: Omit<Property, "address" | "physical"> & {
        address?: Property["address"];
        physical?: Partial<Property["physical"]>;
    };
    rentRoll: {
        asOfDate: string;
        unitObservations: UnitObservation[];
        notes?: string;
    };
    evidence: Evidence;
    provenance?: unknown;
}
export interface Evidence {
    sources: {
        sourceId: string;
        name: string;
        sha256?: string;
        documentDate?: string;
        retrievedAt?: string;
        notes?: string;
    }[];
    assertions: {
        assertionId: string;
        path: string;
        state: "reported" | "verified" | "assumed" | "unknown" | "contradicted";
        value: unknown;
        sourceIds?: string[];
        locator?: string;
        economicAsOf?: string;
        periodStart?: string;
        periodEnd?: string;
        notes?: string;
    }[];
}
export interface UnitObservation {
    observationId: string;
    unitId: string;
    observedOn: string;
    physicalStatus: "occupied" | "vacant" | "unknown";
    sf?: number | null;
    statedRentMonthly?: number | null;
    leaseStartDate?: string | null;
    leaseEndDate?: string | null;
    availability?: "available" | "unavailable" | "unknown";
    collectionStatus?: "collecting" | "not_collecting" | "unknown";
    assertionIds?: string[];
    notes?: string;
}
export interface ReadinessReason {
    code: string;
    path: string;
    message: string;
}
export interface OutputReadiness {
    ready: boolean;
    reasons: ReadinessReason[];
}
export interface Readiness {
    mode: "underwriting" | "scenario" | "observations";
    approval: "not_assessed";
    outputs: {
        rentSchedule: OutputReadiness;
        physicalOccupancy: OutputReadiness;
        noi: OutputReadiness;
        debt: OutputReadiness;
        valuation: OutputReadiness;
        returns: OutputReadiness;
    };
    physicalObservations: {
        asOfDate: string | null;
        occupied: number;
        vacant: number;
        unknown: number;
        observed: number;
        completeInventory: boolean;
    };
}
