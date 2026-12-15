#!/usr/bin/env python3
"""Generate the workbook stress fixtures (excel/fixtures/*.ore).

The published examples exercise the common paths. These fixtures are
synthetic variants built to reach every branch the workbook mirrors: fee-simple
basis, expense stops and estimated base years, exclusions, admin fees,
non-cumulative and simple-cumulative caps, partial and reimbursement-abating
free rent, signed-not-yet-commenced leases, fixed-amount and CPI escalations,
CPI and MG market profiles, percent-of-rent commissions,
annual and mid-period discounting, every terminal-value method, trailing and
in-place NOI bases, custom NOI, direct-cap exclusions and lump-sum adjustments,
derived-rate tax reassessment, LTV debt with amortization, growth curves, and
rollover profiles (first-generation terms that differ from later rollovers),
and fully abated months where the percent fee floors at zero.

They are test inputs, not examples: values are arbitrary and unrealistic in
places on purpose, but every fixture must pass `ore validate`: there is no
unmapped-spaceType case, because a spaceType with no leasing profile is a lint
error (space_type_unknown), not an engine fallback. Regenerate with:  python3 excel/fixtures/make_fixtures.py
"""

import copy
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))


def load(name):
    with open(os.path.join(ROOT, "examples", name + ".ore")) as f:
        return json.load(f)


def save(name, d):
    d["provenance"] = {
        "generatedAt": "2026-11-06T00:00:00Z",
        "generatedBy": {"name": "ORE workbook test fixtures", "role": "other"},
        "software": {"name": "excel/fixtures/make_fixtures.py", "version": "0.1.0"},
        "notes": "Synthetic stress fixture for workbook conformance. Not an example deal.",
    }
    with open(os.path.join(HERE, name + ".ore"), "w") as f:
        json.dump(d, f, indent=2)
        f.write("\n")


# 1. Multi-tenant mechanics: every reimbursement path on one rent roll.
d = load("multi-tenant-infill")
L100, L200, L300 = d["rentRoll"]["leases"]
L100["reimbursement"] = {
    "structure": "nnn", "adminFeePercent": 10, "excludedExpenses": ["E-CAM"],
    "expenseCap": {"capPercent": 3, "basis": "non_cumulative", "baseYearControllableAmount": 40000},
}
L100["baseRent"]["schedule"] = [
    {"startDate": "2025-04-01", "amount": 1.25},
    {"startDate": "2026-04-01", "amount": 1.31},
    {"startDate": "2027-04-01", "amount": 1.36},
]
L100["escalation"] = {"type": "fixed_amount", "amount": 0.05, "frequencyMonths": 12}
L100["freeRent"] = [{"startDate": "2026-08-01", "endDate": "2026-09-30", "percentAbated": 50, "abatesReimbursements": True}]
L100["leasingCommissions"] = {"percentOfTotalRent": 4, "fundingDate": "2026-09-01"}
L100["tenantImprovements"] = {"amountPerSF": 6}
L200["reimbursement"] = {"structure": "mg", "expenseStopPerSF": 5.0}
L200["expirationDate"] = "2027-12-31"
L300["reimbursement"] = {"structure": "nnn", "proRataSharePercent": 27,
                         "expenseCap": {"capPercent": 4, "basis": "cumulative"}}
L300["spaceType"] = "small_bay"
L300["options"] = [{"type": "renewal", "rentBasis": "percent_of_market", "percentOfMarket": 90, "renewalTermMonths": 30}]
d["rentRoll"]["leases"].append({
    "leaseId": "L-450", "tenant": {"name": "Forward Commit Tenant"}, "suite": "450", "leasedSF": 6000,
    "commencementDate": "2026-10-01", "expirationDate": "2031-09-30",
    "baseRent": {"unit": "per_sf_per_year", "schedule": [{"startDate": "2026-10-01", "amount": 17.4}]},
    "escalation": {"type": "cpi", "frequencyMonths": 12, "cpiFloorPercent": 3.0},
    "reimbursement": {"structure": "mg", "baseYear": 2024},
    "freeRent": [{"startDate": "2026-10-01", "endDate": "2026-12-31"}],
})
d["rentRoll"]["vacantSuites"][0]["sf"] = 8200
d["rentRoll"]["vacantSuites"].append({"suite": "500", "sf": 2400, "spaceType": "small_bay"})
d["property"]["physical"]["buildingSF"] = 78400 + 6000 - 6000 + 2400 - 6000 + 6000  # SF mismatch on purpose
d["expenses"]["items"].append({"expenseId": "E-LAND", "name": "Landscaping", "category": "cam", "amount": 9000,
                               "amountUnit": "total_per_year", "recoverable": True, "controllable": False})
d["marketAssumptions"]["growth"] = {
    "marketRent": [{"fromYear": 1, "annualPercent": 5.0}, {"fromYear": 3, "annualPercent": 3.0}, {"fromYear": 6, "annualPercent": 2.5}],
    "expenses": [{"fromYear": 1, "annualPercent": 3.5}, {"fromYear": 4, "annualPercent": 2.75}],
    "cpi": [{"fromYear": 1, "annualPercent": 2.2}, {"fromYear": 2, "annualPercent": 3.0}],
}
prof = d["marketAssumptions"]["leasingProfiles"]["small_bay"]
prof["escalation"] = {"type": "cpi", "frequencyMonths": 12, "cpiFloorPercent": 2.5, "cpiCapPercent": 4.0}
prof["renewal"]["freeRentMonths"] = 2
d["marketAssumptions"]["leasingProfiles"]["mg_suite"] = {
    "marketRent": {"amount": 16.0, "unit": "per_sf_per_year"}, "termMonths": 36,
    "escalation": {"type": "fixed_amount", "amount": 0.5, "frequencyMonths": 12},
    "reimbursementStructure": "mg", "downtimeMonths": 0, "renewalProbabilityPercent": 100,
    "renewal": {"tiPerSF": 0.5, "lcPercentOfRent": 2}, "renewalRentPercentOfMarket": 100,
}
L200["spaceType"] = "mg_suite"
v = d["valuation"]
v["dcf"].update({"discountTiming": "annual", "periodConvention": "mid", "holdPeriodYears": 6})
v["dcf"]["terminalValue"].update({"noiBasis": "trailing_year", "deductBelowTheLineItems": True})
v["directCap"] = {"capRatePercent": 5.6, "noiBasis": "year1", "applyGeneralVacancy": False,
                  "deductBelowTheLineItems": True, "excludeExpenseIds": ["E-UTIL"],
                  "nearTermAdjustments": {"periodMonths": 12, "includeTI": False, "discountRatePercent": 9},
                  "adjustments": [{"name": "Roof", "type": "deduction", "amount": 125000},
                                  {"name": "Excess land", "type": "addition", "amount": 40000}]}
d["debt"] = {"ltvPercent": 60, "interestRatePercent": 6.0, "termMonths": 84, "amortizationMonths": 300,
             "originationFeePercent": 0.75}
save("stress-multi-tenant", d)

# 2. Fee simple + growth-curve CPI, in-place basis, exit price per SF.
d = load("multi-tenant-infill")
d["valuation"]["interestAppraised"] = "fee_simple"
d["valuation"]["directCap"] = {"capRatePercent": 5.25, "noiBasis": "in_place"}
d["valuation"]["dcf"]["terminalValue"] = {"method": "exit_price_psf", "exitPricePerSF": 340, "sellingCostsPercent": 2,
                                          "deductUnfundedObligations": True}
save("stress-fee-simple", d)

# 3. Single tenant: grown purchase price exit, custom NOI, derived-rate tax reassessment, amortizing debt.
d = load("single-tenant-nnn")
v = d["valuation"]
v["dcf"]["terminalValue"] = {"method": "grown_purchase_price", "annualAppreciationPercent": 2.75, "sellingCostsPercent": 1}
v["dcf"]["holdPeriodMonths"] = 90
v["dcf"].pop("holdPeriodYears", None)
v["dcf"]["periodConvention"] = "mid"
v["directCap"] = {"capRatePercent": 5.5, "noiBasis": "custom", "customNOI": 812000}
v["taxReassessment"] = {"reassessAtReversion": False}
d["debt"] = {"loanAmount": 9000000, "interestRatePercent": 5.5, "termMonths": 120, "amortizationMonths": 360,
             "fundingDate": "2026-06-01"}
lease = d["rentRoll"]["leases"][0]
lease["options"] = [{"type": "termination"}, {"type": "renewal", "rentBasis": "fixed", "fixedRent": 1.95,
                                              "renewalTermMonths": 48, "renewalCount": 2}]
lease["reimbursement"] = {"structure": "gross"}
save("stress-single-tenant", d)

# 4. Value-add: stabilized exit with reassessment at reversion on current taxes (no acquisition reset),
#    vacancy in place of the tenant, total_per_month rents, and an LC by amountPerSF.
d = load("value-add-rollover")
v = d["valuation"]
v["taxReassessment"] = {"effectiveTaxRatePercent": 1.1, "reassessOnAcquisition": False, "reassessAtReversion": True,
                        "expenseId": "E-TAX"}
v["dcf"]["terminalValue"]["noiBasis"] = "forward_year"
lease = d["rentRoll"]["leases"][0]
lease["baseRent"] = {"unit": "total_per_month", "schedule": [{"startDate": "2024-09-01", "amount": 52700}]}
lease["leasingCommissions"] = {"amountPerSF": 1.25}
d["rentRoll"]["leases"][0]["leasedSF"] = 50000
d["rentRoll"]["vacantSuites"] = [{"suite": "B", "sf": 12000}]
save("stress-value-add", d)


# 5. Rollover profiles: a vacant suite leases up on lease_up terms, then rolls on
#    small_bay; two in-place leases roll first on "expiring" terms (gross, a
#    two-year escalation step, one with a percent-of-market renewal option),
#    then on small_bay (NNN). L-100 has no spaceType and stays on the first profile.
d = load("multi-tenant-infill")
general = d["marketAssumptions"]["leasingProfiles"]["small_bay"]
d["marketAssumptions"]["leasingProfiles"] = {
    "small_bay": general,
    "lease_up": {
        "marketRent": {"amount": 1.4, "unit": "per_sf_per_month"}, "termMonths": 60,
        "escalation": {"type": "fixed_percent", "rate": 3.0, "frequencyMonths": 12},
        "reimbursementStructure": "nnn", "downtimeMonths": 18, "renewalProbabilityPercent": 0,
        "newTenant": {"tiPerSF": 12, "lcPercentOfRent": 7, "freeRentMonths": 4},
        "rolloverProfile": "small_bay",
    },
    "expiring": {
        "marketRent": {"amount": 1.55, "unit": "per_sf_per_month"}, "termMonths": 36,
        "escalation": {"type": "fixed_percent", "rate": 2.5, "frequencyMonths": 24},
        "reimbursementStructure": "gross", "downtimeMonths": 8, "renewalProbabilityPercent": 80,
        "newTenant": {"tiPerSF": 6, "lcPercentOfRent": 5, "freeRentMonths": 2},
        "renewal": {"tiPerSF": 2, "lcPercentOfRent": 2, "freeRentMonths": 1},
        "renewalRentPercentOfMarket": 92,
        "rolloverProfile": "small_bay",
    },
}
L100, L200, L300 = d["rentRoll"]["leases"]
L200["spaceType"] = "expiring"
L300["spaceType"] = "expiring"
L300["options"] = [{"type": "renewal", "noticeMonths": 6, "renewalTermMonths": 30,
                    "rentBasis": "percent_of_market", "percentOfMarket": 90}]
d["rentRoll"]["vacantSuites"] = [{"suite": "400", "sf": 14200, "spaceType": "lease_up"}]
save("stress-rollover-profile", d)

# 6. Fee bases (issue 71): three percent fees on different bases, two recoverable,
#    with general vacancy, credit loss, NNN leases and a vacant suite.
d = load("multi-tenant-infill")
d["marketAssumptions"]["generalVacancyPercent"] = 6
d["marketAssumptions"]["creditLossPercent"] = 1.5
fees = [i for i in d["expenses"]["items"] if i["amountUnit"] == "percent_of_egr"]
for i in fees:
    d["expenses"]["items"].remove(i)
d["expenses"]["items"] += [
    {"expenseId": "E-F1", "name": "Fee on EGR", "category": "management_fee", "amount": 3, "amountUnit": "percent_of_egr", "recoverable": True},
    {"expenseId": "E-F2", "name": "Fee on scheduled rent", "category": "management_fee", "amount": 1.5, "amountUnit": "percent_of_egr", "percentOf": "scheduled_rent", "recoverable": True},
    {"expenseId": "E-F3", "name": "Fee on scheduled total", "category": "administrative", "amount": 1, "amountUnit": "percent_of_egr", "percentOf": "scheduled_total", "recoverable": False},
]
save("stress-fee-basis", d)
fee_basis_deal = copy.deepcopy(d)

# 7. Fee floor: abated months where the general-vacancy allowance exceeds revenue, so EGR
#    after allowances is negative and the (recoverable) egr fee must be 0, not negative.
#    Two months abate rent and reimbursements; the next two abate rent only.
d = load("single-tenant-nnn")
d["marketAssumptions"]["generalVacancyPercent"] = 5
lease = d["rentRoll"]["leases"][0]
lease["freeRent"] = [
    {"startDate": "2026-06-01", "endDate": "2026-07-31", "abatesReimbursements": True},
    {"startDate": "2026-08-01", "endDate": "2026-09-30"},
]
save("stress-fee-floor", d)

# 8. A 0% amortizing loan (issue 78): the level payment is principal / months.
d = load("single-tenant-nnn")
d["debt"].update({"interestRatePercent": 0, "amortizationMonths": 360, "interestOnlyMonths": 0})
save("stress-zero-rate", d)

# 9. Percentage rent (issue 49): the fee-basis deal (general vacancy, credit loss, recoverable
#    and unrecoverable percent fees) with percentage rent on every in-place lease: a natural
#    breakpoint above base rent (sales growing, a free-rent month that abates base rent only), an
#    artificial breakpoint on a lease that expires inside the horizon, and a lease whose terms
#    state no sales (no percentage rent, a warning).
d = copy.deepcopy(fee_basis_deal)
L100, L200, L300 = d["rentRoll"]["leases"]
L100["percentageRent"] = {"ratePercent": 5, "breakpoint": {"type": "natural"},
                          "sales": {"perSFAnnual": 340, "growthPercent": 3}}
L100["freeRent"] = [{"startDate": "2026-08-01", "endDate": "2026-08-31"}]
L200["percentageRent"] = {"ratePercent": 4, "breakpoint": {"type": "artificial", "amountAnnual": 5000000},
                          "sales": {"annualAmount": 5600000}}
L300["percentageRent"] = {"ratePercent": 6, "breakpoint": {"type": "natural"}}
save("stress-percentage-rent", d)

# 10. Load factor (issue 49): the fee-basis deal (allowances and percent fees on) with a load
#     factor block on two leases: one re-lets on a smaller area (market load below its own), one
#     on a larger area (market load above it); the third has no block.
d = copy.deepcopy(fee_basis_deal)
L100, L200, L300 = d["rentRoll"]["leases"]
L100["loadFactor"] = {"usableSF": round(L100["leasedSF"] / 1.2, 2), "loadFactorPercent": 20,
                      "marketLoadFactorPercent": 12}
L200["loadFactor"] = {"usableSF": round(L200["leasedSF"] / 1.1, 2), "loadFactorPercent": 10,
                      "marketLoadFactorPercent": 25}
save("stress-load-factor", d)

# 11. Co-tenancy (issue 49): the fee-basis deal with an anchor that does not renew. L-200 gets
#     its own leasing profile (renewal 0, six months dark) and expires inside the hold; L-100
#     pays half of base rent from two months after the anchor goes dark (the other named anchor
#     renews with probability 65%, so it is not evaluated and warns); L-300 pays 75% while the
#     anchor is dark but only inside a stated window, and carries a termination right (flagged).
d = copy.deepcopy(fee_basis_deal)
L100, L200, L300 = d["rentRoll"]["leases"]
profiles = d["marketAssumptions"]["leasingProfiles"]
anchor_profile = copy.deepcopy(profiles["small_bay"])
anchor_profile.update({"renewalProbabilityPercent": 0, "downtimeMonths": 6})
profiles["anchor"] = anchor_profile
L200["spaceType"] = "anchor"
L100["coTenancy"] = {"anchorLeaseIds": ["L-200", "L-300"], "cureMonths": 2, "alternativeRentPercentOfBaseRent": 50}
L300["coTenancy"] = {"anchorLeaseIds": ["L-200"], "alternativeRentPercentOfBaseRent": 75,
                     "startDate": "2027-03-01", "endDate": "2027-04-30", "terminationRight": True}
# a natural breakpoint follows the reduced rent (overage appears while the remedy is active);
# an artificial breakpoint does not move
L100["percentageRent"] = {"ratePercent": 5, "breakpoint": {"type": "natural"},
                          "sales": {"perSFAnnual": 340, "growthPercent": 3}}
L300["percentageRent"] = {"ratePercent": 4, "breakpoint": {"type": "artificial", "amountAnnual": 5000000},
                          "sales": {"annualAmount": 5600000}}
save("stress-co-tenancy", d)

print("wrote", sorted(f for f in os.listdir(HERE) if f.endswith(".ore")))
