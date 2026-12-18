# Warning and lint codes

<!-- Generated from spec/warnings.json by spec/build-warnings-md.mjs. Do not edit by hand; run `npm run warnings`. -->

Every code the reference engine can emit, from one machine-readable list: [`warnings.json`](warnings.json). `npm test` fails if the engine emits a code that is not listed, if a listed code cannot be emitted, or if this page is stale.

Two kinds of code exist:

- **Engine warnings** appear in `warnings[]` on a calculation result. They say the engine used a default, approximation or fallback. The result is still produced, and a warning does not make the file invalid.
- **Lint codes** come from `lint()` and are the conformance ids in [validation.md](validation.md). `error` means the file is invalid; `warning` means a default or fallback still produced a result.

## Engine warnings

| Code | Severity | Meaning | What to do |
|---|---|---|---|
| `cpi_assumption_missing` | warning | A lease escalates on CPI but marketAssumptions.growth.cpi is absent, so 0% CPI growth is used. | Add marketAssumptions.growth.cpi, or change the lease escalation type. |
| `cpi_curve_flattened` | warning | A CPI growth curve was given; the engine applies only the year-1 CPI rate to CPI escalations in every year. | Treat CPI-escalated rent as approximate beyond year 1, or state a flat CPI rate. |
| `space_type_unmapped` | warning | A space has a spaceType with no matching leasing profile; the first profile is used instead. | Add a leasing profile keyed by that spaceType, or correct the spaceType. |
| `profile_fallback` | warning | The file has several leasing profiles and a lease or vacant suite names no spaceType; the first profile is used. | Set spaceType on the lease so the intended profile applies. |
| `market_mg_simplified` | warning | A market leasing profile uses the modified-gross structure with a first-calendar-year base year; the engine models zero recoveries for market modified-gross leases. | Expect no recoveries on market modified-gross leases, or choose a different market reimbursement structure. |
| `renewal_option_multiple` | warning | A renewal option has renewalCount above 1; the option terms apply to the first renewal only, then the market profile takes over. | Model later renewals through the leasing profile, or accept the first-renewal-only treatment. |
| `renewal_option_below_market` | warning | A renewal option rent is below projected market rent at expiry, yet the renewal branch uses the market profile's renewal probability. | Raise renewalProbabilityPercent in the leasing profile to reflect a likelier exercise. |
| `market_fixed_amount_escalation` | warning | A leasing profile uses a fixed_amount escalation; the engine models it as flat rent. | Use fixed_percent escalation on market leasing profiles. |
| `schedule_starts_late` | warning | No step of a lease's rent schedule has started by an analysis month at or after the lease commencement; the earliest step is used for that month. | Add a schedule step that covers the analysis start, or check the step dates. |
| `tax_reassessment_skipped` | warning | valuation.taxReassessment is set but could not be applied (it needs valuation.purchasePrice and a real_estate_taxes expense or a matching expenseId). | Provide purchasePrice and a real_estate_taxes expense, or name the right expenseId. |
| `tax_rate_derived` | warning | The reassessment tax rate was derived from current taxes divided by purchase price, which assumes current taxes already reflect the price. | State valuation.taxReassessment.effectiveTaxRatePercent for a long-held asset. |
| `tax_reassessment_reversion` | warning | The terminal cap rate was loaded by the effective tax rate so the exit value reflects reassessment to the sale price. | No action needed; it confirms the reassessment was applied to the exit value. |
| `fee_simple_basis` | warning | interestAppraised is fee_simple, so in-place leases are replaced with market terms from the analysis start. | No action needed; use leased_fee to keep in-place lease terms. |
| `mg_stop_applied` | warning | An expense-stop recovery was computed for a modified-gross lease (share of recoverable expenses above the stop). | No action needed; it records which method priced the recovery. |
| `mg_base_year_estimated` | warning | A modified-gross base-year expense was estimated by deflating current recoverable expenses at the expense growth rate. | Provide reimbursement.baseYearExpenseAmount for precision. |
| `mg_no_base` | warning | A modified-gross lease has neither baseYear nor expenseStopPerSF, so zero recoveries are modeled. | Add baseYear or expenseStopPerSF to the lease reimbursement. |
| `expense_cap_applied` | warning | An expense cap was applied to recoverable controllable expenses (taxes, insurance and utilities are uncapped). | No action needed; it records that the lease cap changed recoveries. |
| `no_market_profile` | warning | The file has no leasing profile, so expired space produces no rent after expiry. | Add marketAssumptions.leasingProfiles to model rollover. |
| `vacant_no_profile` | warning | A vacant suite has no leasing profile and is modeled as permanently vacant. | Add a leasing profile that matches the suite spaceType. |
| `exclusions_added_back` | warning | directCap.excludeExpenseIds expenses were added back to the direct-cap basis NOI; the recovery interaction is not re-solved. | Check the direct-cap NOI if excluded expenses were recoverable. |
| `direct_cap_incomputable` | warning | The direct-cap NOI basis named in the file could not be computed, so no direct-cap value is reported. | Choose a noiBasis the file can support, or supply the missing inputs. |
| `terminal_incomputable` | warning | The terminal NOI could not be computed (or grown_purchase_price lacks a purchasePrice), so the DCF is skipped. | Set a computable terminal basis or add valuation.purchasePrice. |
| `ltv_needs_price` | warning | debt.ltvPercent needs valuation.purchasePrice, so the debt is skipped. | Add valuation.purchasePrice or size the loan another way. |
| `loan_term_lt_hold` | warning | The loan term ends before the hold period; payoff is assumed refinanced on identical terms. | Lengthen termMonths or accept the identical-terms refinance assumption. |
| `annual_timing` | warning | discountTiming is annual: cash flows are aggregated by year and discounted annually, as the file says. | No action needed; use monthly timing for a monthly discount. |
| `property_type_coverage` | warning | The property type has conventions the engine does not model yet; every lease is still computed as written. | Review the named gap before relying on the result. |
| `sf_mismatch` | warning | Leased SF plus vacant SF differs from building SF by more than 0.5%. | Correct the rent roll or the building SF. |
| `start_dates_differ` | warning | Portfolio deals have different analysis start dates; combined cash flows are aligned by analysis year index, not calendar year. | Align the analysis start dates across the deals. |
| `returns_partial` | warning | Portfolio returns cover only some deals; the rest lack a purchase price or a DCF. | Add purchase prices and valuation to the excluded deals. |

## Lint codes

| Code | Severity | Meaning | What to do |
|---|---|---|---|
| `not_object` | error | The file is not a JSON object. | Make the top level a JSON object. |
| `missing` | error | A required field or module is absent (formatVersion, property, buildingSF, rentRoll, asOfDate, or a required lease field). | Add the field at the reported path. |
| `version` | error | formatVersion is not 0.1.x. | Set formatVersion to a 0.1.x value. |
| `lease_id_duplicate` | error | A leaseId repeats an earlier lease. | Give each lease a unique leaseId. |
| `expense_id_duplicate` | error | An expenseId repeats an earlier expense item. | Give each expense item a unique expenseId. |
| `expense_ref_unknown` | error | An excluded expense, excludeExpenseIds entry or taxReassessment.expenseId does not match any expenses.items expenseId. | Fix the reference or add the expense item. |
| `option_field_mismatch` | error | A renewal-only field is set on a non-renewal option, or terminationFee on a non-termination option. | Move the field to a matching option type or remove it. |
| `option_rent_incomplete` | error | A renewal option has rentBasis fixed without fixedRent, or percent_of_market without percentOfMarket. | Add the missing rent field. |
| `rent_steps_unordered` | error | A baseRent.schedule step startDate is not after the latest earlier step. | Put the steps in strictly ascending date order. |
| `rollover_profile_unknown` | error | A leasing profile rolloverProfile is not a key of marketAssumptions.leasingProfiles. | Name an existing profile. |
| `rollover_profile_chain` | error | A rolloverProfile names a profile that sets rolloverProfile itself. | Point at a profile with no rolloverProfile. |
| `space_type_unknown` | error | A lease or vacant-suite spaceType is not a key of marketAssumptions.leasingProfiles. | Correct the spaceType or add the profile. |
| `enum_value_unknown` | error | A computed enum field holds a value its schema enum does not list. | Use one of the allowed values named in the message. |
| `space_type_without_profiles` | warning | A spaceType is present but the file has no leasing profiles, so it is descriptive only. | Add leasing profiles or drop the spaceType. |
| `leasing_profile_unused` | warning | A leasing profile prices no space and no profile names it as rolloverProfile. | Check for a missing spaceType or rolloverProfile, or remove the profile. |
| `advice` | warning | The marketAssumptions or valuation module is absent, so rollover, lease-up and valuation outputs are limited. | Add the module if those outputs are needed. |
