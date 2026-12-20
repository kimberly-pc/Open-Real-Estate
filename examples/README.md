# ORE Example Deal Files

Synthetic deal files validating against the v0.1 schema. Run
`npm install && npm run validate` from the repo root to check them.

| File | Profile | What it exercises |
|---|---|---|
| `single-tenant-nnn.ore` | Single-tenant NNN warehouse, SoCal infill | Fixed-percent escalations, renewal option, LTV-sized amortizing debt, year-1 direct cap, forward-year terminal value, all modules |
| `multi-tenant-infill.ore` | Four-suite multi-tenant park, one vacancy | NNN / MG base-year / CPI-collar mix, free rent, vacant-suite lease-up, stabilized direct cap with 18-month near-term deductions and mark-to-market, sales comparison with adjusted comps, reconciliation, unlevered (no debt module) |
| `value-add-rollover.ore` | Below-market single tenant, near-term expiry | Mark-to-market rollover, stepped growth curve, partial-year hold (months), stabilized-at-market terminal value with buyer-assumed costs, deferred-maintenance deduction, cost approach with land comps and depreciation, interest-only bridge debt |
| `corporate-net-lease.ore` | Long-WALE corporate NNN, airport infill | Fully enumerated rent schedule (`escalation: none`) with a mid-term contractual step-DOWN that engines must honor over any escalation rule, letter-of-credit security deposit, percent-of-EGR management fee under full NNN recovery (NOI tracks rent), renewal at 100% FMV, stabilized-at-market exit cap, buyer-underwriting-style rollover friction (12-month downtime, TI/LC) |
| `covered-land-play.ore` | Above-market rent on credit, land-value exit | The reverse mark-to-market: in-place rent ~35% ABOVE market rolling down at expiry, absolute-net lease with NO expenses module, `fixed_value` terminal carrying a residual land-value derivation (FAR x $/buildable-SF grown over hold), hold period in months timed exactly to lease expiration, 95%-of-market renewal option, sales comparison on a `land_sf` unit basis, `lease.sublease` disclosure |
| `estate-mark-to-market.ore` | Seven-building multi-tenant estate, deep loss-to-lease | 25 leases with per-tenant escalation rates and mid-lease review anniversaries (schedule-step anchoring), three market-rent tiers mapped via `leases[].spaceType`, a signed-not-yet-commenced lease-up carrying its negotiated terms, 120-month monthly DCF with a stabilized-at-market terminal cap — structured on an institutional buyer model the engine was benchmarked against (`docs/design/institutional-model-benchmark.md`) |
| `small-multifamily.ore` | 12-unit walk-up apartment building | A unit-based property written one unit per lease: `total_per_month` rents, gross leases with no recoveries, three unit types mapped to leasing profiles via `spaceType`, 12-month terms with one month of turn downtime, amortizing debt. Carries the engine's `property_type_coverage` warning, which names what a unit mix would add |
| `garden-multifamily.ore` | 40-unit two-story garden apartment community, fictional Ohio town | 36 unit leases plus four vacant units, three unit types on staggered 12-month expirations with a leasing profile per type, gross leases, and four `rentRoll.otherIncome` lines: laundry (monthly, grown), covered parking, fees, and a utility pass-through that stops mid-hold, is exempt from general vacancy and ends on a date. Six-year hold, forward-year terminal cap, amortizing debt. |
| `vacant-lease-up.ore` | New 502,000 SF bulk distribution building, bought fully vacant | An empty rent roll (`leases: []`) with the whole building as a vacant suite; a `lease_up` profile (12 months to lease, first-generation TI and commissions, six months free) whose `rolloverProfile` hands every later expiry to a `bulk` profile (9 months downtime, 70% renewal); stabilized direct cap walked back through the lease-up costs; property-tax reassessment to the purchase price |

## Property-type examples (`examples/property-types/`)

Synthetic non-industrial examples exercising Step 2 of `docs/design/property-types.md`, with locked goldens under `engine/golden/property-types/` (kept separate from the top-level portfolio golden):

| File | Profile | What it exercises |
|---|---|---|
| `property-types/suburban-office.ore` | 92,000 RSF Class B suburban office, four tenants + one vacant suite | `propertyType: "office"`, `per_sf_per_year` office rents, MG base-year leases with explicit `baseYearExpenseAmount`, NNN lease with `adminFeePercent` and 4% `cumulative_compounded` controllable `expenseCap`, a free-rent month still ahead of the as-of date, renewal options (`market` and `percent_of_market`), 24-month IO debt (`termMonths` < hold), parking/load-factor disclosure in notes |
| `property-types/neighborhood-retail.ore` | 68,500 GLA grocery-anchored neighborhood retail strip, anchor + four inline shops + one vacant suite | `propertyType: "retail"`, anchor grocer with enumerated 5-year rent steps, `excludedExpenses` (`E-MGMT`, `E-ADM`), 3% `non_cumulative` controllable CAM cap, and a fixed-rent renewal option with `renewalCount: 2`; inline shops with 15% `adminFeePercent`, CPI escalation with floor/cap, free rent, and separate `anchor_grocer` / `inline_retail` leasing profiles |

### Engine warnings & edge cases surfaced by office and retail

Running both examples through the reference engine surfaces the expected `property_type_coverage` disclosures and a few practical modeling boundaries to keep in mind:

- **Office (`suburban-office.ore`):**
  - `property_type_coverage`: load factors (rentable vs usable area), dynamic expense gross-up to occupancy, and parking income are not modeled yet (disclosed in `property.notes`).
  - `market_mg_simplified`: market rollover leases using `reimbursementStructure: "mg"` are modeled with zero recoveries because a first-year base year produces near-zero early recoveries.
  - Controllable `expenseCap` is only applied to `nnn`/`nn` leases in v0.1, not to `mg` base-year leases (so MG caps are disclosed in lease notes).
  - `loan_term_lt_hold`: a 5-year loan on a 7-year hold assumes refinance on identical terms at month 60.
  - `renewal_option_below_market`: the `percent_of_market` renewal option on `L-200` prices below projected market at expiry, so the engine flags that renewal probability should be raised.
  - `expense_cap_applied`: informational note that the 4% cap on `L-300` is active.
- **Retail (`neighborhood-retail.ore`):**
  - `property_type_coverage`: percentage/overage rent and pool-level anchor recovery exclusions are not modeled yet. Per-lease `excludedExpenses` handles the anchor's own billings cleanly, while percentage-rent breakpoints and co-tenancy/exclusive-use covenants live in lease `notes`.
  - `renewal_option_multiple`: the anchor's two 5-year fixed renewal options (`renewalCount: 2`) are modeled for the first renewal only before reverting to market.
  - `renewal_option_below_market`: raised for the anchor (`L-ANCHOR`) and for `L-104`, because their renewal options price below projected market at expiry; the engine asks for a higher renewal probability.
  - `expense_cap_applied`: informational note that the anchor's 3% non-cumulative cap is active.
  - Both files author rents in `per_sf_per_year` (office/retail convention), while `ore summarize` currently normalizes summary rent display to `$/SF/mo`.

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

`lender-view/single-tenant-sizing.ore` is the single-tenant example with `debt.sizing` in place of an LTV: the loan is the smallest of an LTV, DSCR and debt-yield limit. It lives in its own folder so the portfolio golden is unchanged. Its golden is `engine/golden/sizing/`.
