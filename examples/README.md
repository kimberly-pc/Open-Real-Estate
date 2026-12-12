# ORE Example Deal Files

Synthetic deal files validating against the v0.1 schema. Run
`npm install && npm run validate` from the repo root to check them.

| File | Profile | What it exercises |
|---|---|---|
| `single-tenant-nnn.ore` | Single-tenant NNN warehouse, SoCal infill | Fixed-percent escalations, renewal option, LTV-sized amortizing debt, year-1 direct cap, forward-year terminal value, all modules |
| `multi-tenant-infill.ore` | Four-suite multi-tenant park, one vacancy | NNN / MG base-year / CPI-collar mix, free rent, vacant-suite lease-up, stabilized direct cap with 18-month near-term deductions and mark-to-market, sales comparison with adjusted comps, reconciliation, unlevered (no debt module) |
| `value-add-rollover.ore` | Below-market single tenant, near-term expiry | Mark-to-market rollover, stepped growth curve, partial-year hold (months), stabilized-at-market terminal value with buyer-assumed costs, deferred-maintenance deduction, cost approach with land comps and depreciation, interest-only bridge debt |
| `corporate-net-lease.ore` | Long-WALE corporate NNN, airport infill | Fully enumerated rent schedule (`escalation: none`) with a mid-term contractual step-DOWN that engines must honor over any escalation rule, letter-of-credit security deposit, percent-of-EGR management fee under full NNN recovery (NOI tracks rent), renewal at 100% FMV, stabilized-at-market exit cap, buyer-underwriting-style rollover friction (12-month downtime, TI/LC) |
| `covered-land-play.ore` | Above-market rent on credit, land-value exit | The reverse mark-to-market: in-place rent ~35% ABOVE market rolling down at expiry, absolute-net lease with NO expenses module, `fixed_value` terminal carrying a residual land-value derivation (FAR x $/buildable-SF grown over hold), hold period in months timed exactly to lease expiration, 95%-of-market renewal option, sales comparison on a `land_sf` unit basis, sublease disclosure via tenant notes |
| `estate-mark-to-market.ore` | Seven-building multi-tenant estate, deep loss-to-lease | 25 leases with per-tenant escalation rates and mid-lease review anniversaries (schedule-step anchoring), three market-rent tiers mapped via `leases[].spaceType`, a signed-not-yet-commenced lease-up carrying its negotiated terms, 120-month monthly DCF with a stabilized-at-market terminal cap — structured on an institutional buyer model the engine was benchmarked against (`docs/design/institutional-model-benchmark.md`) |
| `small-multifamily.ore` | 12-unit walk-up apartment building | A unit-based property written one unit per lease: `total_per_month` rents, gross leases with no recoveries, three unit types mapped to leasing profiles via `spaceType`, 12-month terms with one month of turn downtime, amortizing debt. Carries the engine's `property_type_coverage` warning, which names what a unit mix would add |
| `vacant-lease-up.ore` | New 502,000 SF bulk distribution building, bought fully vacant | An empty rent roll (`leases: []`) with the whole building as a vacant suite; a `lease_up` profile (12 months to lease, first-generation TI and commissions, six months free) whose `rolloverProfile` hands every later expiry to a `bulk` profile (9 months downtime, 70% renewal); stabilized direct cap walked back through the lease-up costs; property-tax reassessment to the purchase price |
| `mixed-use-apartments.ore` | 12-unit walk-up with one ground-floor retail space | A full operating statement for a small multifamily property: every new expense category (`payroll`, `contract_services`, `regulatory_fees`, `professional_fees`, `special_assessments`), a `basis` on every line, using each of `actual`, `estimated`, `pro_forma`, `budget` and `unknown`, and a flat direct assessment on its own line so `valuation.taxReassessment` resets the property-tax line and leaves the assessment alone. The NNN retail lease carries a controllable-expense cap, which excludes the assessment by category default |

These files double as the engine's golden-file inputs. All data is synthetic; no
file describes a real property, tenant, or transaction. `corporate-net-lease.ore`,
`covered-land-play.ore`, and `estate-mark-to-market.ore` follow the assumption
*structure* of institutional acquisition underwriting (contract rent schedules,
terminal value methodology, rollover friction), which is why their conventions
read like a working deal model rather than a textbook. The estate file's
structure comes from a buyer model the engine was benchmarked against; its
location, sizes, rents, dates, costs, and tenants were all replaced before
publication (see `docs/design/institutional-model-benchmark.md`). Each `.ore` file is a single
self-contained JSON document — every module travels in the one file.
