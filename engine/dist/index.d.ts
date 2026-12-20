import type { OreFile, Warning, LintProblem } from "./types.js";
export declare const ENGINE_VERSION = "0.1.0";
declare class Warnings {
    list: Warning[];
    private seen;
    add(code: string, message: string, dedupeKey?: string): void;
}
/**
 * The area every per-SF metric and pro-rata share divides by: `netRentableAreaSF` when
 * the file declares it, otherwise `buildingSF` (today's behaviour). `grossAreaSF` is
 * descriptive and never a denominator.
 */
export declare function areaBasisSF(physical: {
    buildingSF: number;
    netRentableAreaSF?: number;
}): number;
export interface MonthlyModel {
    sched: number[];
    free: number[];
    pot: number[];
    occSF: number[];
    umDeduct: number[];
    recoveries: number[];
    otherIncome: number[];
    generalVacancyLoss: number[];
    creditLoss: number[];
    egr: number[];
    opexFixed: number[];
    mgmtFee: number[];
    noi: number[];
    belowLine: number[];
    capitalItems: number[];
    ti: number[];
    lc: number[];
    cashFlow: number[];
    contractVsMarket: number[];
    /** Seller closing credits (creditedAtClosing), one entry per lease and kind; empty when none are flagged. */
    closingCredits: ClosingCreditItem[];
}
export interface ClosingCreditItem {
    leaseId: string;
    kind: "freeRent" | "tenantImprovements" | "leasingCommissions";
    amount: number;
}
export declare function buildModel(deal: OreFile, horizon: number, warnings: Warnings): MonthlyModel;
export interface DirectCapResult {
    basis: string;
    basisNOI: number;
    capRatePercent: number;
    grossValue: number;
    adjustmentsApplied: {
        name: string;
        amount: number;
    }[];
    indicatedValue: number;
    perSF: number;
}
export declare function computeDirectCap(deal: OreFile, model: MonthlyModel, warnings: Warnings): DirectCapResult | null;
export interface DcfResult {
    holdMonths: number;
    discountRatePercent: number;
    reversionDiscountRatePercent: number;
    pvOperating: number;
    terminalGross: number;
    terminalNet: number;
    pvTerminal: number;
    indicatedValue: number;
    perSF: number;
    unfundedObligationsDeducted: number | null;
}
export declare function computeDCF(deal: OreFile, model: MonthlyModel, warnings: Warnings): DcfResult | null;
export interface SizingConstraint {
    maxLoan: number;
    /** Stated loan within this limit; null when the loan is sized (nothing to test). */
    passes: boolean | null;
    /** maxLoan minus the stated loan; negative = the stated loan is over the limit. Null when sized. */
    headroom: number | null;
}
export interface SizingResult {
    loanSource: "sized" | "stated";
    noiBasis: string;
    noi: number | null;
    valueBasis: string | null;
    value: number | null;
    constraints: {
        ltv: SizingConstraint | null;
        dscr: SizingConstraint | null;
        debtYield: SizingConstraint | null;
    };
    maxLoan: number | null;
    bindingConstraint: "ltv" | "dscr" | "debtYield" | null;
    actual: {
        ltvPercent: number | null;
        dscr: number | null;
        debtYieldPercent: number | null;
    };
}
export interface DebtSchedule {
    loanAmount: number;
    netProceeds: number;
    fundingMonth: number;
    service: number[];
    balance: number[];
    year1DebtService: number | null;
    dscrYear1: number | null;
    sizing: SizingResult | null;
}
export declare function buildDebt(deal: OreFile, model: MonthlyModel, H: number, warnings: Warnings, concludedValue?: () => number | null): DebtSchedule | null;
export interface ReturnsResult {
    unlevered: {
        irrPercent: number | null;
        npvAtDiscountRate: number | null;
        equityMultiple: number | null;
        totalProfit: number | null;
    } | null;
    levered: {
        irrPercent: number | null;
        equityMultiple: number | null;
        initialEquity: number;
        totalProfit: number | null;
    } | null;
}
export declare function computeReturns(deal: OreFile, model: MonthlyModel, dcfRes: DcfResult | null, debt: DebtSchedule | null): ReturnsResult;
export interface SensitivityResult {
    discountRatesPercent: number[];
    exitCapRatesPercent: number[] | null;
    values: number[][];
}
export declare function computeSensitivity(deal: OreFile, model: MonthlyModel, warnings: Warnings): SensitivityResult | null;
export interface AnnualRow {
    year: number;
    months: number;
    scheduledBaseRent: number;
    freeRent: number;
    absorptionVacancy: number;
    expenseRecoveries: number;
    otherIncome?: number;
    generalVacancy: number;
    creditLoss: number;
    effectiveGrossRevenue: number;
    operatingExpenses: number;
    managementFee: number;
    noi: number;
    belowTheLine: number;
    capitalItems?: number;
    tiCosts: number;
    lcCosts: number;
    cashFlow: number;
}
export declare function annualTable(model: MonthlyModel, H: number, includeCapitalItems?: boolean): AnnualRow[];
export type AnnualRowWithYield = AnnualRow & {
    yieldOnCostPercent: number | null;
    marketYieldOnCostPercent: number | null;
};
export declare function withYieldOnCost(deal: OreFile, model: MonthlyModel, rows: AnnualRow[], warnings: Warnings): AnnualRowWithYield[];
export interface LeaseMetrics {
    waltYearsByRent: number | null;
    waltYearsBySF: number | null;
    rollNext12ByRentPercent: number;
    rollNext12BySFPercent: number;
}
export declare const LEASE_STATUSES: readonly ["executed", "out_for_signature", "in_negotiation", "speculative"];
export interface LeaseStatusReport {
    nonExecutedLeaseCount: number;
    nonExecutedPercentOfInPlaceRent: number;
    byStatus: {
        status: string;
        leaseCount: number;
        leasedSF: number;
        annualRent: number;
        percentOfLeasedSF: number;
        percentOfInPlaceRent: number;
    }[];
}
export interface LandlordRightsReport {
    rightCount: number;
    leaseCount: number;
    rightsByType: {
        termination_redevelopment: number;
        termination_other: number;
        relocation: number;
    };
    relocationLeaseCount: number;
    relocationSF: number;
    terminableLeaseCount: number;
    terminableSF: number;
    terminableAnnualRent: number;
    terminablePercentOfLeasedSF: number;
    terminablePercentOfInPlaceRent: number;
    weightedAverageLeaseToBreakYearsByRent: number | null;
    weightedAverageLeaseToBreakYearsBySF: number | null;
    /** Cumulative terminable area and in-place rent by the end of each analysis year, to the last break. */
    schedule: {
        analysisYear: number;
        cumulativeTerminableSF: number;
        cumulativeTerminableAnnualRent: number;
        percentOfLeasedSF: number;
        percentOfInPlaceRent: number;
    }[];
    leases: {
        leaseId: string;
        tenant: string;
        leasedSF: number;
        annualRent: number;
        rightCount: number;
        earliestBreakDate: string | null;
    }[];
}
export interface UnitMetrics {
    totalUnits: number;
    occupiedUnits: number;
    occupancyByUnitsPercent: number;
    inPlaceRentPerUnit: number | null;
    marketRentPerUnit: number | null;
    lossToLeasePercent: number;
    dcfValuePerUnit: number | null;
    directCapValuePerUnit: number | null;
    expenseRatioPercent: number | null;
}
export declare function computeAll(deal: OreFile): {
    directCap: DirectCapResult | null;
    dcf: DcfResult | null;
    debt: {
        sizing?: SizingResult | undefined;
        loanAmount: number;
        netProceeds: number;
        year1DebtService: number | null;
        dscrYear1: number | null;
    } | null;
    returns: {
        yieldOnCost: {
            year1Percent: number | null;
            year1MarketPercent: number | null;
        };
        unlevered: {
            irrPercent: number | null;
            npvAtDiscountRate: number | null;
            equityMultiple: number | null;
            totalProfit: number | null;
        } | null;
        levered: {
            irrPercent: number | null;
            equityMultiple: number | null;
            initialEquity: number;
            totalProfit: number | null;
        } | null;
    };
    sensitivity: SensitivityResult | null;
    concluded: {
        value: number | null;
        source: string | null;
    };
    warnings: Warning[];
    closingCredits?: {
        total: number;
        freeRent: number;
        tenantImprovements: number;
        leasingCommissions: number;
        items: {
            leaseId: string;
            kind: "freeRent" | "tenantImprovements" | "leasingCommissions";
            amount: number;
        }[];
    } | undefined;
    rent: {
        inPlaceAnnualBaseRent: number;
        inPlaceWARentPerSFPerMonth: number | null;
        marketRentPerSFPerMonth: number | null;
        inPlaceVsMarketPercent: number | null;
    };
    expenses: {
        capitalItemsTotal?: number | undefined;
        aboveLineAnnualExclMgmt: number;
        belowTheLineAnnual: number;
        managementFeePercentOfEGR: number | null;
    };
    noi: {
        year1NOI: number;
        stabilizedAtMarketNOI: number | null;
    };
    noiBridgeYear1: AnnualRow;
    cashFlows: {
        annual: AnnualRowWithYield[];
    };
    unitMetrics?: UnitMetrics | undefined;
    landlordRights?: LandlordRightsReport | undefined;
    leaseStatus?: LeaseStatusReport | undefined;
    engineVersion: string;
    property: {
        name: string;
        cityState: string;
        market: string | null;
        submarket: string | null;
        buildingSF: number;
        yearBuilt: number | null;
        clearHeightFt: number | null;
    };
    occupancy: {
        buildingSF: number;
        occupiedSF: number;
        vacantSF: number;
        occupancyPercent: number;
    };
    leaseMetrics: LeaseMetrics;
};
export type EngineOutput = ReturnType<typeof computeAll>;
export interface PortfolioEntry {
    label: string;
    deal: OreFile;
}
export declare function computePortfolio(entries: PortfolioEntry[]): {
    engineVersion: string;
    dealCount: number;
    deals: {
        label: string;
        name: string;
        cityState: string;
        buildingSF: number;
        occupancyPercent: number;
        inPlaceWARentPerSFPerMonth: number | null;
        inPlaceVsMarketPercent: number | null;
        year1NOI: number;
        concludedValue: number | null;
        valuePerSF: number | null;
        unleveredIRRPercent: number | null;
    }[];
    totals: {
        buildingSF: number;
        occupiedSF: number;
        vacantSF: number;
        occupancyPercent: number | null;
        inPlaceAnnualBaseRent: number;
        inPlaceWARentPerSFPerMonth: number | null;
        marketWARentPerSFPerMonth: number | null;
        inPlaceVsMarketPercent: number | null;
        year1NOI: number;
        stabilizedAtMarketNOI: number | null;
        purchasePrice: number | null;
        concludedValue: number | null;
        concludedValuePerSF: number | null;
    };
    leaseMetrics: LeaseMetrics;
    cashFlows: {
        annual: AnnualRow[];
    };
    returns: {
        unlevered: {
            irrPercent: number | null;
            equityMultiple: number | null;
            totalProfit: number;
            initialInvestment: number;
        };
        levered: {
            irrPercent: number | null;
            equityMultiple: number | null;
            totalProfit: number;
            initialEquity: number;
        } | null;
        includedDeals: string[];
        excludedDeals: string[];
    } | null;
    leaseExpirations: {
        year: number;
        sf: number;
        percentOfPortfolioSF: number;
        expiringAnnualRent: number;
    }[];
    topTenants: {
        name: string;
        sf: number;
        annualRent: number;
        percentOfPortfolioRent: number | null;
        earliestExpiration: string;
        deals: string[];
    }[];
    warnings: Warning[];
};
export type PortfolioOutput = ReturnType<typeof computePortfolio>;
export declare function lint(deal: unknown): LintProblem[];
export declare const COMPUTED_ENUMS: readonly {
    path: readonly string[];
    values: readonly string[];
    schema: string;
}[];
export {};
