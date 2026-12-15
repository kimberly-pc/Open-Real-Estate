import type { OreFile, Lease, VacantSuite, Warning, LintProblem, ObservationFile, Readiness, ReadinessReason } from "./types.js";
import { usesEvidence } from "./evidence.js";
export { usesEvidence };
export declare const ENGINE_VERSION = "0.1.0";
export declare function assessReadiness(document: unknown): Readiness;
export declare class IncompleteInputError extends Error {
    readonly readiness: Readiness;
    readonly output: keyof Readiness["outputs"];
    constructor(readiness: Readiness, output: keyof Readiness["outputs"]);
}
/** Partial-source callers can inspect readiness without fabricating an underwriting. */
export declare function computeAvailable(document: OreFile | ObservationFile): {
    readiness: Readiness;
    results: {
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
            units?: {
                total: number;
                occupied: number;
                vacant: number;
                nonRevenue: number;
                occupancyPercent: number | null;
            } | undefined;
            occupancyPercent: number | null;
            nonRevenueSF?: number | undefined;
            buildingSF: number;
            occupiedSF: number;
            vacantSF: number;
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
        readiness?: Readiness | undefined;
        engineVersion: string;
    } | null;
    unitObservations: import("./types.js").UnitObservation[];
};
/** Reasons a calculating export (the Excel workbook) would overstate what the file supports. */
export declare function exportBlockers(document: unknown): ReadinessReason[];
declare class Warnings {
    list: Warning[];
    private seen;
    add(code: string, message: string, dedupeKey?: string): void;
}
export interface NonRevenueUnit {
    suite?: string;
    sf: number;
    status: string;
}
export interface RentRollView {
    leases: Lease[];
    vacant: VacantSuite[];
    nonRevenue: NonRevenueUnit[];
    /** True when any row carries a `status`: rows are then counted as units. */
    hasStatus: boolean;
}
/** The rent roll sorted by status. With no `status` anywhere it is exactly the leases and vacantSuites as written. */
export declare function rentRollView(deal: OreFile): RentRollView;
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
export declare function computeAll(document: OreFile | ObservationFile): {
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
        units?: {
            total: number;
            occupied: number;
            vacant: number;
            nonRevenue: number;
            occupancyPercent: number | null;
        } | undefined;
        occupancyPercent: number | null;
        nonRevenueSF?: number | undefined;
        buildingSF: number;
        occupiedSF: number;
        vacantSF: number;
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
    readiness?: Readiness | undefined;
    engineVersion: string;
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
        occupancyPercent: number | null;
        inPlaceWARentPerSFPerMonth: number | null;
        inPlaceVsMarketPercent: number | null;
        year1NOI: number;
        concludedValue: number | null;
        valuePerSF: number | null;
        unleveredIRRPercent: number | null;
    }[];
    totals: {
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
        nonRevenueSF?: number | undefined;
        buildingSF: number;
        occupiedSF: number;
        vacantSF: number;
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
