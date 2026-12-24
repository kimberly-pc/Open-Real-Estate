# ORE Data Dictionary — v0.1 (draft)

Normative definitions live in the JSON Schema files under [`schema/`](schema/); this
dictionary restates them for human readers and adds interpretation guidance. Fields
are listed as JSON paths from the file root. **(R)** marks required fields.
Cross-field checks — references, unique ids, option fields — are in
[`validation.md`](validation.md). JSON Schema does not enforce them.

A field not listed here is an error, except a key starting with `x-`, which any
object other than a keyed map may carry and every reader ignores. See
"Unknown fields and extensions" in the [spec README](README.md).

## Root

| Field | Type | Definition |
|---|---|---|
| `$schema` | uri | Optional URL of the published ORE JSON Schema the file conforms to. Carrying it lets any reader — editor, validator, or LLM — resolve field definitions from the file alone. |
| `formatVersion` **(R)** | string | ORE format version (semver). `0.1.x` files validate against the 0.1.0 schema. |
| `property` **(R)** | object | Property module — see below. |
| `rentRoll` **(R)** | object | Rent roll module — see below. |
| `expenses` | object | Expenses module — see below. |
| `marketAssumptions` | object | Market assumptions module — see below. |
| `valuation` | object | Valuation module — see below. |
| `debt` | object | Optional debt module — see below. |
| `provenance` | object | Provenance module — see below. |

## `property`

| Field | Type | Definition |
|---|---|---|
| `name` **(R)** | string | Display name of the property. |
| `propertyType` **(R)** | enum | Asset class: `industrial`, `office`, `medical_office`, `life_science`, `retail`, `multifamily`, `student_housing`, `senior_housing`, `manufactured_housing`, `self_storage`, `data_center`, `hospitality`, `mixed_use`, `land`, `other`. The format carries all of them; what the engine models for each is in `coverage.md`, and the engine names the gap for a given file in a `property_type_coverage` warning. |
| `propertySubtype` | string | Lowercase snake_case. For `industrial`, one of `warehouse_distribution`, `manufacturing`, `flex`, `cold_storage`, `truck_terminal`, `industrial_outdoor_storage`, `other`. Open text for other asset classes until their lists are settled (e.g. `garden`, `mid_rise`, `grocery_anchored`). |
| `tenancy` | enum | `single` or `multi`, as currently operated. |
| `description` | string | Free-text narrative. |
| `notes` | string | Measurement conventions, entitlements, anything needed to interpret the module. |

### `property.address` **(R)**

| Field | Type | Definition |
|---|---|---|
| `street1` **(R)** | string | Primary street address line. |
| `street2` | string | Secondary line (suite, building). |
| `city` **(R)** | string | City. |
| `state` **(R)** | string | Two-letter USPS code, e.g. `CA`. |
| `postalCode` **(R)** | string | 5-digit ZIP or ZIP+4. |
| `county` | string | County name, without the word "County". |
| `country` | `"US"` | v0.1 is US-only. |

### `property.location`

| Field | Type | Definition |
|---|---|---|
| `latitude` / `longitude` | number | WGS 84 decimal degrees. |
| `market` | string | Metro market, e.g. "Los Angeles". |
| `submarket` | string | Submarket, e.g. "San Gabriel Valley". |

### `property.parcels[]`

| Field | Type | Definition |
|---|---|---|
| `apn` **(R)** | string | Assessor's parcel number as it appears on the assessor roll. |
| `landAcres` | number | Land area of the parcel, acres. |
| `zoning` | string | Zoning designation, e.g. `M-1`. |

`property.siteAreaAcres` (number) is the total site area; when `parcels[].landAcres`
are provided it should equal their sum.

### `property.physical` **(R)**

| Field | Type | Definition |
|---|---|---|
| `buildingSF` **(R)** | number | Total building area, SF, as the author uses it. Default denominator for per-SF metrics and pro-rata shares; descriptive only when `netRentableAreaSF` is stated. |
| `grossAreaSF` | number | Gross building area, SF (exterior measurement). Descriptive: no metric divides by it. |
| `netRentableAreaSF` | number | Net rentable area, SF, including any load factor. When present it replaces `buildingSF` as the denominator for **every** per-SF metric (per-SF expenses, `exit_price_psf`, value per SF, market rent weighting, occupancy) and for default pro-rata shares, and the `sf_mismatch` check compares the rent roll against it. Absent: `buildingSF` is used. |
| `measurementStandard` | enum | `boma_2017`, `sior`, `gross`, `other`. Declares how the areas were measured; the engine does not recompute areas. |
| `unitCount` | integer | Number of rentable units, for property counted in units (apartments, storage units, pads, beds). |
| `officeSF` | number | Office build-out, SF, included within `buildingSF`. |
| `mezzanineSF` | number | Mezzanine area, SF. |
| `clearHeightFt` | number | Minimum clear height, feet, at the first interior column line. |
| `dockHighDoors` | integer | Dock-high door count. |
| `gradeLevelDoors` | integer | Grade-level (drive-in) door count. |
| `railServed` | boolean | Active rail service. |
| `yearBuilt` / `yearRenovated` | integer | Calendar years. |
| `stories` | integer | Default 1. |
| `construction` | enum | `tilt_up`, `masonry`, `metal`, `wood_frame`, `other`. |
| `sprinkler` | enum | `esfr`, `wet`, `dry`, `none`. |
| `powerAmps` | number | Electrical service, amps. |
| `powerVolts` | string | Voltage/phase, e.g. "277/480V 3-phase". |
| `truckCourtDepthFt` | number | Truck court depth, feet, at primary loading. |
| `trailerParkingStalls` / `autoParkingStalls` | integer | Stall counts. |
| `coverageRatio` | number (decimal) | Building footprint ÷ site area, e.g. `0.45`. |
| `fencedYard` | boolean | Secured yard present. |
| `yardAcres` | number | Usable yard area, acres, when a meaningful component of value. |

### `property.buildings[]`

Optional list of buildings comprising a multi-building campus or business park. Omit for single-building properties.

| Field | Type | Definition |
|---|---|---|
| `buildingId` **(R)** | string | Stable identifier, unique within the property. Referenced by `rentRoll.leases[].buildingId`, `rentRoll.leases[].premises[].buildingId`, and `rentRoll.vacantSuites[].buildingId`. |
| `name` **(R)** | string | Display name of the building, e.g. `"Building A"` or `"North Warehouse"`. |
| `buildingSF` | number | Rentable area of this building, SF. When set on all buildings, the sum should match `property.physical.buildingSF` (lint warns above 1% variance). |
| `unitCount` | integer | Number of rentable units in this building. |
| `yearBuilt` / `yearRenovated` | integer | Calendar years. |
| `parcelApn` | string | Optional reference to a parcel APN in `property.parcels[].apn`. |
| `address` | object | Optional partial or full situs address override for multi-address sites (same fields as `property.address`, all optional; omitted fields inherit from `property.address`). |
| `notes` | string | Free-text notes on this building. |

### `property.recoveryPools[]`

Optional. A recovery pool groups recoverable expenses that share one denominator, so each lease can carry a different pro-rata share per pool (taxes by parcel, common-area costs by building group, insurance across the property). An expense joins a pool with `expenses.items[].poolId`; a lease states its share with `reimbursement.shares`. Expenses with no `poolId` keep the lease's single `proRataSharePercent`. A file with no pools is computed as before.

| Field | Type | Definition |
|---|---|---|
| `poolId` **(R)** | string | Stable identifier, unique within the property. Referenced by `expenses.items[].poolId` and the keys of `reimbursement.shares`. |
| `areaSF` **(R)** | number | Denominator of the pool's shares, SF. A lease with no stated share takes its SF inside the pool divided by this. |
| `parcels` | string[] | Optional `property.parcels[].apn` values the pool covers; a building whose `parcelApn` is listed is inside the pool. |
| `buildings` | string[] | Optional `property.buildings[].buildingId` values the pool covers. With neither `parcels` nor `buildings`, the pool covers every space. |
| `notes` | string | Free-text notes on this pool. |

Engine rules: a lease's share of a pool is `reimbursement.shares[poolId] / 100`, else (its SF in the pool) / `areaSF`, where a premises (or the lease) is in the pool when its building is. The same pool shares apply to market-let and vacant space, by SF. A lease's exclusions and admin fee apply to pooled items. A modified-gross lease compares its pooled billing with a tenant-level base (its stop, or its share of the base-year amount). `expenseCap` does not reach pooled items (the engine warns `pool_cap_not_applied`). Gross-up uses building occupancy and applies the pool share to each pooled variable item.

## `rentRoll`

| Field | Type | Definition |
|---|---|---|
| `asOfDate` **(R)** | date | Date the rent roll was struck. All leases, unit mix counts, and vacancies reflect this date. |
| `leases` | array | All leases in place. Empty array = no lease-based space occupied. Required unless `unitMix` is provided; a mixed-use file carries both. |
| `unitMix[]` | array | Unit-based rent roll summarized by unit type (apartments, student/senior housing, self-storage, manufactured housing) — see below. Required unless `leases` is provided. |
| `vacantSuites[]` | array | Vacant space available for lease-up: `buildingId` (optional reference to `property.buildings[].buildingId`), `suite`, `sf` **(R)**, `spaceType` (keys into `marketAssumptions.leasingProfiles`), `notes`. |
| `otherIncome` | object | Income that is not lease rent: `items[]` (one line per source) and `notes`. See below. |
| `notes` | string | Rent-roll-level notes (estoppel status, pending amendments). |

### `rentRoll.unitMix[]`

Compact rent roll for unit-based properties. May be used alone or alongside `leases[]` for mixed-use properties (e.g. apartments over ground-floor retail). Individual resident names must never be carried in a `.ore` file.

| Field | Type | Definition |
|---|---|---|
| `unitTypeId` **(R)** | string | Stable identifier for this unit type, unique within the file. |
| `name` **(R)** | string | Display name, e.g. `"2 Bed / 2 Bath"`. |
| `bedrooms` | number | Bedroom count (`0` for studios). Optional; omit for non-residential unit types such as self-storage. |
| `bathrooms` | number | Bathroom count. Optional. |
| `unitCount` **(R)** | integer | Total number of units of this type (min 1). |
| `averageUnitSF` | number | Average rentable area per unit, SF (> 0). |
| `occupiedUnits` **(R)** | integer | Units occupied as of `rentRoll.asOfDate` (0 ≤ `occupiedUnits` ≤ `unitCount`). |
| `inPlaceRentPerUnitPerMonth` **(R)** | number | Average in-place monthly contract rent per unit (USD/unit/mo) across occupied units as of `asOfDate`. |
| `marketRentPerUnitPerMonth` **(R)** | number | Current market monthly rent per unit (USD/unit/mo) as of `asOfDate`. |
| `rentRestriction` | enum | `market`, `affordable`, `rent_controlled`, `other` (disclosure). |
| `notes` | string | Free-text notes on this unit type. |

### `rentRoll.otherIncome.items[]`

Laundry, parking, storage, fees and pass-throughs. Each line is its own row in the NOI bridge and annual cash flows and is part of effective gross revenue. A line adds no area, is never rolled over, and sits outside the management-fee recovery gross-up: the fee is charged on it, but tenants do not reimburse that part of the fee.

| Field | Type | Definition |
|---|---|---|
| `category` **(R)** | enum | `laundry`, `parking`, `storage`, `fee`, `pass_through`, `other`. Descriptive; changes no number. |
| `amount` **(R)** | number | Income for the whole property, USD, as of the analysis start date. Not negative. |
| `amountUnit` **(R)** | enum | `total_per_year` (spread evenly over twelve months) or `total_per_month`. |
| `growth` | number | Annual growth, percent, applied once a year on the analysis anniversary. Omit for flat. |
| `endsOn` | date | Last day received. The line is earned through the month containing this date and is zero after. Omit for income that runs the whole analysis. |
| `subjectToGeneralVacancy` | boolean | Whether `generalVacancyPercent` reduces this line. Default true. Set false when the stated amount is already net of vacancy or is contracted regardless of occupancy, so vacancy is not taken twice. Credit loss applies to every line, and a `percent_of_egr` fee is charged on it on the base the fee names (`egr` after vacancy and credit loss; `scheduled_total` before them; `scheduled_rent` never includes it). |
| `notes` | string | Basis for the figure (trailing months, contract). |

### `rentRoll.leases[]`

| Field | Type | Definition |
|---|---|---|
| `leaseId` **(R)** | string | Stable identifier, unique within the file. |
| `tenant` **(R)** | object | `name` **(R)**, `dba`, `parentCompany`, `industry`, `creditNotes`. |
| `buildingId` | string | Optional reference to `property.buildings[].buildingId` for multi-building properties. Omit on single-building properties or when a lease spans multiple buildings (specify `buildingId` per entry in `premises[]` instead). |
| `suite` | string | Suite/unit identifier; optional for single-tenant. |
| `spaceType` | string | Key into `marketAssumptions.leasingProfiles`, selecting the leasing profile that prices this space at rollover. Omit when one profile applies property-wide. |
| `status` | enum | `executed` (default), `out_for_signature`, `in_negotiation`, `speculative` — see below. Reporting only. |
| `leasedSF` | number | Leased area, SF. Required unless `premises[]` is provided. Denominator for per-SF rent; numerator for pro-rata share. |
| `premises[]` | array | Individual suites or spaces covered by a multi-suite or multi-building lease — see below. Omit for single-suite leases (use flat `suite` and `leasedSF`). |
| `commencementDate` **(R)** | date | Lease commencement. May be after `rentRoll.asOfDate` (a signed-but-not-yet-commenced lease): engines model no rent, occupancy, or recoveries before commencement. |
| `expirationDate` **(R)** | date | Current expiration, reflecting executed amendments and exercised options. |
| `baseRent` **(R)** | object | Stepped rent schedule — see below. |
| `escalation` | object | Rule generating steps beyond the enumerated schedule — see below. |
| `reimbursement` **(R)** | object | Expense recovery structure — see below. |
| `freeRent[]` | array | Remaining abatement periods: `startDate` **(R)**, `endDate` **(R)** (inclusive), `percentAbated` (default 100), `abatesReimbursements` (default false), `creditedAtClosing` (default false: the seller credits the abatement to the buyer at closing, so the engine keeps it out of the hold cash flow and reports the abated base rent under `closingCredits`). Credits are counted over the engine's modelled horizon (the hold plus 36 months, at least 48): a free-rent period running past that is truncated, and free-rent months after the sale date but inside the horizon are credited in full. A TI or LC is credited only when its funding month is inside the horizon. |
| `tenantImprovements` | object | Unfunded TI: exactly one of `amountPerSF` or `totalAmount`; optional `fundingDate` (engines default to the month after `asOfDate`); optional `creditedAtClosing` (default false: the seller credits the obligation to the buyer at closing; it leaves the hold cash flow and is reported under `closingCredits`). |
| `leasingCommissions` | object | Unpaid LCs: exactly one of `amountPerSF`, `totalAmount`, or `percentOfTotalRent`; optional `fundingDate`; optional `creditedAtClosing` (default false; as for `tenantImprovements`). |
| `rollover` | object | Optional per-lease override of the leasing profile at this lease's first rollover — see `lease.rollover` below. |
| `options[]` | array | Tenant options — see below. |
| `landlordRights[]` | array | Rights the landlord holds (terminate for redevelopment, relocate the tenant) — see below. Disclosure and a terminable-SF schedule; no valuation figure uses them. |
| `securityDeposit` | object | `amount` **(R)** (USD), `form` (`cash` or `letter_of_credit`). |
| `guarantor` | string | Guarantor name, if any. |
| `outdoorAreaSF` | number | Outdoor area (yard, truck court, parking, storage) attached to the premises and not in `leasedSF`. Disclosure only: no figure uses it. |
| `excludeFromGeneralVacancy` | boolean | Default false. When true the lease's potential base rent and its expense recoveries are left out of the base the general-vacancy percent is charged on (the seller's general vacancy excluded credit tenants). In-place term only: re-let space after expiry is charged as usual. Credit loss, rent and recoveries are unchanged. |
| `sublease` | object | The prime tenant has sublet space — see below. Disclosure only. |
| `notes` | string | Anything a re-underwriter must know that structured fields cannot carry. |

### `lease.status`

Says where the lease stands. `executed` (the default) is signed by both parties;
`out_for_signature` is agreed and circulating, or signed by one party only;
`in_negotiation` is not yet agreed (for example a renewal under discussion);
`speculative` is assumed with no counterparty commitment. It is a **reporting**
field: the engine computes every lease as written, so no rent, occupancy,
recovery, NOI or value changes with `status`. When any lease is not executed the
engine output carries `leaseStatus`: lease count, leased SF, in-place annual rent
and their shares of the total, for each status, plus the non-executed lease count
and non-executed share of in-place rent. A file in which every lease is executed
(or states no status) has no `leaseStatus` block. `lint()` warns
(`lease_not_executed`) for each lease that is not executed.

### `lease.sublease`

Disclosure fields, not cash-flow drivers: the prime lease still drives rent,
recoveries, rollover, and every output. Adding or removing a `sublease` object
changes no computed number. One object per lease; when a lease has several
subtenants, describe the largest or the whole arrangement here and list the
rest in `notes`.

| Field | Type | Definition |
|---|---|---|
| `subtenant` **(R)** | object | `name` **(R)** (legal name of the subtenant), `industry`, `description` (who the subtenant is and how it uses the space). |
| `sf` | number | Square feet sublet; should not exceed the lease's `leasedSF` (not checked by the validator). Equal to it when the whole premises is sublet. |
| `primeTenantRemainsObligated` | boolean | `true` when the prime tenant stays directly liable to the landlord (the usual case); `false` when it has been released or the subtenant is recognized as the tenant. The engine runs the lease's rent either way, so if the subtenant now owes that rent, name it in `lease.tenant`. Omit when unknown. |
| `expirationDate` | date | Sublease expiration. Often earlier than the prime lease's `expirationDate`. |
| `rentKnown` | boolean | Whether the sublease rent has been disclosed to the file's author. The rent is not carried; the prime lease rent is the contract rent. |
| `notes` | string | Consent, recapture, profit-sharing, other subtenants. |

Occupancy treatment: sublet space counts as occupied, because the prime lease is
in force and its rent is owed. The engine's `occupancy.occupiedSF` and
`occupancyPercent` therefore include it, with or without a `sublease` object.
Where the prime tenant is not the occupant, a reader should flag the lease for
diligence (is the prime tenant's credit what carries the rent, and what happens
at the prime expiration if the subtenant stays?) rather than treat the space as
vacant.

### `lease.premises[]`

Individual suites or spaces under a single lease (multi-suite or multi-building). When present alongside `lease.leasedSF`, the sum of `premises[].leasedSF` should match `lease.leasedSF` (lint warns above 0.5% variance). When `lease.leasedSF` is omitted, engines sum `premises[].leasedSF`.

| Field | Type | Definition |
|---|---|---|
| `buildingId` | string | Optional reference to `property.buildings[].buildingId` for this premises. |
| `suite` **(R)** | string | Suite or unit identifier for this premises. |
| `leasedSF` **(R)** | number | Leased area of this premises, SF. |
| `spaceType` | string | Optional key into `marketAssumptions.leasingProfiles` for this premises. |
| `notes` | string | Free-text notes on this premises. |

### `lease.baseRent`

Contractual base rent as a stepped schedule. Each step applies from its `startDate`
until the next step's `startDate`, or until `expirationDate` for the last step.
Steps are in ascending date order; steps before `asOfDate` may be omitted.

| Field | Type | Definition |
|---|---|---|
| `unit` **(R)** | enum | `per_sf_per_month`, `per_sf_per_year`, `total_per_month`, `total_per_year`. Applies to every `amount` in the schedule. Per-SF units are multiplied by `leasedSF`; annual units divided by 12 for monthly cash flows. |
| `schedule[]` **(R)** | array | Steps of `{ startDate, amount }`, min 1. |

> **Why an explicit unit?** Rents are quoted per unit per month for apartments, and industrial rents are quoted per-SF-per-month in some
> markets and per-SF-per-year in others. ORE never infers the convention — the file
> states it, so every engine computes the same cash flow.

### `lease.escalation`

Rule for generating rent steps **not** enumerated in `baseRent.schedule`. If the
schedule enumerates every step through expiration, omit this or use type `none`.
When present, engines apply the rule starting one frequency-interval after the last
enumerated step's `startDate`, through expiration. Enumerated steps are always
authoritative over generated ones.

> **Anchoring mid-lease escalation anniversaries.** Because generated steps are
> timed off the last enumerated step's `startDate`, a rent roll struck mid-lease
> anchors correctly by dating that step at the *most recent escalation date* (not
> `asOfDate`) with the current rent. Example: current rent $15.68/SF/yr, last
> bumped September 2025 on a 12-month cycle — a schedule step of
> `{"startDate": "2025-09-01", "amount": 15.68}` puts every future bump on the
> lease's true September anniversary. Institutional rent rolls state this as a
> "first/next review date"; this pattern carries it without a dedicated field.

| Field | Type | Definition |
|---|---|---|
| `type` **(R)** | enum | `fixed_percent`, `fixed_amount`, `cpi`, `none`. |
| `rate` | number | Percent per interval (required for `fixed_percent`), e.g. `3.5`. |
| `amount` | number | Amount per interval in `baseRent.unit` (required for `fixed_amount`). |
| `frequencyMonths` | integer | Months between escalations, default 12. |
| `cpiFloorPercent` / `cpiCapPercent` | number | CPI collar per interval (`cpi` only). Engines use the CPI growth assumption from `marketAssumptions`. |

### `lease.reimbursement`

| Field | Type | Definition |
|---|---|---|
| `structure` **(R)** | enum | `nnn` — tenant reimburses pro-rata share of all recoverable expenses. `nn` — as `nnn`, except landlord retains roof/structure. `mg` — tenant reimburses increases over a base year or expense stop. `gross` — no reimbursement. |
| `shares` | object | Tenant's share in percent of each recovery pool, keyed by `property.recoveryPools[].poolId`. A pool with no entry takes the lease's SF in the pool over the pool's `areaSF`. |
| `proRataSharePercent` | number | Tenant's share, percent. Defaults to `leasedSF / ` the area basis `× 100` (`netRentableAreaSF` when stated, else `buildingSF`). |
| `baseYear` | integer | MG base year (provide this **or** `expenseStopPerSF`, not both). |
| `baseYearExpenseAmount` | number | Actual building-level annual recoverable expenses in the base year. Optional companion to `baseYear`; when present the engine uses it as the MG base instead of deflating current expenses (removes the estimate warning). When it is absent the engine deflates the file's current recoverable expenses; with `valuation.taxReassessment` on, that estimate uses the property tax as the file states it, not the reassessed tax, because the base year predates the sale. |
| `baseYearExpenseIds[]` | string[] | Hybrid recovery, MG leases only. `expenseId`s the base year (or stop) applies to; every other recoverable item, including a recoverable percent fee, is recovered net from the first month. `baseYearExpenseAmount` then means the base-year total of these items only. Absent or empty: the base year applies to all recoverable items (unchanged). Ignored, with a warning, on a non-MG lease. |
| `expenseStopPerSF` | number | MG expense stop, USD/SF/yr. |
| `adminFeePercent` | number | Admin/management markup on recoverable expenses, percent. The engine adds it as additional recovery income on top of the tenant's recoverable-expense share (e.g. `15` = the tenant reimburses 115% of its share). |
| `expenseCap` | object | Annual cap on growth of the tenant’s recoverable **controllable** expenses (NNN/NN): `capPercent` **(R)**, `basis` (`cumulative_compounded` default / `cumulative` / `non_cumulative`), optional `baseYearControllableAmount` (else the controllable level at analysis start is the base), optional `excludedExpenseIds[]` (`expenseId`s this lease's cap does not apply to: they leave this lease's controllable pool and pass through uncapped, so each lease can define controllable its own way; the base, the ceiling and the capped excess all use the same reduced pool). Non-controllable expenses are uncapped. |
| `grossUpOccupancyPercent` | number | Gross-up provision, percent occupancy (NNN/NN). The tenant's share of expense items flagged `variable` is computed as if the building were at least this occupied: recoverable amount × (this percent ÷ actual occupancy) when occupancy is lower, with `adminFeePercent` applied on top. Recoveries only; the landlord's actual expense is unchanged. `0` turns it off for this lease; absent falls back to `expenses.grossUpOccupancyPercent`. Applies to in-place leases; space re-leased after expiry recovers actual expenses. |
| `excludedExpenses[]` | string[] | `expenseId`s this lease excludes from recovery, overriding expense-level flags. |

### `lease.rollover`

Optional per-lease override of the leasing profile (the profile named by the lease's
`spaceType`), for the lease's **first rollover only**, its expiry. A credit tenant at
90% renewal probability, a known vacate, a below-market renewal on one suite: set it
here instead of building a single-lease profile. Each field present replaces the
profile's value for that one event; absent fields inherit from the profile. Every
later rollover, on both the renewal and the new-tenant branch, reverts to the profile
(or to its `rolloverProfile` when it names one). Without the block the lease behaves
exactly as before. A fee-simple valuation has no expiry, so the block is not used there.

| Field | Type | Definition |
|---|---|---|
| `vacate` | boolean | `true`: the tenant is known to leave. The renewal branch is suppressed entirely (probability 0), including any renewal option on the lease; the space re-lets after the downtime. |
| `renewalProbabilityPercent` | number | 0–100. Replaces the profile's renewal probability for the first rollover. Ignored when `vacate` is true (lint warns). |
| `downtimeMonths` | number | Vacant months before the new-tenant lease starts, replacing the profile's downtime for the first rollover. |
| `renewalRentPercentOfMarket` | number | Renewal rent as percent of market at expiry (above 0), replacing the profile's for the first rollover. When the lease holds a renewal option with a stated rent, the option's rent governs and this is not used (the engine warns `rollover_renewal_rent_option_governs`). |
| `notes` | string | Free text. |

### `lease.options[]`

The reference engine models **renewal** options: at the lease's expiry the renewal
branch of rollover uses the option's stated rent (`fixed` or `percent_of_market`,
capped at market — a rational tenant won't renew above market) and `renewalTermMonths`,
instead of the generic market-leasing assumptions. A `market`-basis renewal stays on
the generic path unless it carries a `rentFloor` (below). Renewal *probability* remains the market profile's
`renewalProbabilityPercent`; when an option is below market the engine warns that real
exercise is likely higher. termination/expansion/purchase/ROFR/ROFO are carried for
diligence and do not yet affect cash flows. Renewal-only fields
(`renewalTermMonths`, `renewalCount`, `rentBasis`, `fixedRent`, `percentOfMarket`,
`rentFloor`) are rejected on any other option type, and `terminationFee` is rejected except on
`termination`. `fixedRent` is required when `rentBasis` is `fixed`;
`percentOfMarket` is required when `rentBasis` is `percent_of_market`.

| Field | Type | Definition |
|---|---|---|
| `type` **(R)** | enum | `renewal`, `termination`, `purchase`, `expansion`, `right_of_first_refusal`, `right_of_first_offer`. Renewal options carry modelable economics (above); the rest are disclosed for diligence. |
| `noticeMonths` | number | Required notice before the option date. |
| `noticeDaysMin` / `noticeDaysMax` | number | Notice window as a range in days before the option date: `noticeDaysMin` is the least notice the tenant must give, `noticeDaysMax` the most it may give (180 and 270: no less than 180 and no more than 270 days before). Disclosure only; `noticeDaysMin` must not exceed `noticeDaysMax` (`option_notice_range_inverted`). Independent of `noticeMonths`. |
| `earliestExerciseDate` | date | Earliest effective date. |
| `renewalTermMonths` | integer | Renewal term length (renewal only). |
| `renewalCount` | integer | Successive renewals on these terms, default 1. |
| `rentBasis` | enum | `market`, `fixed`, `percent_of_market`. |
| `fixedRent` | number | Renewal rent in the lease's `baseRent.unit` (when `fixed`). |
| `percentOfMarket` | number | E.g. `95` (when `percent_of_market`). |
| `rentFloor` | `"last_payable_rent"` or number | A lease clause that renewal rent is "market, but not less than" a floor (renewal only). `last_payable_rent`: the lease's contract rent in its final month, before free-rent abatement. A number: a rent in the lease's `baseRent.unit`, from 0 to 1,000,000,000 (a larger or non-finite floor is rejected by the schema, and the engine ignores a floor that works out non-finite). The engine prices the renewal branch at max(floor, base), where base is market x the profile's `renewalRentPercentOfMarket` (`market` basis) or the option rent capped at market (`fixed`, `percent_of_market`); the floor is exact, not capped at market. The floor applies to the first renewal only and to the renewal branch only; the new-tenant branch is unchanged. When the floor binds the engine warns `renewal_floor_binds`: a rational tenant may not renew above market, so renewal probability may be overstated. |
| `terminationFee` | number | USD payable on exercise (termination only). |
| `notes` | string | Terms structured fields cannot carry. |

### `lease.landlordRights[]`

Rights held by the landlord, as opposed to the tenant `options[]`. The reference
engine reports them and a terminable-SF schedule (`landlordRights` in the engine
output, present only when a lease declares a right). It does not assume a right is
exercised: no rent, expense, vacancy, value or return changes whether or not
`landlordRights` is present. Exercise scenarios are not modelled.

| Field | Type | Definition |
|---|---|---|
| `type` **(R)** | enum | `termination_redevelopment` (landlord may end the lease to redevelop), `termination_other` (landlord may end the lease for another stated reason; say which in `notes`), `relocation` (landlord may move the tenant; the lease continues). |
| `noticeDays` | integer | Days of notice. The right takes effect this many days after it is exercised. Default 0. |
| `earliestExerciseDate` | date | Earliest date the landlord may give notice. When omitted, or before the analysis start, the right may be exercised from the analysis start. |
| `terminationFee` | number | USD the landlord pays the tenant on exercise, for this lease. Omit when none is stated. |
| `landlordPaysCosts` | boolean | True when the landlord pays the tenant's moving or relocation costs. Omit when the lease is silent. |
| `notes` | string | Terms the structured fields cannot carry. |

Engine report. A termination right takes effect at `earliestExerciseDate` (or the
analysis start) plus `noticeDays`. A lease's **break date** is the earliest such date
among its termination rights, and only when it falls before the lease's
`expirationDate`; a right that would take effect on or after expiry never shortens
the lease (lint warns when `earliestExerciseDate` itself is not before expiry).
Relocation is counted but is not a break. The report gives rights by type, the
leased SF and in-place rent that is terminable, a cumulative schedule by analysis
year (month granularity, like every other date in the engine), and the **weighted
average lease to break**, which is WALT with each break lease's remaining term cut
at its break date.

## `expenses`

Operating expense schedule. Amounts are annualized as of `rentRoll.asOfDate` and grow
per `marketAssumptions.growth.expenses` unless an item carries its own override.

| Field | Type | Definition |
|---|---|---|
| `items[]` **(R)** | array | Expense items — see below. Min 1. |
| `capitalItems[]` | array | One-time or dated capital expenditures — see below. Excluded from NOI and tenant recoveries and deducted below NOI in cash flows and DCF, unless an item sets `amortizationYears` (then an operating expense, optionally recoverable). |
| `grossUpOccupancyPercent` | number | Building default gross-up, percent occupancy (above 0, up to 100). Items flagged `variable` are billed to recovering (NNN/NN) leases as if the building were at least this occupied. Recoveries only. A lease's `reimbursement.grossUpOccupancyPercent` overrides it. Absent: no gross-up. |
| `notes` | string | Schedule-level notes (source statements, normalization adjustments). |

### `expenses.items[]`

| Field | Type | Definition |
|---|---|---|
| `expenseId` **(R)** | string | Stable identifier, unique within the file. Referenced by `lease.reimbursement.excludedExpenses`. |
| `name` **(R)** | string | Display name, e.g. "Real Estate Taxes". |
| `category` | enum | `real_estate_taxes`, `insurance`, `cam`, `repairs_maintenance`, `utilities`, `payroll`, `marketing`, `turnover`, `management_fee`, `administrative`, `reserves`, `other`. For cross-file comparability and standards mapping. |
| `amount` **(R)** | number | Annual amount in `amountUnit`, as of `rentRoll.asOfDate`. |
| `amountUnit` **(R)** | enum | `total_per_year` (USD/yr), `per_sf_per_year` (USD per area-basis SF per yr), `per_unit_per_year` (USD per unit per yr, multiplied by `property.physical.unitCount`, or the sum of `rentRoll.unitMix[].unitCount` when it is omitted), `percent_of_egr` (a percent fee, the conventional management fee; `amount` is the percent value, e.g. `2.5`; the base is `percentOf`, by default effective gross revenue after general vacancy and credit loss). |
| `poolId` | string | Optional reference to `property.recoveryPools[].poolId`. A pooled recoverable item is recovered at each lease's share of the pool (`reimbursement.shares`), not at `proRataSharePercent`. Ignored on a `percent_of_egr` item. |
| `percentOf` | enum | Base a `percent_of_egr` item is charged on; only valid with that `amountUnit`. `egr` (default): effective gross revenue, after general vacancy and credit loss, the same figure the engine reports as `effectiveGrossRevenue`. `scheduled_rent`: scheduled base rent, before vacancy and credit loss. `scheduled_total`: scheduled base rent plus expense recoveries plus other income, before vacancy and credit loss. A fee is never negative: where the base falls below zero, the fee is zero. Use it to match what the source document says the fee is charged on. A `recoverable` fee is recovered from tenants on top of the base it is charged on, but only the share charged on lease revenue: tenants do not reimburse a fee on other income. It is reimbursed by NNN and NN leases, and by MG leases that have an active base year or stop (each at its pro-rata share, on top of the fixed-expense recovery; the stated base-year amount and stop cover fixed expenses only). A lease that lists a `percent_of_egr` item in `excludedExpenses` does not reimburse the fee. |
| `recoverable` **(R)** | boolean | Recoverable from tenants, subject to each lease's reimbursement structure and exclusions. |
| `controllable` | boolean | Whether the item is a controllable expense (cap-eligible). Default by category when omitted: taxes/insurance/utilities non-controllable, all else controllable. Only matters with a lease `expenseCap`. |
| `variable` | boolean | Varies with occupancy, so eligible for gross-up (see `grossUpOccupancyPercent`). Default false; only matters with a gross-up stated and `recoverable`. |
| `belowTheLine` | boolean | Excluded from NOI but included in cash flow (conventionally capital reserves). Default false. |
| `growthOverridePercent` | number | Item-specific annual growth, percent. No effect on `percent_of_egr` items, which float with revenue. |
| `growthStepMonth` | integer 1-12 | Calendar month (1 = January) in which this item's growth steps, overriding `marketAssumptions.growth.stepMonth`; for example 7 for property tax reassessed each July. Applies to the expense growth curve or to `growthOverridePercent`. Default: `growth.stepMonth`, else the analysis anniversary. No effect on `percent_of_egr` items. |

### `expenses.capitalItems[]`

One-time or multi-month dated capital expenditures (roof replacement, HVAC, exterior renovation, sitework). Excluded from NOI, recoveries, direct-cap basis NOI, and terminal NOI; deducted below NOI in cash flows, DCF, returns, and cumulative yield on cost.

An item with `amortizationYears` is the exception: it is charged straight-line as an operating expense (in NOI, and in the direct-cap year-1 basis while it amortizes), and with `recoverable: true` tenants reimburse it through their recovery structure. It is not also deducted below NOI.

**Direct capitalization does not deduct them.** If a direct cap value should reflect a capital project, add a `valuation.directCap.adjustments[]` entry (category `capital_costs`). Timing is by calendar month: an item dated before the analysis start month is in no cash flow (`capital_item_before_start`), without a DCF only the first 12 months are reported (`capital_item_after_horizon`), and with a DCF an item running past the hold period is excluded from the DCF cash flows (`capital_item_after_hold`). Each case produces a warning; an item whose timing cannot be read is modeled as $0 and the engine says so (`capital_item_unreadable_span`).

| Field | Type | Definition |
|---|---|---|
| `itemId` **(R)** | string | Stable identifier, unique within `expenses.capitalItems`. |
| `name` **(R)** | string | Display name, e.g. "Full Roof Replacement" or "Parking Lot Repave". |
| `category` | enum | `roof`, `hvac`, `exterior`, `interior_renovation`, `structural`, `sitework`, `seismic`, `tenant_base_building`, `other`. |
| `startMonth` | integer | 1-indexed analysis month when expenditure starts (month 1 = `valuation.analysisStartDate`). Provide `startMonth` (with optional `endMonth`) OR `date`, not both. |
| `endMonth` | integer | 1-indexed inclusive final analysis month (`>= startMonth`). Defaults to `startMonth`. When `> startMonth`, the base amount is spread evenly across months `[startMonth..endMonth]`. |
| `date` | date | ISO date (`YYYY-MM-DD`) for a single-month capital outlay, mapped to its analysis month relative to `valuation.analysisStartDate`. Provide `date` OR `startMonth`, not both. |
| `amount` **(R)** | number | Capital expenditure amount (`>= 0`) in `amountUnit`, in today's dollars as of `analysisStartDate`. |
| `amountUnit` | enum | `total` (USD lump sum, default), `per_sf` (USD per `property.physical.buildingSF`), `per_unit` (USD per `property.physical.unitCount`; a file that uses it without `unitCount` is invalid). |
| `escalate` | boolean | When `true`, each monthly outlay grows with `marketAssumptions.growth.expenses` (annual compounding on anniversaries) to the month incurred. Default `false`. |
| `amortizationYears` | number | `> 0`. Spread the amount straight-line over this many years as an operating expense instead of a below-NOI outlay: `amount / (years x 12)` a month from the item's first month. The item is then in NOI (and in the direct-cap year-1 basis while it amortizes) and is not also deducted below NOI. `escalate` is ignored. Omit for a below-NOI outlay. |
| `recoverable` | boolean | Only with `amortizationYears`. `true`: the amortized charge joins the recoverable pool and tenants reimburse it through their recovery structure (never cap-eligible). Default `false`. |
| `notes` | string | Free-text notes on scope, bid source, or timing. |

## `marketAssumptions`

| Field | Type | Definition |
|---|---|---|
| `asOfDate` | date | When the assumptions were struck. Defaults to `rentRoll.asOfDate`. |
| `growth` **(R)** | object | `marketRent` **(R)**, `expenses` **(R)**, `cpi` — each a growth curve (below). `cpi` required if any lease escalates on CPI. Optional `stepMonth` (integer 1-12, 1 = January): the calendar month in which the `marketRent` and `expenses` curves step. Default: the month of the analysis start, so growth compounds on each anniversary of the start. With `stepMonth` set, the first step falls the next time that month begins (1 to 12 months after the start; a start month equal to `stepMonth` waits a full year) and the k-th step applies the curve's rate for analysis year k, so a mid-year start gets a short first year at the unstepped level. Lease escalations, including CPI, keep their own anniversaries, as does the base-year deflation estimate. |
| `growthCompounding` | enum | `annual_anniversary` (default) steps growth once a year on the analysis anniversary or the configured step month. `monthly` accrues the current curve year's rate smoothly. At k months into the year the factor equals the last anniversary factor × (1+rate)^(k/12). Both conventions agree on each anniversary when the annual step month matches the analysis start month. This applies to `growth.marketRent`, `growth.expenses` and expense `growthOverridePercent`. Lease escalations (including CPI) keep their own anniversaries. Monthly accrual ignores `growth.stepMonth` and the per-item `growthStepMonth`. |
| `generalVacancyPercent` | number | Percent of potential gross revenue, in addition to explicit downtime and abated (free) rent. Engines must not double-count downtime months or abated rent: the allowance is the percent of potential gross revenue less the potential rent already not collected, floored at zero, so a fully abated month carries no general vacancy. A lease with `excludeFromGeneralVacancy` is left out of both amounts. Default 0. |
| `creditLossPercent` | number | Percent of revenue remaining after general vacancy, so the two compound: EGR = gross x (1 - general vacancy) x (1 - credit loss). Default 0. |
| `leasingProfiles` | map | Leasing profiles keyed by space type (min 1) — see below. Keys are matched by `leases[].spaceType` and `vacantSuites[].spaceType`; spaces without a `spaceType` use the file's first profile. Optional for unit-mix-only properties. |
| `unitMixAssumptions` | object | Revenue and turnover assumptions for `rentRoll.unitMix[]` — see below. |

### `marketAssumptions.unitMixAssumptions`

Assumptions governing unit-mix revenue streams. Omitted fields default to the values shown.

| Field | Type | Definition |
|---|---|---|
| `lossToLeaseBurnOffMonths` | integer | Months over which the initial gap between market rent and in-place rent burns off linearly. Default `12`; `0` means zero loss to lease. |
| `concessionsPercent` | number | Rent concessions as a percent of gross potential rent. Default `0`. |
| `nonRevenueUnitsPercent` | number | Allowance for model, employee, and down units as a percent of gross potential rent. Default `0`. |
| `annualTurnoverPercent` | number | Percent of total units turning over per year (used with `turnCostPerUnit`). Default `0`. |
| `turnCostPerUnit` | number | Make-ready / unit turn cost in USD per turned unit as of analysis start, grown on `marketAssumptions.growth.expenses` and deducted below NOI. Default `0`. |

**Growth curve:** either a flat annual rate in percent (`3.0`), or a stepped array of
`{ fromYear, annualPercent }` where `fromYear` is the 1-based analysis year and each
entry applies until the next. The first entry must have `fromYear: 1`. Growth
for market rent and expenses follows the compounding and step settings above.

### `marketAssumptions.leasingProfiles.<spaceType>`

At each lease expiration, engines blend the renewal and new-tenant outcomes by
`renewalProbabilityPercent`.

A space's profile (its `spaceType`, or the first profile) prices the **first
lease generated** for that space: the lease-up of a vacant suite, or the first
rollover of an in-place lease (both of its outcomes). If that profile sets
`rolloverProfile`, every rollover after that first generated lease uses the named
profile instead. Underwriters usually keep these apart: a lease-up profile with
long downtime and first-generation TI and LC, and a general profile for every
expiry after that.

```json
"leasingProfiles": {
  "lease_up": { "downtimeMonths": 24, "renewalProbabilityPercent": 0, "rolloverProfile": "general", "...": "..." },
  "general":  { "downtimeMonths": 9,  "renewalProbabilityPercent": 75, "...": "..." }
}
```

Without `rolloverProfile`, a vacant suite on `lease_up` would take 24 months of
downtime at every later expiry too, and `general` would never be used (lint warns:
`leasing_profile_unused`).

| Field | Type | Definition |
|---|---|---|
| `marketRent` **(R)** | object | `amount` **(R)** + `unit` **(R)** (`per_sf_per_month` or `per_sf_per_year`). As of `asOfDate`, grown by `growth.marketRent` thereafter. |
| `termMonths` **(R)** | integer | Market lease term. |
| `escalation` | object | Same shape as `lease.escalation`. Defaults to none. |
| `reimbursementStructure` | enum | `nnn` (default), `nn`, `mg`, `gross`. MG market leases use the first calendar year of the new lease as base year. |
| `baseYearExpenseIds[]` | string[] | Hybrid recovery for an `mg` profile: the `expenseId`s the market lease's base year applies to (tenant pays its share of their increase over their level in the lease's first month); every other recoverable item, including a recoverable percent fee, is recovered net. Absent or empty on an `mg` profile: market MG leases recover nothing (unchanged). Ignored unless `reimbursementStructure` is `mg`. |
| `downtimeMonths` **(R)** | number | Vacant months before a new-tenant lease commences. Not applied to renewals. |
| `renewalProbabilityPercent` **(R)** | number | 0–100. 100 disables new-tenant outcomes; 0 disables renewals. |
| `newTenant` / `renewal` | object | Leasing costs per outcome: `tiPerSF`, `lcPercentOfRent`, `freeRentMonths` — all default 0. |
| `renewalRentPercentOfMarket` | number | Renewal rent as percent of market, default 100. |
| `rolloverProfile` | string | Key of the profile used at every rollover after the first lease this profile generates (see above). Must name another profile, and that profile must not set `rolloverProfile` itself: one step, no chains. Omitted: this profile applies at every rollover. |

## `valuation`

Carries inputs for all four approaches: income (DCF and direct capitalization),
sales comparison, and cost. Each method listed in `methods` requires its parameter
object. Reference engine v0.1 computes DCF and direct cap; sales comparison and cost
inputs travel as structured, auditable disclosure until engine support lands.

| Field | Type | Definition |
|---|---|---|
| `analysisStartDate` **(R)** | date | First day of analysis month 1; conventionally `rentRoll.asOfDate`. All growth, downtime, and discounting measure from here. |
| `valueDate` | date | Effective date of value if different (retrospective/prospective). |
| `interestAppraised` | enum | `leased_fee` (default — subject to in-place leases), `fee_simple` (unencumbered: engines value as if every lease rolled to market at analysis start), `leasehold`. |
| `valuePremise` | enum | `as_is` (default), `as_stabilized`, `as_complete` — state assumed dates/conditions in notes. |
| `purpose` | enum | `acquisition`, `disposition`, `financing`, `appraisal`, `internal`, `other`. |
| `methods` **(R)** | array | Any of `dcf`, `direct_cap`, `sales_comparison`, `cost` (min 1, unique). |
| `purchasePrice` | number | USD. When present, engines report IRR/NPV against it; when absent, concluded value only. |
| `acquisitionCostsPercent` | number | Closing costs, percent of price, added to initial outflow. Default 0. |
| `taxReassessment` | object | Opt-in property-tax reassessment on transfer (Prop 13). `effectiveTaxRatePercent` (else derived from current tax ÷ price), `reassessOnAcquisition` (default true — tax resets to price × rate from analysis start), `reassessAtReversion` (default true — terminal cap loaded by the tax rate so the exit reflects the buyer’s reassessment to sale price), `expenseId` (default: the real_estate_taxes item). Needs `purchasePrice`. Only the one targeted line is reassessed: charges that do not reassess belong in their own expense item (see “Prop 13 with non-reassessed direct charges” below), and `reassessAtReversion` should be written out in the file, not left to its default. |
| `reconciliation` | object | Final conclusion across approaches — see below. |

### Prop 13 with non-reassessed direct charges

A Prop 13 tax bill has two parts. The **ad valorem** part is levied on assessed value, so a sale reassesses it to price × levy rate. **Direct charges** (special assessments and similar line items on the same bill) are not levied on value and do not reassess. `taxReassessment` reassesses exactly one expense line, so model the two parts as two lines:

```json
"expenses": {
  "items": [
    { "expenseId": "E-TAX", "name": "Ad valorem property tax", "category": "real_estate_taxes",
      "amount": 300000, "amountUnit": "total_per_year", "recoverable": true,
      "growthOverridePercent": 2 },
    { "expenseId": "E-DIRECT", "name": "Direct charges", "category": "other",
      "amount": 60000, "amountUnit": "total_per_year", "recoverable": true,
      "controllable": false, "growthOverridePercent": 2 }
  ]
},
"valuation": {
  "purchasePrice": 40000000,
  "taxReassessment": {
    "expenseId": "E-TAX",
    "effectiveTaxRatePercent": 1.1,
    "reassessOnAcquisition": true,
    "reassessAtReversion": true
  }
}
```

(The snippet shows only the fields that matter; the amounts are illustrative.) How each piece behaves on the engine today:

- **`expenseId` targets the ad valorem line.** `E-TAX` is replaced from the analysis start by price × rate: 40,000,000 × 1.10% = 440,000 in year 1, then grows at its own `growthOverridePercent` (2%). `E-DIRECT` is a separate item and stays at its stated 60,000, growing at 2%; the reassessment never touches it. Give `E-DIRECT` `category: other` (not `real_estate_taxes`, which is what the default target looks for) and `controllable: false` (a non-controllable item is outside a lease `expenseCap`; `other` would otherwise default to controllable). Whether either line is recoverable follows the leases, as for any expense.
- **Set `effectiveTaxRatePercent` to the full levy**: the 1% basic rate plus voter-approved rates. Do not leave it to be derived. The derived rate is the targeted line’s current amount ÷ `purchasePrice`; for a long-held asset that is the old assessment over a new price, which is meaningless, and the engine says so with a `tax_rate_derived` warning. The rate is a levy rate on assessed value, so it covers the ad valorem part only: the direct charges stay out of it.
- **`reassessAtReversion` is a choice; write it out.** Default `true`: the direct-cap terminal value is `(terminal NOI + the seller’s tax on the targeted line) ÷ (exit cap + rate)`, which removes the seller’s tax and charges the buyer price × rate instead. `E-DIRECT` stays in terminal NOI and is capitalised as it is, which is the point of keeping it a separate line. `false`: the exit is plain terminal NOI ÷ exit cap, i.e. the buyer inherits the going-in reassessed tax and no second reassessment is assumed. The size and even the direction of the effect depend on the price against the stated tax: on the figures above, `true` gives an exit value about 10% higher than `false`, and on the multi-tenant example at its own price about 1.7% lower. So the file should say which it means. It applies to the `direct_cap` terminal method only, and with the default `true` the engine adds a `tax_reassessment_reversion` warning.
- **Growth steps on analysis anniversaries.** Both lines compound each year on the anniversary of the analysis start. Practice often steps direct charges in January and the ad valorem tax in July.

**What N4 (#126) adds once it lands.** The proposal there is `growth.stepMonth` (1-12, default the analysis start month) and `expenses.items[].growthStepMonth`, so that `E-TAX` could step every July and `E-DIRECT` every January instead of both on the anniversary. Those fields are not on main yet, so do not put them in a file today: the schema rejects unknown fields. Nothing else in the pattern above changes when they arrive; the two-line split, the rate and `reassessAtReversion` stay as written, and only the step month of each line becomes settable.

### `valuation.dcf`

| Field | Type | Definition |
|---|---|---|
| `holdPeriodYears` / `holdPeriodMonths` **(R)** | integer | Exactly one. Years (1–30) for calendar holds; months (1–360) for exits timed to lease events. Reversion occurs at the end of the final period. |
| `discountRatePercent` **(R)** | number | Annual rate applied to unlevered operating cash flows. |
| `reversionDiscountRatePercent` | number | Separate rate for the reversion where terminal risk is priced differently. Defaults to `discountRatePercent`. |
| `discountTiming` | enum | `monthly` (default): cash flows at the equivalent monthly rate ((1+r)^(1/12)−1). `annual`: year-end aggregation. Declared so every engine produces the identical NPV. |
| `irrConvention` | enum | `monthly_compounded` (default): IRR solved on the monthly cash flows and annualized by compounding, (1+monthly rate)^12−1. `annual_cash_flows`: monthly flows summed into year-end flows (month t falls in year ceil(t/12), as for `discountTiming` `annual`) and the IRR solved directly on that annual series. The two differ on identical cash flows, so the file declares which it reports. Independent of `discountTiming`. A portfolio IRR follows the convention only when every included deal declares `annual_cash_flows`. |
| `periodConvention` | enum | `end` (default) or `mid` period discounting (mid is common in appraisal DCF). Reversion always discounts from the end of the final period. |
| `terminalValue` **(R)** | object | How gross reversion value is computed — see below. |

### `valuation.dcf.terminalValue`

| Field | Type | Definition |
|---|---|---|
| `method` **(R)** | enum | `direct_cap`: capitalize terminal NOI. `exit_price_psf`: `exitPricePerSF` × building SF. `fixed_value`: stated value. `grown_purchase_price`: purchase price compounded at `annualAppreciationPercent`. Each method's parameter is conditionally required. |
| `capRatePercent` | number | Terminal cap rate (required for `direct_cap`). |
| `noiBasis` | enum | `forward_year` (default): the 12 months after sale. `trailing_year`: the 12 months before. `stabilized_at_market`: all space at market rent/structure at exit — strips residual below-market leases from terminal NOI (the lease-to-market exit). |
| `deductBelowTheLineItems` | boolean | Capitalize NOI net of reserves. Default false; declared so engines agree. |
| `exitPricePerSF` / `fixedValue` / `annualAppreciationPercent` | number | Parameter for the respective method. |
| `sellingCostsPercent` | number | Percent of gross reversion, default 0. |
| `deductUnfundedObligations` | boolean | Deduct outstanding TI/LC and remaining free rent on leases extending past sale — the buyer-assumed-costs adjustment. Default false. |

### `valuation.directCap`

| Field | Type | Definition |
|---|---|---|
| `capRatePercent` **(R)** | number | Overall capitalization rate. |
| `noiBasis` **(R)** | enum | `year1`: forward 12 months per the full assumption set. An income line or lease that ends inside that year is capitalized at its partial-year amount. `in_place`: annualized contractual rent less annualized expenses, no rollover or lease-up. `stabilized_at_market`: all space at market — the fee-simple / lease-to-market basis, typically paired with `markToMarket` and `nearTermAdjustments` to walk back to as-is leased-fee value. `trailing12` / `custom`: the stated `customNOI` (required for both). |
| `customNOI` | number | Stated annual NOI for `custom`/`trailing12` bases. |
| `applyGeneralVacancy` | boolean | Apply general vacancy / credit loss in the basis NOI. Default true. |
| `deductBelowTheLineItems` | boolean | Capitalize NOI net of reserves. Default false. |
| `excludeExpenseIds[]` | string[] | Expense items excluded from the capped NOI (e.g. owner-specific costs a buyer won't inherit). |
| `nearTermAdjustments` | object | Deduct near-term costs from the capped value — the bridge from stabilized to as-is. `periodMonths` **(R)** (e.g. 18); toggles `includeDowntimeLostRent`, `includeFreeRent`, `includeTI`, `includeLC` (all default true); optional `discountRatePercent` to take deductions at PV instead of face. |
| `markToMarket` | object | Leased-fee adjustment: PV of (contract − market) rent differentials through each lease's expiration, added (above-market) or deducted (below-market). `discountRatePercent` **(R)**. Presence enables it. |
| `adjustments[]` | array | Explicit lump sums: `name` **(R)**, `type` **(R)** (`deduction`/`addition`), `amount` **(R)** (positive USD; type carries the sign), `category` (`deferred_maintenance`, `capital_costs`, `leasing_costs`, `excess_land`, `entitlements`, `other`). |

### `valuation.salesComparison`

| Field | Type | Definition |
|---|---|---|
| `unitBasis` **(R)** | enum | `building_sf` (improved property), `land_sf` / `land_acre` (land-driven product, e.g. IOS). |
| `comparables[]` **(R)** | array | Min 1 — see below. |
| `concludedValuePerUnit` **(R)** | number | Concluded value per unit after reconciling the adjusted comps. |
| `indicatedValue` | number | Concluded × subject units; stated so files are self-checking. |

### `valuation.salesComparison.comparables[]`

| Field | Type | Definition |
|---|---|---|
| `salePrice` **(R)** / `saleDate` **(R)** | number / date | Transaction facts. |
| `name`, `address` | — | Comp identification (`street1`, `city`, `state`). |
| `buildingSF`, `landAcres` | number | Size in the relevant basis. |
| `pricePerUnit`, `adjustedPricePerUnit` | number | Unadjusted and post-adjustment unit prices, stated for self-checking. |
| `capRatePercent` | number | Going-in cap at sale — supports cap rate extraction. |
| `occupancyPercentAtSale`, `yearBuilt`, `clearHeightFt`, `condition` | — | Comparability facts. |
| `propertyRights` | enum | Interest conveyed: `fee_simple`, `leased_fee`, `leasehold`. |
| `financingNotes` | string | Non-market financing / conditions-of-sale color. |
| `adjustments[]` | array | `factor` **(R)** from the standard elements of comparison (`property_rights`, `financing`, `conditions_of_sale`, `market_conditions` (time), `location`, `size`, `age_condition`, `clear_height`, `loading`, `site_coverage`, `yard`, `other`), plus exactly one of `percentAdjustment` (signed) or `amountPerUnitAdjustment` (signed USD/unit), and `rationale`. |
| `source` | string | Verification source. |

### `valuation.costApproach`

| Field | Type | Definition |
|---|---|---|
| `landValue` **(R)** | object | Exactly one of `amount` (USD) or `perAcreAmount` (× `siteAreaAcres`); optional `landComparables[]` (`salePrice` **(R)**, `saleDate` **(R)**, `landAcres` **(R)**, `zoning`). |
| `improvements` **(R)** | object | Exactly one of `replacementCostNew` (USD) or `replacementCostNewPerSF` (× `buildingSF`); `costBasis` (`replacement` default / `reproduction`); `costSource` free text; `siteImprovementsCost` (paving, fencing, yard, rail); `indirectCostsPercent`; `entrepreneurialProfitPercent`. |
| `depreciation` | object | `physicalDeteriorationPercent`, `functionalObsolescencePercent` (e.g. inadequate clear height), `externalObsolescencePercent`, plus age-life inputs `effectiveAgeYears` / `economicLifeYears`. Percents apply to RCN + site improvements. |
| `indicatedValue` | number | Land + depreciated improvements (+ profit); stated for self-checking. |

### `valuation.reconciliation`

| Field | Type | Definition |
|---|---|---|
| `concludedValue` **(R)** | number | Final value conclusion, USD. |
| `concludedValuePerSF` | number | Stated for self-checking. |
| `primaryMethod` | enum | Approach given most weight. |
| `exposureTimeMonths` / `marketingTimeMonths` | number | Appraisal context. |

## `debt` (optional)

Single fixed-rate loan; waterfalls and floating rates are out of scope for v0.1.
Size by `loanAmount`, `ltvPercent`, or `sizing` (stated lender constraints). `loanAmount` and `ltvPercent` are mutually exclusive.

| Field | Type | Definition |
|---|---|---|
| `loanAmount` | number | USD. |
| `ltvPercent` | number | Percent of `valuation.purchasePrice` (which must be present when sizing by LTV). |
| `interestRatePercent` **(R)** | number | Fixed annual rate. |
| `rateType` | `"fixed"` | v0.1 is fixed-only. |
| `termMonths` **(R)** | integer | From `fundingDate`. If shorter than the hold, engines assume payoff refinanced on identical terms. |
| `amortizationMonths` | integer | E.g. 360. Omit for interest-only through the term. |
| `interestOnlyMonths` | integer | IO period before amortization begins. Default 0. |
| `originationFeePercent` | number | Percent of loan amount, deducted from proceeds. Default 0. |
| `fundingDate` | date | Defaults to `analysisStartDate`. |
| `sizing` | object | Lender sizing constraints; see below. |

### `debt.sizing` (optional)

States the tests a lender sizes a loan against, so a file can ask what loan it supports instead of stating an amount. The engine computes the largest loan each stated constraint allows. With no `loanAmount` or `ltvPercent`, the smallest result is the loan, and it drives debt service and levered returns. With one of them, that loan stands and each constraint is reported as a test of it: `passes`, and `headroom` (maximum loan less stated loan; negative = over the limit). Output: `debt.sizing` in the engine result, which names `bindingConstraint` (`ltv`, `dscr` or `debtYield`; ties go in that order).

The tests run on the NOI this file's model produces, on the basis `noiBasis` names. A lender's own NOI (vacancy and management-fee floors, reserves, tenant haircuts) is not modeled; see the open design question in the issue that proposed this module.

| Field | Type | Definition |
|---|---|---|
| `noiBasis` **(R)** | enum | `year1` (first twelve months) or `stabilized_at_market`. |
| `maxLTVPercent` | number | Maximum loan-to-value, percent. Needs `valueBasis`. |
| `valueBasis` | enum | `purchase_price` or `concluded_value`. Required with `maxLTVPercent`. |
| `minDSCR` | number | Minimum DSCR as a multiple (1.25 = 1.25x). Needs `dscrDebtService`. |
| `dscrDebtService` | enum | `interest_only` (interest at the test rate) or `amortizing` (level payment over the test amortization, regardless of the loan's own interest-only period). Required with `minDSCR`. |
| `dscrRatePercent` | number | Test rate, percent. Defaults to `interestRatePercent`. |
| `dscrAmortizationMonths` | integer | Test amortization. Defaults to `amortizationMonths`; an amortizing test with neither is the lint error `sizing_amortization_missing`. |
| `minDebtYieldPercent` | number | Minimum debt yield (NOI over loan), percent. |

At least one of `maxLTVPercent`, `minDSCR`, `minDebtYieldPercent` is required. Engine output also reports `actual`: LTV, DSCR (on the test's debt service) and debt yield at the loan used.

What the limits do not do:

- A DSCR or debt-yield limit carries no price cap. When the engine sizes a loan above `valuation.purchasePrice`, it keeps the sized loan and reports the warning `sized_loan_above_price`.
- `concluded_value` may be the producer's own stated figure (`valuation.reconciliation.concludedValue`); `concluded.source` in the output says which.
- `year1` NOI excludes expense items marked `belowTheLine` (conventionally capital reserves).
- There is no loan-to-cost limit and no lesser-of-price-or-value test.

## `provenance`

| Field | Type | Definition |
|---|---|---|
| `generatedAt` **(R)** | date-time | When the file was produced (ISO 8601 with timezone). |
| `generatedBy` **(R)** | object | `name` **(R)**, `organization`, `role` (`listing_broker`, `buyer`, `appraiser`, `owner`, `lender`, `other`), `email`, `phone`. |
| `software` | object | `name`, `version` of the tool that wrote the file. |
| `sourceDocuments[]` | array | `name` **(R)**, `type` **(R)** (`lease`, `lease_amendment`, `rent_roll`, `operating_statement`, `budget`, `tax_bill`, `offering_memorandum`, `site_plan`, `estoppel`, `other`), `date`, `description`. Listed for diligence; documents do not travel in the file. |
| `contacts[]` | array | `name` **(R)**, `organization`, `role` (free text), `email`, `phone`. |
| `confidentiality` | string | Confidentiality statement or NDA reference. |

## Standards mappings

Mappings to NCREIF PREA Reporting Standards and REDI field definitions will be added
field-by-field, anchored on `expenses.items[].category` and the valuation parameters,
before v0.1.0 is tagged.
