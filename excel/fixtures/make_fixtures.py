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


# Newer fixtures are copies of published examples. Those examples carry invented names that read like real
# businesses and streets, so the copies swap them for plainly fake ones. The fixtures already committed with the
# original names keep them.
ORIGINAL_NAME_FIXTURES = {"stress-fee-basis", "stress-fee-floor", "stress-fee-simple", "stress-multi-tenant", "stress-rollover-profile",
                          "stress-single-tenant", "stress-value-add"}
FAKE_NAMES = {
    "Pacific Coast Fulfillment LLC": "Example Tenant 10",
    "14250 Marigold Avenue": "100 Example Street",
    "14250 Marigold Ave": "100 Example Street",
    "11800 Garvey Ave": "200 Example Street",
    "Garvey Industrial Park": "Example Industrial Park",
    "Brightline Cabinet Works LLC": "Example Tenant 11",
    "Hermanos Produce Distribution Inc.": "Example Tenant 12",
    "Sunpath Logistics Corp": "Example Tenant 13",
    "Sunpath Same-Day": "Example Tenant 13 Express",
    "9600 Rush St": "301 Example Road",
    "4421 Temple City Blvd": "302 Example Road",
    "2800 Durfee Ave": "303 Example Road",
    "Alder Street Apartments": "Example Street Apartments",
    "48 Alder St": "1000 Example Street",
}


def fake_names(d):
    s = json.dumps(d)
    for old in sorted(FAKE_NAMES, key=len, reverse=True):
        s = s.replace(old, FAKE_NAMES[old])
    return json.loads(s)


def save(name, d):
    if name not in ORIGINAL_NAME_FIXTURES:
        d = fake_names(d)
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
# 9. Other income lines: with and without general vacancy, a growth rate, a
# per-month amount, lines that end inside and at the edge of the hold.
d = load("small-multifamily")
start = d["valuation"]["analysisStartDate"]
d["rentRoll"]["otherIncome"] = [
    {"category": "laundry", "amount": 1800, "amountUnit": "total_per_month", "growth": 3.0},
    {"category": "parking", "amount": 24000, "amountUnit": "total_per_year", "subjectToGeneralVacancy": False},
    {"category": "fee", "amount": 6500, "amountUnit": "total_per_year", "growth": -2.5, "endsOn": "2028-06-30"},
    {"category": "storage", "amount": 900, "amountUnit": "total_per_month", "endsOn": start},
    {"category": "pass_through", "amount": 15000, "amountUnit": "total_per_year", "growth": 4.0, "subjectToGeneralVacancy": False, "endsOn": "2030-12-31"},
]
save("stress-other-income", d)

# 10. Fee bases with other income (issues 71 and 23): the stress-fee-basis deal with a subject line
# (laundry, grown) and an exempt line (pass-through that ends inside the hold). Fees are charged on
# other income on the base they name; the recoverable fees are recovered on lease revenue only.
d = load("multi-tenant-infill")
d["marketAssumptions"]["generalVacancyPercent"] = 6
d["marketAssumptions"]["creditLossPercent"] = 1.5
for i in [i for i in d["expenses"]["items"] if i["amountUnit"] == "percent_of_egr"]:
    d["expenses"]["items"].remove(i)
d["expenses"]["items"] += [
    {"expenseId": "E-F1", "name": "Fee on EGR", "category": "management_fee", "amount": 3, "amountUnit": "percent_of_egr", "recoverable": True},
    {"expenseId": "E-F2", "name": "Fee on scheduled rent", "category": "management_fee", "amount": 1.5, "amountUnit": "percent_of_egr", "percentOf": "scheduled_rent", "recoverable": True},
    {"expenseId": "E-F3", "name": "Fee on scheduled total", "category": "administrative", "amount": 1, "amountUnit": "percent_of_egr", "percentOf": "scheduled_total", "recoverable": True},
]
d["rentRoll"]["otherIncome"] = [
    {"category": "laundry", "amount": 2400, "amountUnit": "total_per_month", "growth": 3.0},
    {"category": "pass_through", "amount": 36000, "amountUnit": "total_per_year", "growth": 2.0, "subjectToGeneralVacancy": False, "endsOn": "2029-06-30"},
]
save("stress-fee-other-income", d)

# 9. Unit mix beside leases: restricted types, physical vacancy, stacked deductions, free rent
#    and a vacant suite on the commercial side, near-term adjustments, stabilized basis.
def load_unit_mix(name):
    return load(os.path.join("unit-mix", name))


d = load_unit_mix("mixed-use-apartments-retail")
um = d["rentRoll"]["unitMix"]
um[0].update({"rentRestriction": "affordable", "inPlaceRentPerUnitPerMonth": um[0]["marketRentPerUnitPerMonth"] * 0.6,
              "occupiedUnits": um[0]["unitCount"] - 1})
um[-1]["rentRestriction"] = "rent_controlled"
um[-1]["inPlaceRentPerUnitPerMonth"] = um[-1]["marketRentPerUnitPerMonth"] + 50  # above market: priced at market
ma = d["marketAssumptions"]
ma["generalVacancyPercent"] = 7
ma["unitMixAssumptions"] = {"lossToLeaseBurnOffMonths": 18, "concessionsPercent": 2, "nonRevenueUnitsPercent": 1.5,
                            "annualTurnoverPercent": 45, "turnCostPerUnit": 1200}
lease = d["rentRoll"]["leases"][0]
lease["freeRent"] = [{"startDate": "2026-03-01", "endDate": "2026-08-31"}]
d["rentRoll"].setdefault("vacantSuites", []).append({"suite": "R9", "sf": 2500})
d["valuation"]["purchasePrice"] = 9000000
d["valuation"]["directCap"] = {"noiBasis": "stabilized_at_market", "capRatePercent": 5.5,
                               "nearTermAdjustments": {"periodMonths": 24, "discountRatePercent": 7}}
save("stress-unit-mix-mixed", d)

# 10. Unit mix only with no averageUnitSF on one type: occupancy by units, no per-SF in-place rent.
d = load_unit_mix("garden-multifamily-200")
del d["rentRoll"]["unitMix"][0]["averageUnitSF"]
d["rentRoll"]["unitMix"][1]["rentRestriction"] = "affordable"
d["rentRoll"]["unitMix"][3].update({"rentRestriction": "affordable", "occupiedUnits": 0, "inPlaceRentPerUnitPerMonth": 0})  # no rent to hold
d["valuation"]["purchasePrice"] = 40000000
save("stress-unit-mix-no-sf", d)

# 11. Other income stated per unit: every unit and one unit type, occupied units, a take rate, growth,
# a line that ends inside the hold, with and without general vacancy; a percent fee is charged on it.
d = load_unit_mix("garden-multifamily-200")
d["rentRoll"]["otherIncome"] = [
    {"category": "parking", "amount": 75, "amountUnit": "per_unit_per_month", "takeRatePercent": 40, "growth": 3.0},
    {"category": "fee", "amount": 12, "amountUnit": "per_occupied_unit_per_month", "subjectToGeneralVacancy": False},
    {"category": "storage", "amount": 360, "amountUnit": "per_unit_per_year", "unitTypeId": "2X2", "takeRatePercent": 25, "endsOn": "2029-03-31"},
    {"category": "other", "amount": 20, "amountUnit": "per_occupied_unit_per_month", "unitTypeId": "3X2", "growth": -2.0},
    {"category": "laundry", "amount": 900, "amountUnit": "total_per_month"},
]
d["valuation"]["purchasePrice"] = 40000000
save("stress-unit-mix-other-income", d)

# 12. Stated lease-up and renovation schedules: one type leasing up (pace, stabilized occupancy, a concession
# period), two renovated at a stated pace with downtime, a rent premium and a cost per unit.
d = load_unit_mix("garden-multifamily-200")
um = d["rentRoll"]["unitMix"]
um[0]["renovation"] = {"startDate": "2026-08", "unitsPerMonth": 3, "totalUnits": 15, "downtimeMonths": 2,
                       "rentPremiumPercent": 12, "costPerUnit": 9500}
um[1]["renovation"] = {"startDate": "2026-10-01", "unitsPerMonth": 4, "totalUnits": 30, "downtimeMonths": 0,
                       "rentPremiumPercent": 8, "costPerUnit": 7000}
um[2]["occupiedUnits"] = 0
um[2]["leaseUp"] = {"startDate": "2026-09", "unitsPerMonth": 6, "stabilizedOccupancyPercent": 95, "concessionMonths": 1}
d["marketAssumptions"]["unitMixAssumptions"] = {"concessionsPercent": 1, "nonRevenueUnitsPercent": 0.5}
d["valuation"]["purchasePrice"] = 40000000
save("stress-unit-mix-leaseup", d)

print("wrote", sorted(f for f in os.listdir(HERE) if f.endswith(".ore")))
