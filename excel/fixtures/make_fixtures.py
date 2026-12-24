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
d["rentRoll"]["otherIncome"] = {"items": [
    {"category": "laundry", "amount": 1800, "amountUnit": "total_per_month", "growth": 3.0},
    {"category": "parking", "amount": 24000, "amountUnit": "total_per_year", "subjectToGeneralVacancy": False},
    {"category": "fee", "amount": 6500, "amountUnit": "total_per_year", "growth": -2.5, "endsOn": "2028-06-30"},
    {"category": "storage", "amount": 900, "amountUnit": "total_per_month", "endsOn": start},
    {"category": "pass_through", "amount": 15000, "amountUnit": "total_per_year", "growth": 4.0, "subjectToGeneralVacancy": False, "endsOn": "2030-12-31"},
]}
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
d["rentRoll"]["otherIncome"] = {"items": [
    {"category": "laundry", "amount": 2400, "amountUnit": "total_per_month", "growth": 3.0},
    {"category": "pass_through", "amount": 36000, "amountUnit": "total_per_year", "growth": 2.0, "subjectToGeneralVacancy": False, "endsOn": "2029-06-30"},
]}
save("stress-fee-other-income", d)

# 9. Hybrid recovery (issue 123): an in-place MG lease whose base year applies to named items, and a market MG
# profile that names its base-year items (issue 134). The focused golden fixtures, reused so the workbook is checked on them.
for _name, _out in (("hybrid-recovery", "stress-hybrid-recovery"), ("hybrid-recovery-market", "stress-hybrid-market")):
    with open(os.path.join(ROOT, "engine", "golden", "coverage", _name + ".ore")) as f:
        save(_out, json.load(f))

# 10. Hybrid recovery on a full rent roll: three hybrid leases (base-year amount with an admin markup; an
# estimated base year with a percent-fee exclusion; an expense stop), a market MG profile naming two items with
# renewals and downtime, stabilized-at-market direct cap on that profile, and a recoverable percent fee.
d = load("multi-tenant-infill")
L100, L200, L300 = d["rentRoll"]["leases"]
L100["reimbursement"] = {"structure": "mg", "expenseStopPerSF": 1.0, "baseYearExpenseIds": ["E-CAM", "E-UTIL"],
                         "excludedExpenses": ["E-RES"]}
L200["reimbursement"] = {"structure": "mg", "baseYear": 2022, "baseYearExpenseAmount": 190000, "adminFeePercent": 5,
                         "baseYearExpenseIds": ["E-TAX"]}
L300["reimbursement"] = {"structure": "mg", "baseYear": 2024, "baseYearExpenseIds": ["E-TAX", "E-INS"],
                         "excludedExpenses": ["E-MGMT"]}
prof = d["marketAssumptions"]["leasingProfiles"]["small_bay"]
prof["reimbursementStructure"] = "mg"
prof["baseYearExpenseIds"] = ["E-TAX", "E-INS"]
save("stress-hybrid-rent-roll", d)

# 9. Growth step month (issue 126): market rent and expenses step in calendar months, not on
# anniversaries of the analysis start (April). Reassessed property tax, so the reversion tax
# load follows the item's own July step month.
with open(os.path.join(ROOT, "engine", "golden", "coverage", "growth-step-month.ore")) as f:
    d = json.load(f)
d["valuation"]["purchasePrice"] = 4000000
d["valuation"]["taxReassessment"] = {"effectiveTaxRatePercent": 1}
d["valuation"]["dcf"]["terminalValue"] = {"method": "direct_cap", "capRatePercent": 7, "sellingCostsPercent": 0}
save("stress-growth-step-month", d)

# 9. Seller closing credits (issue 129): creditedAtClosing on free rent (with an overlapping
#    buyer-borne period, and a credited period that also abates reimbursements), on a TI and on a
#    percent-of-rent LC; one TI the buyer funds.
d = load("multi-tenant-infill")
L100, L200, L300 = d["rentRoll"]["leases"]
L100["freeRent"] = [
    {"startDate": "2026-07-01", "endDate": "2026-11-30", "percentAbated": 50, "creditedAtClosing": True},
    {"startDate": "2026-09-01", "endDate": "2026-09-30"},
]
L200["freeRent"] = [{"startDate": "2026-08-01", "endDate": "2026-09-30", "abatesReimbursements": True, "creditedAtClosing": True}]
L200["tenantImprovements"] = {"amountPerSF": 3, "fundingDate": "2026-08-01", "creditedAtClosing": True}
L200["leasingCommissions"] = {"percentOfTotalRent": 4, "creditedAtClosing": True}
L300["tenantImprovements"] = {"totalAmount": 25000, "fundingDate": "2026-09-01"}
L300["leasingCommissions"] = {"totalAmount": 9000, "creditedAtClosing": False}
save("stress-closing-credits", d)

# 9. Leases excluded from general vacancy (issue 132): tenant A (credit) is flagged, tenant B is not.
#    A recoverable percent-of-EGR management fee, a vacant suite (explicit downtime) and a second excluded
#    lease with an expense exclusion (direct-dollar recovery path) exercise the allowance base and the
#    fee gross-up together.
with open(os.path.join(ROOT, "engine", "golden", "coverage", "general-vacancy-excluded.ore")) as f:
    d = json.load(f)
d["property"]["physical"]["buildingSF"] = 12000
d["rentRoll"]["vacantSuites"] = [{"suite": "V1", "sf": 1000, "spaceType": "unit"}]
d["rentRoll"]["leases"].append({
    "leaseId": "C", "tenant": {"name": "Tenant C"}, "suite": "C", "spaceType": "unit", "leasedSF": 1000,
    "commencementDate": "2029-01-01", "expirationDate": "2049-12-31", "excludeFromGeneralVacancy": True,
    "baseRent": {"unit": "per_sf_per_year", "schedule": [{"startDate": "2029-01-01", "amount": 10}]},
    "escalation": {"type": "none"},
    "reimbursement": {"structure": "nnn", "excludedExpenses": ["E-CAM2"]},
})
d["expenses"]["items"] += [
    {"expenseId": "E-CAM2", "name": "Extra CAM", "category": "cam", "amount": 6000, "amountUnit": "total_per_year", "recoverable": True},
    {"expenseId": "E-MGMT", "name": "Management fee", "category": "management_fee", "amount": 3, "amountUnit": "percent_of_egr", "recoverable": True},
]
d["marketAssumptions"]["leasingProfiles"]["unit"]["downtimeMonths"] = 4
save("stress-vacancy-excluded", d)

#    The same deal with free rent: an excluded lease's abated rent must not reduce the other leases'
#    allowance (May, June), and a counted lease's must (June and July).
free = lambda start, end, **extra: {"startDate": start, "endDate": end, **extra}
A, B, C = d["rentRoll"]["leases"]
A["freeRent"] = [free("2030-06-01", "2030-06-30")]
B["freeRent"] = [free("2030-06-01", "2030-07-31", percentAbated=2)]
C["freeRent"] = [free("2030-05-01", "2030-05-31", abatesReimbursements=True)]
save("stress-vacancy-excluded-free-rent", d)

#    A seller credit restores base rent but not the reimbursement holiday, so that month recovers nothing,
#    neither the actual expense nor the variable gross-up.
save("stress-credited-gross-up", {
    "$schema": "https://oreformat.org/schema/0.1.0/ore.schema.json", "formatVersion": "0.1.0",
    "property": {"name": "Synthetic credited abatement", "propertyType": "industrial", "tenancy": "multi",
                 "physical": {"buildingSF": 10000},
                 "address": {"street1": "100 Example Road", "city": "Sample", "state": "CA", "postalCode": "90001"}},
    "rentRoll": {"asOfDate": "2026-12-01", "leases": [{
        "leaseId": "A", "suite": "A", "tenant": {"name": "Example tenant"}, "leasedSF": 6000, "spaceType": "standard",
        "commencementDate": "2025-12-01", "expirationDate": "2031-11-30",
        "baseRent": {"unit": "total_per_month", "schedule": [{"startDate": "2025-12-01", "amount": 19000}]},
        "reimbursement": {"structure": "nnn", "grossUpOccupancyPercent": 90},
        "freeRent": [{"startDate": "2027-01-01", "endDate": "2027-01-31", "abatesReimbursements": True, "creditedAtClosing": True}]}],
        "vacantSuites": [{"suite": "B", "sf": 4000, "spaceType": "standard"}]},
    "expenses": {"items": [{"expenseId": "cam", "category": "cam", "name": "Variable maintenance", "amount": 24000,
                            "amountUnit": "total_per_year", "recoverable": True, "variable": True}]},
    "marketAssumptions": {"growth": {"marketRent": 4, "expenses": 2, "cpi": 3}, "generalVacancyPercent": 5, "leasingProfiles": {"standard": {
        "marketRent": {"amount": 2, "unit": "per_sf_per_month"}, "termMonths": 24, "downtimeMonths": 3, "renewalProbabilityPercent": 75,
        "newTenant": {"tiPerSF": 6, "lcPercentOfRent": 4, "freeRentMonths": 3},
        "renewal": {"tiPerSF": 2, "lcPercentOfRent": 2, "freeRentMonths": 1}}}},
    "valuation": {"analysisStartDate": "2026-12-01", "methods": ["dcf"], "purchasePrice": 2000000,
                  "dcf": {"holdPeriodMonths": 18, "discountRatePercent": 8,
                          "terminalValue": {"method": "direct_cap", "capRatePercent": 6, "noiBasis": "forward_year"}}},
})

# 9. Estimated MG base year under a tax reassessment (issue 120): the base is deflated from the stated tax.
with open(os.path.join(ROOT, "engine", "golden", "coverage", "mg-base-year-tax-reassessment.ore")) as f:
    d = json.load(f)
save("stress-mg-base-reassess", d)

# 9. Per-lease controllable definition (issue 131): lease A's cap lists the repairs item in
#    expenseCap.excludedExpenseIds, so repairs leave A's capped pool; B's pool keeps it.
#    A also carries an admin fee, which marks up the capped-out excess it gives back.
with open(os.path.join(ROOT, "engine", "golden", "coverage", "expense-cap-excluded-ids.ore")) as f:
    d = json.load(f)
d["rentRoll"]["leases"][0]["reimbursement"]["adminFeePercent"] = 8
save("stress-cap-excluded", d)

# 10. Loan sizing (issue 53): each constraint binds once, and a stated loan reported as tests.
def sizing_base():
    d = load("single-tenant-nnn")
    d["debt"] = {"interestRatePercent": 5.85, "rateType": "fixed", "termMonths": 120, "amortizationMonths": 360,
                 "interestOnlyMonths": 24, "originationFeePercent": 1.0, "fundingDate": "2026-06-01"}
    return d

d = sizing_base()   # LTV binds (55% of price is the smallest limit)
d["debt"]["sizing"] = {"noiBasis": "year1", "maxLTVPercent": 55, "valueBasis": "purchase_price",
                       "minDSCR": 1.2, "dscrDebtService": "amortizing", "minDebtYieldPercent": 8}
save("sizing-ltv-binds", d)

d = sizing_base()   # debt yield binds; stabilized NOI, concluded-value LTV, stressed interest-only DSCR
d["debt"]["sizing"] = {"noiBasis": "stabilized_at_market", "maxLTVPercent": 60, "valueBasis": "concluded_value",
                       "minDSCR": 1.25, "dscrDebtService": "interest_only", "dscrRatePercent": 7,
                       "minDebtYieldPercent": 10}
save("sizing-debt-yield-binds", d)

d = sizing_base()   # a stated loan: every constraint is a test (LTV passes; DSCR and debt yield fail)
d["debt"]["loanAmount"] = 8800000
d["debt"]["sizing"] = {"noiBasis": "year1", "maxLTVPercent": 65, "valueBasis": "purchase_price",
                       "minDSCR": 1.25, "dscrDebtService": "amortizing", "dscrAmortizationMonths": 300,
                       "minDebtYieldPercent": 9.5}
save("sizing-stated-loan-tests", d)

d = sizing_base()   # no price cap: a debt-yield limit alone sizes a loan above the purchase price
d["debt"]["sizing"] = {"noiBasis": "year1", "minDebtYieldPercent": 4}
save("sizing-above-price", d)

# 11. Area basis (issue 24): a load-factored multi-tenant building. The rent roll is stated
#    in loaded (rentable) SF, 8% above the usable buildingSF; netRentableAreaSF is the sum of
#    leased and vacant SF, so every per-SF metric and default pro-rata share divides by it.
#    Default pro-rata shares (no proRataSharePercent) exercise the denominator.
d = load("multi-tenant-infill")
for l in d["rentRoll"]["leases"]:
    l["leasedSF"] = round(l["leasedSF"] * 1.08)
    l.get("reimbursement", {}).pop("proRataSharePercent", None)
for v in d["rentRoll"]["vacantSuites"]:
    v["sf"] = round(v["sf"] * 1.08)
nra = sum(l["leasedSF"] for l in d["rentRoll"]["leases"]) + sum(v["sf"] for v in d["rentRoll"]["vacantSuites"])
d["property"]["physical"]["grossAreaSF"] = 86000
d["property"]["physical"]["netRentableAreaSF"] = nra
d["property"]["physical"]["measurementStandard"] = "boma_2017"
save("stress-area-basis", d)

# 10. MG leases reimburse a recoverable percent fee (issue 121), one lease excluding the fee.
with open(os.path.join(ROOT, "engine", "golden", "coverage", "mg-recoverable-egr-fee.ore")) as f:
    d = json.load(f)
save("stress-mg-recoverable-fee", d)

# Gross-up (issue 20): a building default, a lease override, an opt-out, an exclusion,
#    an admin fee, a capped lease, abated reimbursements, vacancy, and lease rollover
#    (occupancy moves, so the gross-up factor does too).
d = load("multi-tenant-infill")
L100, L200, L300 = d["rentRoll"]["leases"]
d["expenses"]["grossUpOccupancyPercent"] = 95
for item in d["expenses"]["items"]:
    if item["expenseId"] in ("E-CAM", "E-UTIL"):
        item["variable"] = True
L100["reimbursement"] = {"structure": "nnn", "adminFeePercent": 15, "grossUpOccupancyPercent": 90, "excludedExpenses": ["E-UTIL"]}
L100["freeRent"] = [{"startDate": "2026-08-01", "endDate": "2026-09-30", "abatesReimbursements": True}]
L300["reimbursement"] = {"structure": "nnn", "expenseCap": {"capPercent": 2, "basis": "cumulative_compounded"}}
d["rentRoll"]["leases"].append({
    "leaseId": "L-450", "tenant": {"name": "Opt-out Tenant"}, "suite": "450", "leasedSF": 6000,
    "commencementDate": "2026-01-01", "expirationDate": "2031-12-31",
    "baseRent": {"unit": "per_sf_per_year", "schedule": [{"startDate": "2026-01-01", "amount": 17.4}]},
    "escalation": {"type": "none"},
    "reimbursement": {"structure": "nnn", "grossUpOccupancyPercent": 0},
})
d["rentRoll"]["vacantSuites"][0]["sf"] = 8200
d["property"]["physical"]["buildingSF"] = 24600 + 18900 + 20700 + 6000 + 8200
save("stress-gross-up", d)
# 12. Declared conventions (growthCompounding, irrConvention): stepped market-rent curve,
#    a numeric expense override, a 63-month hold (a part-year exit), levered. Both on.
d = load("value-add-rollover")
d["marketAssumptions"]["growthCompounding"] = "monthly"
d["valuation"]["dcf"]["irrConvention"] = "annual_cash_flows"
save("stress-conventions-monthly-growth", d)

# 13. Annual-cash-flow IRR alone, on a whole-year hold, with annual discount timing and a
#    stepped expense curve; growth stays at the anniversary default (declared explicitly).
d = load("multi-tenant-infill")
d["marketAssumptions"]["growthCompounding"] = "annual_anniversary"
d["marketAssumptions"]["growth"]["expenses"] = [{"fromYear": 1, "annualPercent": 2.0}, {"fromYear": 3, "annualPercent": 4.0}]
d["valuation"]["dcf"]["discountTiming"] = "annual"
d["valuation"]["dcf"]["irrConvention"] = "annual_cash_flows"
save("stress-conventions-annual-irr", d)

print("wrote", sorted(f for f in os.listdir(HERE) if f.endswith(".ore")))

# 9. Renewal rent floor (N2, issue 124): four 30,000 SF NNN leases that all expire
#    2028-08-31, flat rents, flat market (1.50), a profile that always renews
#    at 100% of market with no downtime costs, no vacancy or loss, no growth.
#    Written here for the workbook and copied to engine/golden/coverage/ as the
#    golden fixture (hand calculations in that folder's check-coverage.mjs).
#      L-A rent 1.60, market renewal, floor last_payable_rent  -> renews 1.60 (floor binds)
#      L-B rent 1.40, market renewal, floor 1.45 per SF/mo     -> renews 1.50 (floor does not bind)
#      L-C rent 1.70, no option                                -> renews 1.50 (no floor)
#      L-D rent 1.60, fixed renewal 1.20, floor 1.55           -> renews 1.55 (floor binds, flat 60 months)
d = load("single-tenant-nnn")
d["property"]["physical"]["buildingSF"] = 120000
base_lease = d["rentRoll"]["leases"][0]


def mk(lease_id, suite, rent, options):
    ls = copy.deepcopy(base_lease)
    ls.update({"leaseId": lease_id, "suite": suite, "leasedSF": 30000, "commencementDate": "2023-09-01",
               "expirationDate": "2028-08-31"})
    ls["tenant"] = {"name": "Tenant " + suite}
    ls["baseRent"] = {"unit": "per_sf_per_month", "schedule": [{"startDate": "2023-09-01", "amount": rent}]}
    ls["escalation"] = {"type": "none"}
    ls["reimbursement"] = {"structure": "nnn"}
    ls.pop("securityDeposit", None)
    ls.pop("notes", None)
    if options is None:
        ls.pop("options", None)
    else:
        ls["options"] = options
    return ls


d["rentRoll"]["leases"] = [
    mk("L-A", "A", 1.60, [{"type": "renewal", "rentBasis": "market", "rentFloor": "last_payable_rent"}]),
    mk("L-B", "B", 1.40, [{"type": "renewal", "rentBasis": "market", "rentFloor": 1.45}]),
    mk("L-C", "C", 1.70, None),
    mk("L-D", "D", 1.60, [{"type": "renewal", "renewalTermMonths": 60, "rentBasis": "fixed", "fixedRent": 1.20, "rentFloor": 1.55}]),
]
d["rentRoll"]["vacantSuites"] = []
d["rentRoll"]["notes"] = "Synthetic renewal-floor fixture."
d["expenses"]["items"] = [{"expenseId": "E-CAM", "name": "CAM", "category": "cam", "amount": 0.5, "amountUnit": "per_sf_per_year", "recoverable": True}]
ma = d["marketAssumptions"]
ma["growth"] = {"marketRent": 0, "expenses": 0}
ma["generalVacancyPercent"] = 0
ma["creditLossPercent"] = 0
ma["leasingProfiles"] = {"warehouse": {
    "marketRent": {"amount": 1.50, "unit": "per_sf_per_month"}, "termMonths": 60,
    "escalation": {"type": "none"}, "reimbursementStructure": "nnn", "downtimeMonths": 0,
    "renewalProbabilityPercent": 100, "renewalRentPercentOfMarket": 100,
}}
d["valuation"]["dcf"]["holdPeriodYears"] = 5
d["valuation"]["purchasePrice"] = 14000000
d.pop("debt", None)
save("stress-renewal-floor", d)
with open(os.path.join(HERE, "stress-renewal-floor.ore")) as src, \
        open(os.path.join(ROOT, "engine", "golden", "coverage", "renewal-floor.ore"), "w") as dst:
    dst.write(src.read())
# 12. Per-lease rollover overrides (issue 26), the hand-checked engine fixture: a credit tenant
#    at 90% renewal, a known vacate and a profile-only control. Its expected rent is worked
#    by hand in engine/golden/rollover-overrides/run-rollover-overrides.mjs.
with open(os.path.join(ROOT, "engine", "golden", "rollover-overrides", "rollover-overrides.ore")) as f:
    d = json.load(f)
save("stress-rollover-override", d)

# 13. Overrides on top of rollover profiles and a renewal option: the first generation takes the
#    lease's override, every later rollover the profile's rolloverProfile; a vacate beats an
#    option; an option's stated rent beats a renewal-rent override while the probability override
#    still weights it; a zero-downtime and a 100% override reach the edges.
with open(os.path.join(HERE, "stress-rollover-profile.ore")) as f:
    d = json.load(f)
L100, L200, L300 = d["rentRoll"]["leases"]
L100["rollover"] = {"renewalProbabilityPercent": 95, "downtimeMonths": 0, "renewalRentPercentOfMarket": 90}
L200["rollover"] = {"vacate": True, "downtimeMonths": 5}
L300["rollover"] = {"renewalProbabilityPercent": 20, "renewalRentPercentOfMarket": 80, "downtimeMonths": 12}
save("stress-rollover-override-profile", d)

print("wrote", sorted(f for f in os.listdir(HERE) if f.endswith(".ore")))

# 14. Override edges (issue 26 check): renewal probability exactly 0, 50 and 100, zero downtime, an
#     override on a lease that never rolls inside the hold, a vacate with a leftover renewal-rent
#     value, and a probability override of 0 or 100 on a lease that holds a renewal option. Each
#     lease rolls a second time inside the hold (small_bay is a 48-month profile), which must
#     revert to the profile.
d = load("multi-tenant-infill")
base = d["rentRoll"]["leases"][0]
clones = []
def clone(lid, expiry, rollover=None, options=None, commence=None):
    c = json.loads(json.dumps(base))
    c["leaseId"] = lid
    c["suite"] = lid
    c["expirationDate"] = expiry
    if commence:
        c["commencementDate"] = commence
    c.pop("rollover", None)
    if rollover is not None:
        c["rollover"] = rollover
    if options:
        c["options"] = options
    clones.append(c)
clone("S1", "2027-06-30", {"renewalProbabilityPercent": 0, "downtimeMonths": 6})
clone("S2", "2027-09-30", {"renewalProbabilityPercent": 100, "renewalRentPercentOfMarket": 110})
clone("S3", "2027-12-31", {"renewalProbabilityPercent": 50, "downtimeMonths": 0})
clone("S4", "2028-01-31", {"downtimeMonths": 0})
clone("S5", "2040-12-31", {"renewalProbabilityPercent": 10, "downtimeMonths": 30, "vacate": True}, commence="2025-01-01")
clone("S6", "2027-03-31", {"vacate": True, "renewalProbabilityPercent": 80, "renewalRentPercentOfMarket": 120})
opt_pct = [{"type": "renewal", "noticeMonths": 6, "renewalTermMonths": 24, "rentBasis": "percent_of_market", "percentOfMarket": 85}]
opt_fix = [{"type": "renewal", "noticeMonths": 6, "renewalTermMonths": 36, "rentBasis": "fixed", "fixedRent": 1.2}]
clone("S7", "2027-08-31", {"renewalProbabilityPercent": 0}, opt_pct)
clone("S8", "2028-02-29", {"renewalProbabilityPercent": 100, "renewalRentPercentOfMarket": 70, "downtimeMonths": 3}, opt_fix)
clone("S9", "2028-05-31", {"vacate": True}, opt_fix)
d["rentRoll"]["leases"] = d["rentRoll"]["leases"] + clones
save("stress-rollover-override-edges", d)

# 15. Overrides on a fee-simple valuation (issue 26 check): the file has no lease expiries to roll,
#     so a rollover block on every lease, vacate included, must change nothing. Parity against the
#     engine, which skips the block for fee simple.
d = load("multi-tenant-infill")
d["valuation"]["interestAppraised"] = "fee_simple"
d["valuation"]["directCap"] = {"capRatePercent": 5.25, "noiBasis": "in_place"}
d["rentRoll"]["leases"][0]["rollover"] = {"vacate": True, "downtimeMonths": 40}
d["rentRoll"]["leases"][1]["rollover"] = {"renewalProbabilityPercent": 0, "renewalRentPercentOfMarket": 50}
save("stress-rollover-override-fee-simple", d)

# 16. Recovery pools (N8, #130): three buildings on two parcels and three pools with different
#     denominators. TAX covers the whole property (78,400 SF); CAM covers buildings A and B
#     (64,200 SF); INS covers parcel P2, so buildings B and C (34,900 SF). L-100 (building A) states
#     30% of TAX, excludes E-CAM and carries a 15% admin fee; L-200 (building A) is modified gross on
#     a stated base-year amount, so its pooled billing is compared with a tenant-level base; L-300
#     (building B) states 40% of INS and has an expense cap (it covers only the unpooled items).
#     Suite 400 (building C) is vacant. L-100 and L-200 roll inside the hold, so the rollover
#     recovery fractions per pool matter.
d = load("multi-tenant-infill")
d["property"]["parcels"] = [{"apn": "P1", "landAcres": 2.0, "zoning": "M-1"}, {"apn": "P2", "landAcres": 1.6, "zoning": "M-1"}]
d["property"]["buildings"] = [
    {"buildingId": "A", "name": "Building A", "buildingSF": 43500, "parcelApn": "P1"},
    {"buildingId": "B", "name": "Building B", "buildingSF": 20700, "parcelApn": "P2"},
    {"buildingId": "C", "name": "Building C", "buildingSF": 14200, "parcelApn": "P2"},
]
d["property"]["recoveryPools"] = [
    {"poolId": "TAX", "areaSF": 78400},
    {"poolId": "CAM", "areaSF": 64200, "buildings": ["A", "B"]},
    {"poolId": "INS", "areaSF": 34900, "parcels": ["P2"]},
]
pool_of = {"E-TAX": "TAX", "E-CAM": "CAM", "E-INS": "INS"}
for it in d["expenses"]["items"]:
    if it["expenseId"] in pool_of:
        it["poolId"] = pool_of[it["expenseId"]]
L100, L200, L300 = d["rentRoll"]["leases"]
L100["buildingId"] = "A"
L100["reimbursement"].update({"shares": {"TAX": 30}, "excludedExpenses": ["E-CAM"]})
L200["buildingId"] = "A"
L300["buildingId"] = "B"
L300["reimbursement"]["shares"] = {"INS": 40}
d["rentRoll"]["vacantSuites"][0]["buildingId"] = "C"
# Apply variable CAM at the CAM pool share while occupancy is below 95%.
d["expenses"]["grossUpOccupancyPercent"] = 95
next(it for it in d["expenses"]["items"] if it["expenseId"] == "E-CAM")["variable"] = True
d["marketAssumptions"]["growthCompounding"] = "monthly"
save("stress-pools", d)
