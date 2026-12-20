// Pairing cases for run-warning-pairs.mjs. One entry per (warning code, trigger).
//
// Fields:
//   code      the warning code under test
//   id        short label for a second case on the same code
//   base      example file name (without .ore) the pair is derived from
//   trigger   (d, orig) edits a copy of the example so the warning fires; omit if the example already fires it
//   clean     (d, orig) edits the triggered copy so the warning no longer fires
//   equiv     (d, orig) optional: states the engine's default explicitly; outputs must equal (a)
//   expect    "moves" | "same" | "none" (see the runner header)
//   claim     what the warning text says, in a few words, and which outputs it concerns
//   sections  top-level engine output sections compared (omit: every numeric output)
//   triggerText  one-line description for the report table
//   allow     { reason, issue, checks }  (checks required) for a known untruthful warning (plain description of the known behaviour)
//   kind      "portfolio" for computePortfolio cases (trigger() returns the entries)

const get = (d, path) => path.split(".").reduce((x, k) => x?.[k], d);
const set = (d, path, v) => {
  const ks = path.split(".");
  const last = ks.pop();
  ks.reduce((x, k) => x[k], d)[last] = v;
};
const del = (d, path) => {
  const ks = path.split(".");
  const last = ks.pop();
  delete ks.reduce((x, k) => x[k], d)[last];
};
const lease = (d, id) => d.rentRoll.leases.find((l) => l.leaseId === id);

// A second market profile, so the unmapped-space-type and profile-fallback cases can tell
// "the first profile" from "the profile I meant". Same shape as small_bay, richer rent.
function addBigBay(d) {
  const p = JSON.parse(JSON.stringify(d.marketAssumptions.leasingProfiles.small_bay));
  p.marketRent.amount = 2.1;
  p.downtimeMonths = 9;
  p.renewalProbabilityPercent = 40;
  d.marketAssumptions.leasingProfiles.big_bay = p;
}

export const CASES = [
  {
    code: "cpi_assumption_missing", base: "multi-tenant-infill",
    triggerText: "CPI-escalating lease, growth.cpi absent",
    trigger: (d) => del(d, "marketAssumptions.growth.cpi"),
    clean: (d) => set(d, "marketAssumptions.growth.cpi", 4),
    equiv: (d) => set(d, "marketAssumptions.growth.cpi", 0),
    expect: "moves", claim: "0% CPI assumed: year-1 NOI, DCF and direct-cap value",
  },
  {
    code: "space_type_unmapped", base: "multi-tenant-infill",
    triggerText: "vacant suite spaceType has no leasing profile (two profiles exist)",
    lintInvalid: "space_type_unknown",
    trigger: (d) => {
      addBigBay(d);
      for (const l of d.rentRoll.leases) l.spaceType = "small_bay";
      d.rentRoll.vacantSuites[0].spaceType = "flex";
    },
    clean: (d) => { d.rentRoll.vacantSuites[0].spaceType = "big_bay"; },
    equiv: (d) => { d.rentRoll.vacantSuites[0].spaceType = "small_bay"; },
    expect: "moves", claim: "first profile (small_bay) applied: all outputs",
  },
  {
    code: "profile_fallback", base: "multi-tenant-infill",
    triggerText: "two profiles, leases carry no spaceType",
    trigger: (d) => addBigBay(d),
    clean: (d) => { for (const l of d.rentRoll.leases) l.spaceType = "big_bay"; },
    equiv: (d) => { for (const l of d.rentRoll.leases) l.spaceType = "small_bay"; },
    expect: "moves", claim: "first profile (small_bay) applied: all outputs",
  },
  {
    code: "market_mg_simplified", base: "multi-tenant-infill",
    triggerText: "leasing profile reimbursementStructure mg",
    trigger: (d) => set(d, "marketAssumptions.leasingProfiles.small_bay.reimbursementStructure", "mg"),
    clean: (d) => set(d, "marketAssumptions.leasingProfiles.small_bay.reimbursementStructure", "nnn"),
    equiv: (d) => set(d, "marketAssumptions.leasingProfiles.small_bay.reimbursementStructure", "gross"),
    expect: "moves", claim: "zero recoveries modeled for market MG leases (equals a gross profile)",
  },
  {
    code: "renewal_option_below_market", base: "single-tenant-nnn",
    triggerText: "fixed renewal rent below projected market at expiry (shipped example)",
    clean: (d) => { d.rentRoll.leases[0].options[0].fixedRent = 3.5; },
    expect: "moves", claim: "renewal branch modeled at the option rent: all outputs",
  },
  {
    code: "rollover_renewal_rent_option_governs", base: "single-tenant-nnn",
    triggerText: "rollover.renewalRentPercentOfMarket on a lease whose renewal option states a rent",
    trigger: (d) => { d.rentRoll.leases[0].rollover = { renewalRentPercentOfMarket: 80 }; },
    clean: (d) => { delete d.rentRoll.leases[0].rollover; },
    expect: "none", claim: "the option's rent governs the renewal branch, so the unused field changes nothing",
  },
  {
    code: "renewal_floor_binds", base: "single-tenant-nnn",
    triggerText: "renewal option with a rentFloor of 2.50 above the market renewal rent",
    trigger: (d) => { d.rentRoll.leases[0].options = [{ type: "renewal", rentBasis: "market", rentFloor: 2.5 }]; },
    clean: (d) => { d.rentRoll.leases[0].options = [{ type: "renewal", rentBasis: "market", rentFloor: 0.5 }]; },
    expect: "moves", claim: "renewal branch priced at the floor, above market: all outputs",
  },
  {
    code: "market_fixed_amount_escalation", base: "multi-tenant-infill",
    triggerText: "leasing-profile escalation type fixed_amount",
    trigger: (d) => { d.marketAssumptions.leasingProfiles.small_bay.escalation = { type: "fixed_amount", amount: 0.05, frequencyMonths: 12 }; },
    clean: (d) => { d.marketAssumptions.leasingProfiles.small_bay.escalation = { type: "none" }; },
    expect: "same", claim: "modeled as flat rent: all outputs equal escalation none",
  },
  {
    code: "schedule_starts_late", base: "single-tenant-nnn",
    triggerText: "rent schedule's only step starts after the analysis start",
    trigger: (d) => { d.rentRoll.leases[0].escalation = { type: "none" }; d.rentRoll.leases[0].baseRent.schedule[0].startDate = "2027-01-01"; },
    clean: (d) => { d.rentRoll.leases[0].baseRent.schedule[0].startDate = d.rentRoll.leases[0].commencementDate; },
    expect: "same", claim: "earliest step used: all outputs equal a flat schedule that starts at commencement (escalation off, so only the start date differs)",
  },
  {
    code: "tax_reassessment_skipped", base: "vacant-lease-up",
    triggerText: "taxReassessment present, purchasePrice absent",
    trigger: (d) => { delete d.valuation.purchasePrice; },
    clean: (d) => { delete d.valuation.taxReassessment; },
    expect: "same", claim: "could not be applied: all outputs equal a file with no taxReassessment",
  },
  {
    code: "tax_rate_derived", base: "vacant-lease-up",
    triggerText: "taxReassessment without effectiveTaxRatePercent",
    trigger: (d) => { delete d.valuation.taxReassessment.effectiveTaxRatePercent; },
    clean: (d) => { d.valuation.taxReassessment.effectiveTaxRatePercent = 0.9; },
    equiv: (d, orig) => {
      const taxes = orig.expenses.items.find((e) => e.category === "real_estate_taxes").amount;
      d.valuation.taxReassessment.effectiveTaxRatePercent = (taxes / orig.valuation.purchasePrice) * 100;
    },
    expect: "moves", claim: "rate derived as current taxes / purchase price: DCF, direct cap, year-1 NOI",
  },
  {
    code: "tax_reassessment_reversion", base: "vacant-lease-up",
    triggerText: "taxReassessment reassesses at reversion (shipped example)",
    clean: (d) => { d.valuation.taxReassessment.reassessAtReversion = false; },
    expect: "moves", claim: "terminal cap loaded by the effective tax rate: DCF reversion value",
    sections: ["dcf", "returns", "sensitivity", "concluded"],
  },
  {
    code: "cpi_curve_flattened", base: "multi-tenant-infill",
    triggerText: "growth.cpi given as a year-keyed curve",
    trigger: (d) => { d.marketAssumptions.growth.cpi = [{ fromYear: 1, annualPercent: 2.5 }, { fromYear: 3, annualPercent: 4.5 }]; },
    clean: (d) => { d.marketAssumptions.growth.cpi = 2.5; },
    expect: "same", claim: "year-1 CPI applied to all years: all outputs equal a flat curve at the year-1 rate",
  },
  {
    code: "fee_simple_basis", base: "multi-tenant-infill",
    triggerText: "interestAppraised fee_simple",
    trigger: (d) => { d.valuation.interestAppraised = "fee_simple"; },
    clean: (d) => { d.valuation.interestAppraised = "leased_fee"; },
    expect: "moves", claim: "in-place leases replaced with market terms: all outputs",
  },
  {
    code: "mg_stop_applied", base: "multi-tenant-infill",
    triggerText: "MG lease states expenseStopPerSF",
    trigger: (d) => { lease(d, "L-200").reimbursement.expenseStopPerSF = 2.0; },
    clean: (d) => { delete lease(d, "L-200").reimbursement.expenseStopPerSF; },
    expect: "moves", claim: "stop-based recoveries computed: year-1 recoveries and NOI",
    sections: ["noiBridgeYear1", "noi"],
  },
  {
    code: "mg_base_year_estimated", base: "multi-tenant-infill",
    triggerText: "MG lease has baseYear but no baseYearExpenseAmount",
    trigger: (d) => { delete lease(d, "L-200").reimbursement.baseYearExpenseAmount; },
    clean: (d) => { lease(d, "L-200").reimbursement.baseYearExpenseAmount = 248000; },
    expect: "moves", claim: "base-year expenses estimated by deflation, not the stated actual: year-1 recoveries",
    sections: ["noiBridgeYear1", "noi"],
  },
  {
    code: "mg_no_base", base: "multi-tenant-infill",
    triggerText: "MG lease with neither baseYear nor expenseStopPerSF",
    trigger: (d) => { const r = lease(d, "L-200").reimbursement; delete r.baseYear; delete r.baseYearExpenseAmount; },
    clean: (d) => { lease(d, "L-200").reimbursement = { structure: "gross" }; },
    expect: "same", claim: "zero recoveries modeled: all outputs equal a gross lease",
  },
  {
    code: "base_year_ids_ignored", base: "multi-tenant-infill",
    triggerText: "NNN lease names baseYearExpenseIds",
    trigger: (d) => { lease(d, "L-300").reimbursement.baseYearExpenseIds = ["E-TAX"]; },
    clean: (d) => { delete lease(d, "L-300").reimbursement.baseYearExpenseIds; },
    expect: "same", claim: "ignored on a non-MG lease: all outputs equal the lease without the field",
  },
  {
    code: "expense_cap_applied", base: "multi-tenant-infill",
    triggerText: "NNN lease with a 2% cumulative cap (shipped example); cap binds",
    clean: (d) => { delete lease(d, "L-300").reimbursement.expenseCap; },
    expect: "moves", claim: "cap applied to recoverable controllable expenses: recoveries from year 2 and the DCF move (year-1 recoveries and NOI are unchanged: the cap compounds from year 2)",
    sections: ["cashFlows", "dcf"],
    movesPaths: ["cashFlows.annual[1].expenseRecoveries", "cashFlows.annual[2].expenseRecoveries", "dcf.pvOperating"],
    samePaths: ["cashFlows.annual[0].expenseRecoveries", "cashFlows.annual[0].noi"],
  },
  {
    code: "expense_cap_applied", id: "cap-not-binding", base: "multi-tenant-infill",
    triggerText: "NNN lease with a 50% cap that never binds",
    trigger: (d) => { lease(d, "L-300").reimbursement.expenseCap.capPercent = 50; },
    clean: (d) => { delete lease(d, "L-300").reimbursement.expenseCap; },
    expect: "moves", claim: "cap applied to recoverable controllable expenses: recoveries from year 2 and the DCF move (year-1 recoveries and NOI are unchanged: the cap compounds from year 2)",
    sections: ["cashFlows", "dcf"],
    allow: {
      reason: "text says the cap was applied; it fires whenever a cap is stated, even when it never reduces a recovery",
      issue: "known engine behaviour; to be filed upstream",
      checks: ["numbers move (a) vs (b)"],
    },
  },
  {
    code: "no_market_profile", base: "single-tenant-nnn",
    triggerText: "lease expires in the horizon, no leasing profile",
    trigger: (d) => { delete d.marketAssumptions; },
    clean: (d, orig) => { d.marketAssumptions = orig.marketAssumptions; },
    expect: "moves", claim: "expired space produces no rent after expiry: DCF and reversion",
    sections: ["dcf", "cashFlows", "returns"],
  },
  {
    code: "vacant_no_profile", base: "vacant-lease-up",
    triggerText: "vacant suite, no leasing profile",
    trigger: (d) => { delete d.marketAssumptions; delete d.rentRoll.vacantSuites[0].spaceType; d.valuation.directCap.noiBasis = "year1"; },
    clean: (d, orig) => { d.marketAssumptions = orig.marketAssumptions; d.rentRoll.vacantSuites[0].spaceType = "lease_up"; },
    expect: "moves", claim: "modeled as permanently vacant: DCF and cash flows",
    sections: ["dcf", "cashFlows", "returns"],
  },
  {
    code: "exclusions_added_back", base: "multi-tenant-infill",
    triggerText: "directCap.excludeExpenseIds on a year1 NOI basis",
    trigger: (d) => { d.valuation.directCap.noiBasis = "year1"; d.valuation.directCap.excludeExpenseIds = ["E-CAM"]; },
    clean: (d) => { delete d.valuation.directCap.excludeExpenseIds; },
    expect: "moves", claim: "excluded expenses added back to basis NOI: direct-cap basis NOI",
    sections: ["directCap"],
  },
  {
    code: "exclusions_added_back", id: "stabilized-basis", base: "multi-tenant-infill",
    triggerText: "directCap.excludeExpenseIds on the default stabilized_at_market basis",
    trigger: (d) => { d.valuation.directCap.excludeExpenseIds = ["E-CAM"]; },
    clean: (d) => { delete d.valuation.directCap.excludeExpenseIds; },
    expect: "moves", claim: "excluded expenses added back to basis NOI: direct-cap basis NOI",
    sections: ["directCap"],
    allow: {
      reason: "warning fires for every noiBasis but the add-back is only done for year1; on other bases the exclusion is silently ignored",
      issue: "known engine behaviour; to be filed upstream",
      checks: ["numbers move (a) vs (b)"],
    },
  },
  {
    code: "direct_cap_incomputable", base: "single-tenant-nnn",
    triggerText: "directCap.noiBasis stabilized_at_market, no leasing profile",
    trigger: (d) => { delete d.marketAssumptions; d.valuation.directCap.noiBasis = "stabilized_at_market"; },
    clean: (d) => { d.valuation.directCap.noiBasis = "year1"; },
    expect: "moves", claim: "could not be computed: directCap output is null",
    sections: ["directCap"],
  },
  {
    code: "terminal_incomputable", base: "single-tenant-nnn",
    triggerText: "terminal basis stabilized_at_market, no leasing profile",
    trigger: (d) => { delete d.marketAssumptions; d.valuation.dcf.terminalValue.noiBasis = "stabilized_at_market"; },
    clean: (d) => { d.valuation.dcf.terminalValue.noiBasis = "forward_year"; },
    expect: "moves", claim: "DCF skipped: dcf output is null",
    sections: ["dcf"],
  },
  {
    code: "ltv_needs_price", base: "value-add-rollover",
    triggerText: "debt.ltvPercent with no purchasePrice",
    trigger: (d) => { delete d.debt.loanAmount; d.debt.ltvPercent = 60; delete d.valuation.purchasePrice; delete d.valuation.taxReassessment; },
    clean: (d, orig) => { d.valuation.purchasePrice = orig.valuation.purchasePrice; },
    equiv: (d) => { delete d.debt; },
    expect: "moves", claim: "debt skipped: debt and levered returns are null (equals a file with no debt)",
    sections: ["debt", "returns"],
  },
  {
    code: "sized_loan_above_price", base: "value-add-rollover",
    triggerText: "debt-yield-only sizing (1%) with no price cap",
    trigger: (d) => { delete d.debt.loanAmount; d.debt.sizing = { noiBasis: "year1", minDebtYieldPercent: 1 }; },
    clean: (d) => { d.debt.sizing.maxLTVPercent = 50; d.debt.sizing.valueBasis = "purchase_price"; },
    expect: "moves", claim: "no limit holds the loan to the price: the sized loan, debt service and levered returns",
    sections: ["debt", "returns"],
  },
  {
    code: "sizing_no_loan", base: "value-add-rollover",
    triggerText: "debt.sizing with year-1 NOI driven below zero by a large expense",
    trigger: (d) => {
      delete d.debt.loanAmount;
      d.debt.sizing = { noiBasis: "year1", minDebtYieldPercent: 8 };
      d.expenses.items.push({ expenseId: "E-WARN", name: "Test expense", category: "other", amount: 50000000, amountUnit: "total_per_year", recoverable: false });
    },
    clean: (d) => { d.expenses.items.pop(); },
    equiv: (d) => { delete d.debt; },
    expect: "moves", claim: "debt skipped: debt and levered returns are null (equals a file with no debt)",
    sections: ["debt", "returns"],
  },
  {
    code: "sizing_incomputable", base: "value-add-rollover",
    triggerText: "stated loan, amortizing DSCR test with no amortization stated",
    lintInvalid: "sizing_amortization_missing",
    trigger: (d) => { d.debt.sizing = { noiBasis: "year1", minDSCR: 1.2, dscrDebtService: "amortizing" }; },
    clean: (d) => { d.debt.sizing.dscrAmortizationMonths = 360; },
    expect: "moves", claim: "the DSCR test is not reported: the sizing tests (the stated loan's schedule is unchanged)",
    sections: ["debt"],
  },
  {
    code: "loan_term_lt_hold", base: "value-add-rollover",
    triggerText: "loan term 60 months, hold 63 months (shipped example)",
    clean: (d) => { d.debt.termMonths = 72; d.debt.interestOnlyMonths = 72; },
    expect: "same", claim: "schedule continues on identical terms: debt service and returns equal a loan that runs the full hold",
    sections: ["debt", "returns"],
  },
  {
    code: "annual_timing", base: "single-tenant-nnn",
    triggerText: "dcf.discountTiming annual",
    trigger: (d) => { d.valuation.dcf.discountTiming = "annual"; },
    clean: (d) => { d.valuation.dcf.discountTiming = "monthly"; },
    expect: "moves", claim: "cash flows discounted annually, per the file: DCF value",
    sections: ["dcf", "returns"],
  },
  {
    code: "capital_item_before_start", base: "single-tenant-nnn",
    triggerText: "capital item dated before the analysis start",
    trigger: (d) => { d.expenses.capitalItems = [{ itemId: "CX-1", name: "Item", date: "2000-01-01", amount: 5000 }]; },
    clean: (d) => { d.expenses.capitalItems[0].date = d.valuation.analysisStartDate; },
    expect: "none", claim: "outlays before the start are in no cash flow; disclosure",
  },
  {
    code: "capital_item_after_horizon", base: "single-tenant-nnn",
    triggerText: "capital item past month 12 in a file with no DCF",
    trigger: (d) => { d.valuation.methods = ["direct_cap"]; delete d.valuation.dcf; d.expenses.capitalItems = [{ itemId: "CX-1", name: "Item", startMonth: 20, amount: 5000 }]; },
    clean: (d) => { d.expenses.capitalItems[0].startMonth = 3; },
    expect: "none", claim: "later outlays are in no output; disclosure",
  },
  {
    code: "gross_up_applied", base: "multi-tenant-infill",
    triggerText: "building gross-up 95% with variable recoverable items (CAM, utilities)",
    trigger: (d) => {
      d.expenses.grossUpOccupancyPercent = 95;
      for (const i of d.expenses.items) if (i.expenseId === "E-CAM" || i.expenseId === "E-UTIL") i.variable = true;
    },
    clean: (d) => { delete d.expenses.grossUpOccupancyPercent; },
    expect: "moves", claim: "variable recoverable expenses billed in recoveries at the stated occupancy: recoveries, NOI and value",
    sections: ["cashFlows", "noi", "dcf", "returns"],
  },
  {
    code: "gross_up_no_variable_items", base: "multi-tenant-infill",
    triggerText: "gross-up 95% stated, no expense item flagged variable",
    trigger: (d) => { d.expenses.grossUpOccupancyPercent = 95; for (const i of d.expenses.items) delete i.variable; },
    clean: (d) => { delete d.expenses.grossUpOccupancyPercent; },
    expect: "same", claim: "nothing is grossed up: all outputs equal the file without the gross-up",
  },
  {
    code: "property_type_coverage", base: "single-tenant-nnn",
    triggerText: "propertyType retail (percentage rent not modeled)",
    trigger: (d) => { d.property.propertyType = "retail"; },
    clean: (d) => { d.property.propertyType = "industrial"; },
    expect: "same", claim: "every lease computed as written: all outputs equal the industrial file",
  },
  {
    code: "sf_mismatch", base: "single-tenant-nnn",
    triggerText: "building SF differs from leased plus vacant SF",
    trigger: (d) => { d.property.physical.buildingSF = Math.round(d.property.physical.buildingSF * 1.25); },
    clean: (d, orig) => { d.property.physical.buildingSF = orig.property.physical.buildingSF; },
    expect: "none", claim: "disclosure of inconsistent input; no numeric claim",
  },
  {
    code: "start_dates_differ", kind: "portfolio",
    triggerText: "two deals with different analysis start dates",
    trigger: () => ["multi-tenant-infill", "vacant-lease-up"].map((n) => ({ label: n, deal: loadExampleFor(n) })),
    clean: (es) => {
      const v = es[1].deal;
      v.rentRoll.asOfDate = es[0].deal.rentRoll.asOfDate;
      v.valuation.analysisStartDate = es[0].deal.valuation.analysisStartDate;
      v.marketAssumptions.asOfDate = es[0].deal.marketAssumptions.asOfDate;
    },
    expect: "none", claim: "combined flows are aligned by year index; no numeric claim about a changed start date",
  },
  {
    code: "returns_partial", kind: "portfolio",
    triggerText: "one of two deals has no purchasePrice",
    trigger: () => {
      const es = ["single-tenant-nnn", "corporate-net-lease"].map((n) => ({ label: n, deal: loadExampleFor(n) }));
      delete es[1].deal.valuation.purchasePrice;
      return es;
    },
    clean: (es) => { es[1].deal.valuation.purchasePrice = loadExampleFor("corporate-net-lease").valuation.purchasePrice; },
    expect: "moves", claim: "portfolio returns include 1 of 2 deals: portfolio returns",
    sections: ["returns", "totals"],
  },
  {
    code: "portfolio_irr_convention", kind: "portfolio",
    triggerText: "one of two deals declares irrConvention annual_cash_flows, the other does not",
    trigger: () => {
      const es = ["single-tenant-nnn", "corporate-net-lease"].map((n) => ({ label: n, deal: loadExampleFor(n) }));
      es[0].deal.valuation.dcf.irrConvention = "annual_cash_flows";
      return es;
    },
    clean: (es) => { delete es[0].deal.valuation.dcf.irrConvention; },
    expect: "none", claim: "disclosure: mixed conventions fall back to the monthly default, which is what the clean file computes",
  },
];

// Examples are read by the runner; portfolio cases need them before a deal exists.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
function loadExampleFor(name) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  return JSON.parse(readFileSync(join(root, "examples", name + ".ore"), "utf8"));
}

// Codes that no valid file can trigger in isolation. Empty until a run proves one.
export const UNPAIRED = {
  pool_share_defaulted: "needs a file with property.recoveryPools[]; no shipped example has one (pairing bases are examples). Asserted, with the share arithmetic, in engine/golden/recovery-pools.test.mjs (N8, #130).",
  pool_cap_not_applied: "needs a file with a recovery pool and an expenseCap together; no shipped example has pools. Asserted in engine/golden/recovery-pools.test.mjs (N8, #130).",
  capital_item_unit_count_missing: "unreachable from a valid file: lint rejects a per_unit capital item without unitCount (capital_item_unit_count_missing, error), so the engine's $0 fallback only runs on a file already marked invalid.",
  capital_item_unreadable_span: "unreachable from a valid file: lint rejects an endMonth before its startMonth (capital_item_month_range, error); the engine's $0 fallback only runs on a file already marked invalid.",
};

void get;
