import type { OreFile, Warning, LintProblem, SalesUnitBasis } from "./types.js";
export declare const ENGINE_VERSION = "0.1.0";
declare class Warnings {
    list: Warning[];
    private seen;
    add(code: string, message: string, dedupeKey?: string): void;
}
export interface MonthlyModel {
    sched: number[];
    free: number[];
    pot: number[];
    occSF: number[];
    recoveries: number[];
    generalVacancyLoss: number[];
    creditLoss: number[];
    egr: number[];
    opexFixed: number[];
    mgmtFee: number[];
    noi: number[];
    belowLine: number[];
    ti: number[];
    lc: number[];
    cashFlow: number[];
    contractVsMarket: number[];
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
export interface SummaryStats {
    min: number;
    median: number;
    mean: number;
    max: number;
}
export interface WeightedSummaryStats extends SummaryStats {
    weightedMean: number | null;
}
export interface SaleComparableResult {
    name: string | null;
    saleDate: string;
    salePrice: number;
    buildingSF: number | null;
    landAcres: number | null;
    unitCount: number | null;
    unadjustedPricePerBasisUnit: number | null;
    adjustedPricePerBasisUnit: number | null;
    netAdjustmentPercent: number;
    pricePerSF: number | null;
    adjustedPricePerSF: number | null;
    pricePerUnit: number | null;
    adjustedPricePerUnit: number | null;
    capRatePercent: number | null;
    grm: number | null;
    weightPercent: number | null;
}
export interface SalesComparisonResult {
    unitBasis: SalesUnitBasis;
    comparableCount: number;
    comparables: SaleComparableResult[];
    unadjustedPricePerBasisUnit: SummaryStats | null;
    adjustedPricePerBasisUnit: WeightedSummaryStats | null;
    unadjustedPricePerSF: SummaryStats | null;
    adjustedPricePerSF: WeightedSummaryStats | null;
    pricePerUnit: SummaryStats | null;
    adjustedPricePerUnit: WeightedSummaryStats | null;
    capRatePercent: SummaryStats | null;
    grm: SummaryStats | null;
    concludedValuePerUnit: number | null;
    indicatedValueBySF: number | null;
    indicatedValueByUnit: number | null;
    indicatedValueRange: {
        low: number;
        mid: number;
        high: number;
    } | null;
    indicatedValue: number | null;
    perSF: number | null;
}
export declare function computeSalesComparison(deal: OreFile, warnings: Warnings): SalesComparisonResult | null;
export interface DebtSchedule {
    loanAmount: number;
    netProceeds: number;
    fundingMonth: number;
    service: number[];
    balance: number[];
    year1DebtService: number | null;
    dscrYear1: number | null;
}
export declare function buildDebt(deal: OreFile, model: MonthlyModel, H: number, warnings: Warnings): DebtSchedule | null;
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
    generalVacancy: number;
    creditLoss: number;
    effectiveGrossRevenue: number;
    operatingExpenses: number;
    managementFee: number;
    noi: number;
    belowTheLine: number;
    tiCosts: number;
    lcCosts: number;
    cashFlow: number;
}
export declare function annualTable(model: MonthlyModel, H: number): AnnualRow[];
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
export declare function computeAll(deal: OreFile): {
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
    rent: {
        inPlaceAnnualBaseRent: number;
        inPlaceWARentPerSFPerMonth: number | null;
        marketRentPerSFPerMonth: number | null;
        inPlaceVsMarketPercent: number | null;
    };
    expenses: {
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
    directCap: DirectCapResult | null;
    dcf: DcfResult | null;
    salesComparison: SalesComparisonResult | null;
    debt: {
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
