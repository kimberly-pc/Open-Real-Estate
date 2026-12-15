# ORE to REDI field crosswalk

Status: first draft, v0.2 (tracks issue #25, item G12 in
[`spec/coverage.md`](../spec/coverage.md)).

REDI (the Real Estate Data Initiative, a reporting data model developed through
PREA) standardizes the reporting layer: GP to LP, asset-level, backward-looking.
ORE standardizes the transaction layer: broker, buyer and appraiser, lease-level,
forward-looking. The two meet at the asset-summary boundary, and this page maps
that boundary field family by field family. It is the design basis for any future
`ore export-redi`; it does not itself change the format.

## How to read this page

**Sourcing.** REDI field names below are the ones already recorded in
[`spec/coverage.md`](../spec/coverage.md) (its "Standards alignment" and §9a
sections), which were taken from the REDI Data Model workbook (Guide, Data Fields
and Lists tabs) when ORE was reviewed against it. The coverage review cites v1.0;
the public draft first circulated as v0.9. No REDI field name is invented here.
Where a REDI concept is not already recorded in the repo, the row says "to be
confirmed against the published REDI dictionary" and gives no name. Every row
should be re-checked against the current published dictionary before anyone
builds an exporter on it.

**Match quality.**

| Rating | Meaning |
|---|---|
| exact | Same concept, same unit and convention; a value copies across. |
| close | Same concept; a conversion or a documented convention difference is needed. |
| partial | Overlapping but not equivalent (different grain, or one side is richer); a value can be derived or only part of it carries. |
| none | No counterpart on one side. |

**Direction.** "Input" rows map a field a producer writes into an ORE file.
"Output" rows map a value the reference engine computes from the file; those are
the rows an exporter would populate. REDI stops at the asset level, so ORE's
lease-, expense-line- and cash-flow-level content has no REDI counterpart and is
listed at the end.

## Asset identity and physical

| ORE field | REDI concept | Match | Notes |
|---|---|---|---|
| `property.propertyType` | Asset Type | close | ORE's 15-value enum and REDI's list are not the same list. Value-level mapping is to be confirmed against the REDI lists tab. |
| `property.propertySubtype` | Asset Subtype | close | Industrial subtypes below. Other asset classes are open text in ORE, so a REDI value maps only where the ORE producer used a matching word. |
| `property.address.*` | Street Address (and its city, state and postal components) | close | REDI component field names to be confirmed. ORE is US-only and splits `street1`, `street2`, `city`, `state`, `postalCode`. |
| `property.physical.yearBuilt`, `yearRenovated` | Year Built, Last Renovated | exact | Both calendar years. |
| `property.physical.clearHeightFt` | Clear Height | close | ORE defines it as the minimum clear height at the first interior column line, in feet. REDI's measurement convention and unit are to be confirmed. |
| `property.physical.buildingSF` | Net Rentable Area | partial | ORE has one `buildingSF` (total rentable area); REDI separates Gross Area from Net Rentable Area. Tracked as G10. Until then ORE's value is best read as net rentable. |
| (none yet) | Gross Area | none | G10. |
| `property.physical.unitCount` | Number of Units | close | Per coverage.md. |
| (none yet) | Cross Dock | none | A boolean in REDI; not in ORE (coverage.md, physical gaps). |
| (none; SF only by charter) | Area/Size Unit of Measurement | none | ORE is square feet and acres. REDI carries a unit field. |
| `valuation.interestAppraised` (`fee_simple`, `leased_fee`, `leasehold`) | Ownership Type (Freehold / Leasehold) | partial | ORE's three-way value mixes tenure with how leases are treated. `leasehold` maps to Leasehold; the other two both map to Freehold. |
| (none yet) | Investment Structure, Legal Ownership Share, JV Partner | none | Needed when an ORE file backs a partial-interest valuation (coverage.md). |
| `property.location.market`, `submarket` | to be confirmed against the published REDI dictionary | none (unconfirmed) | |
| `property.parcels[].apn`, `landAcres`, `zoning`; `property.siteAreaAcres` | to be confirmed against the published REDI dictionary | none (unconfirmed) | |
| `property.physical` building detail (doors, power, sprinkler, construction, yard, parking, rail) | to be confirmed against the published REDI dictionary | none (unconfirmed) | Industrial-specific; do not assume REDI carries them. |

### Industrial subtype list

REDI's industrial subtype list, as recorded in coverage.md, is Manufacturing,
Warehouse, Flex/R&D, Cold Storage, Life Science, Specialized.

| ORE `propertySubtype` (industrial) | REDI industrial subtype | Match | Notes |
|---|---|---|---|
| `manufacturing` | Manufacturing | exact | |
| `warehouse_distribution` | Warehouse | close | ORE's name adds distribution; same bucket. |
| `flex` | Flex/R&D | close | |
| `cold_storage` | Cold Storage | exact | ORE carries no temperature spec (coverage.md). |
| `life_science` (new in this change) | Life Science | exact | See the open question on `propertyType: life_science` below. |
| `truck_terminal` | Specialized (presumed) | partial | REDI has no finer value in the list recorded here; the mapping to Specialized is to be confirmed. |
| `industrial_outdoor_storage` | Specialized (presumed) | partial | Same; to be confirmed. |
| `other` | Specialized (presumed) | partial | To be confirmed. |

The `truck_terminal` and `industrial_outdoor_storage` granularity is ORE's
addition; an exporter would collapse both to the nearest REDI value.

## Purchase and valuation

| ORE field | REDI concept | Match | Notes |
|---|---|---|---|
| `valuation.purchasePrice` | Gross Purchase Price | close | `acquisitionCostsPercent` is the bridge to a net or all-in figure; REDI's Net Purchase Price definition is to be confirmed. |
| `valuation.directCap.capRatePercent` (going-in) | Going-in Cap Rate | close | Per coverage.md §9a. Confirm the NOI basis (`noiBasis`) matches REDI's definition. |
| `valuation.dcf.terminalValue.capRatePercent` | Terminal Cap Rate | close | Per coverage.md §9a. Only when `terminalValue.method` is `direct_cap`. |
| Stabilized cap rate | Stabilized Cap Rate | partial | Derivable from the reconciliation or a stabilized-premise run; ORE has no single field. |
| `valuation.dcf.discountRatePercent` | Discount Rate | exact | Per coverage.md §9a. |
| `valuation.valueDate`, `valuePremise` | to be confirmed against the published REDI dictionary | none (unconfirmed) | |
| Engine concluded value | to be confirmed against the published REDI dictionary (REDI has Valuation-domain value fields) | partial | REDI's valuation is a reported mark by a named valuer; ORE's is a computed output. Do not treat one as the other. |

## Operations (engine outputs)

These are the rows where ORE and REDI are closest. Source: coverage.md §9a.

| ORE engine output | REDI concept | Match | Notes |
|---|---|---|---|
| Engine occupancy output (leased SF over building SF) | Percent Leased | close | Coverage.md names the output `occupancy.occupancyPercent`; confirm the exact output path, and the basis (leased vs occupied) on both sides. |
| In-place rent vs market rent | Contract Rent, Market Rent (next 12 months) | close | Basis and horizon to be confirmed. |
| `leaseMetrics.waltYearsByRent` (and `BySF`) | Weighted Average Lease Term | exact | Rent-weighted is REDI's convention per the engine source; SF-weighted is also emitted. |
| `leaseMetrics.rollNext12ByRentPercent` (and `BySF`) | Lease Roll (next 12 months), % | exact | |
| (none; needs break-option dates) | Weighted Average Lease to Break | none | |
| (derivable) | Net Initial Yield, Reversionary Potential | partial | INREV-style metrics REDI carries; derivable from engine outputs, not emitted. |
| NOI, cash flows, IRR, NPV | to be confirmed against the published REDI dictionary | partial | REDI's operating-statement and return fields are period-reported actuals; ORE's are forward projections. |

## ORE content with no REDI counterpart

REDI has no lease or tenant grain. These ORE modules have nothing to map to and
would be dropped by an exporter (or summarized into the rows above):

- `rentRoll.leases[]`: tenant, suite, rent schedules, escalations,
  reimbursement structure, options, free rent, TI and commissions.
- `marketAssumptions`: leasing profiles, growth curves, downtime, renewal
  probability.
- `expenses.items[]` with `recoverable` and `controllable` flags. REDI and the
  NCREIF/PREA reporting standards carry an expense taxonomy; whether ORE's
  `category` values map one-to-one is the first thing to settle (the standards
  mapping already promised in the data dictionary).
- `valuation.dcf`, `salesComparison`, `costApproach`, `reconciliation` inputs.
- `debt` terms (REDI has a Loan domain; its grain and fields are to be
  confirmed).
- `provenance`.

## Open questions for the maintainer

1. Which REDI version is the target: the v0.9 draft or the v1.0 workbook the
   coverage review used? Row names above should be re-pinned to whichever is
   chosen.
2. Should the crosswalk live in `docs/` (this page) or `spec/redi-crosswalk.md`
   as issue #25 proposes? It is linked from both the docs index and the
   data dictionary's standards section either way.
3. `propertyType: life_science` already exists as an asset class, and REDI lists
   Life Science under industrial. The new subtype lets a file say
   `propertyType: industrial` with `propertySubtype: life_science`. Is a
   producer meant to pick one, and should the dictionary say which wins for a
   building that is both? This change documents both and does not rule.
4. Should `truck_terminal`, `industrial_outdoor_storage` and `other` all
   collapse to Specialized, or is there a finer REDI list value?
5. Is `buildingSF` net rentable, gross, or either? G10 will split it; until then
   the crosswalk assumes net rentable.
6. Is the crosswalk expected to be machine-readable (a JSON table an
   `ore export-redi` could load), or documentation only?

## Maintenance

Update this page in the same PR that changes any field it names, and re-check
its REDI column whenever REDI publishes a new dictionary version.
