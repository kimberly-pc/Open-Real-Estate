# `ore import-csv`: a multifamily rent roll and expense list to `.ore`

Anyone with a unit rent roll and an expense list can produce a valid `.ore`
file. The importer reads three plain files and writes one file in the
convention of [`examples/small-multifamily.ore`](../examples/small-multifamily.ore):
one lease per unit, rents as total dollars per unit per month, gross leases,
and one leasing profile per unit type. It does not change the engine, reads no
proprietary file format, and checks its own output with the same schema and
structural rules as `ore validate`.

```bash
node validator/cli.mjs import-csv \
  --rent-roll rent-roll.csv --expenses expenses.csv --deal deal.json \
  -o deal.ore --report
node validator/cli.mjs summarize deal.ore
```

Exit code 0 means the file was written and validates; 2 means the input was
refused (the message names the file line); 1 means the generated file failed
validation. Worked fixtures: [`fixtures/import/`](fixtures/import/). Tests:
`npm run test:import`.

**Unknown is never zero.** A required value that is blank is an error that
names the row. The importer never turns a blank into `0` and never estimates a
unit's area, rent or market rent. The only values it supplies itself are the
three defaults below, and each one it applies is written to `provenance.notes`.

## Rent roll CSV

Header row required; column names are case-insensitive. An unknown column is an error.

| Column | Required | Meaning |
|---|---|---|
| `unit` | yes | Unit number. Unique within the file. Becomes `suite` and `leaseId` (`U-<unit>`). |
| `unit_type` | one of `unit_type` or `beds` | Free-text type, e.g. `2 Bed / 1 Bath`. Becomes the leasing-profile key (lower-case, underscores). Units of one type share one profile. |
| `beds` | see above | Bedroom count. Used for the type key (`studio`, `one_bed`, `two_bed`, ...) when `unit_type` is blank. |
| `baths` | no | Accepted and not carried: ORE has no bath field yet. |
| `sf` | yes | Net rentable area of the unit, in square feet, above zero. Blank is an error unless the deal file sets `missingUnitSF` to `type_average` (below). |
| `current_rent` | occupied units | In-place rent, dollars per month. Blank on an occupied unit is an error. Ignored on vacant units. `$1,450` and `(…)` forms parse. |
| `market_rent` | at least one unit per type | Market rent, dollars per month. A type's profile rent is the area-weighted average over that type's occupied and vacant units that state one. A type with none is an error; the importer will not copy in-place rent in its place. |
| `lease_start` | no | `YYYY-MM-DD` or `M/D/YYYY`. |
| `lease_end` | no | Same. |
| `status` | yes | `occupied` (also `notice`, `month_to_month`, `current`), `vacant` (also `available`), or any other word (`manager`, `model`, `down`, ...), which marks a non-revenue unit. |
| `notes` | no | Carried to the lease's or vacant suite's `notes`, after any note the importer writes. Use it to say how a figure was arrived at, e.g. that an area is estimated. |

How each status and date case is carried (with the default `leaseDatePolicy: "assume_missing"`):

- **Occupied, with a future `lease_end` (`lease_end > asOfDate`):** a lease from `lease_start` to `lease_end`. If `lease_start` is blank it is backfilled `leaseTermMonths` before `lease_end`, labeled as an importer assumption in lease `notes` and `provenance.notes`, and counted in `report.leaseStartBackfilled`.
- **Occupied, `lease_start` only (`lease_end` blank):** the expiration is assumed `leaseTermMonths` after `lease_start` (the day before the anniversary, as in the example), rolled forward by whole terms to the first end after `asOfDate`. Labeled as an importer assumption on the lease and in `provenance.notes`, and counted in `report.leaseEndRolledFromStart`.
- **Occupied, no usable dates, or `lease_end <= asOfDate`:** assumed month to month: `expirationDate` is set to one month after `asOfDate` (`addMonths(asOfDate, 1)`) and the engine rolls it at market. If `lease_start` is blank or after `asOfDate`, `commencementDate` is backfilled to `asOfDate` and counted in `report.leaseStartBackfilled`. Even when the source row uses a `month_to_month` / `mtm` status, the written dates are labeled as importer assumptions (not stated contract terms) on the lease and in `provenance.notes`, and counted in `report.monthToMonthAssumed`.
- **Vacant:** a `vacantSuites` entry with the unit's area and type; the engine leases it up at market.
- **Non-revenue:** counted in `physical.unitCount`, left out of the rent roll and of vacant suites, and stated in `provenance.notes`. When `buildingSF` is derived, its area is left out too, and `property.notes` says how much: otherwise rent-roll area would fall short of `buildingSF` and the engine's stabilized view would price the gap at market as if it were leasable. If the deal file supplies `buildingSF`, that figure is used as given.

### Strict lease-date policy (`leaseDatePolicy: "require_stated"`) and the as-of-day boundary

ORE v0.1 requires dated lease terms (`commencementDate` and `expirationDate`). When an occupied residential row omits `lease_end` or states a stale date, the compatibility behavior above supplies an assumed expiration inside year one, which causes the reference engine to roll that unit to market rent during year one.

Set `"leaseDatePolicy": "require_stated"` in `deal.json` to prevent any date assumption on occupied rows:

- Every occupied row (`occupied`, `notice`, `month_to_month`, `mtm`, `current`) must state both `lease_start` and `lease_end`, with `lease_start < lease_end` and `lease_end > asOfDate`.
- Any occupied row the default importer would repair — blank `lease_start`, blank `lease_end`, both blank, or `lease_end <= asOfDate` — is refused with exit code 2 naming the CSV line and the missing or unusable date. No `.ore` file is created, and any existing output file at `-o` is left intact.
- Vacant and non-revenue rows stay on their existing paths (their lease-date columns are not required).
- **As-of-day boundary vs. ORE's month-inclusive engine:** the reference engine models every lease as active through the calendar month of `expirationDate` (`expiry = monthIndex(expirationDate, analysisStartDate) + 1`). By contrast, the importer's usability check compares exact ISO dates (`lease_end > asOfDate`):
  - `lease_end === asOfDate` (e.g., `2030-01-01` when `asOfDate` is `2030-01-01`) fails `lease_end > asOfDate`: default mode overwrites it to `2030-02-01` (`monthToMonthAssumed`), which gives **two** in-place months (Jan and Feb) under the month-inclusive engine rather than one; `require_stated` mode refuses it because the default importer would repair it.
  - `lease_end > asOfDate` inside the as-of month (e.g., `2030-01-02` or `2030-01-31` when `asOfDate` is `2030-01-01`) passes verbatim in both modes with zero repair, and the month-inclusive engine keeps the lease active for January and rolls it starting February.

### Authoring note: choosing a policy for residential rent rolls

Use `leaseDatePolicy: "require_stated"` whenever you want the importer to guarantee that every lease expiration in the generated `.ore` file came from the source rent roll rather than an assumption. For example, on a single 1,000 SF unit with `asOfDate: 2030-01-01`, `lease_start: 2029-07-01`, `$1,000/mo` in-place rent, `$1,500/mo` market rent, `$2,400/yr` fixed insurance, 0% growth/vacancy/credit loss, 100% renewal, and 0 downtime, a stated `2034-12-31` expiry produces `$9,600` Year-1 NOI (`$15,600` stabilized), whereas leaving `lease_end` blank causes default mode to assume `2030-06-30` and lifts Year-1 NOI to `$12,600` (+31.3%) with no lint error. When importing a rent roll that legitimately contains month-to-month or undated tenancies in v0.1, either inspect `--report` (`leaseStartBackfilled`, `leaseEndRolledFromStart`, `monthToMonthAssumed`) and `provenance.notes` explicitly before relying on Year-1 NOI, or hold those files back until ORE adds native open-ended residential tenancy semantics in v0.2.

Residents are identified by unit number only (`Unit 101 resident`); the importer has no field that carries a name.

## Expenses CSV

| Column | Required | Meaning |
|---|---|---|
| `category` | yes | Source label. Mapped to an ORE category (table below). |
| `annual_amount` | yes | Dollars per year, or a percent when `unit` is `percent_of_egr`. Blank is an error. |
| `name` | no | Display name; defaults to `category`. |
| `unit` | no | `usd_per_year` (default) or `percent_of_egr` (a management fee as a percent of effective gross revenue). |
| `notes` | no | Carried to the item's `notes`. |

Every item is written `recoverable: false` (gross leases). `repairs_maintenance`, `cam` and `administrative` items are marked `controllable`; `reserves` items are marked `belowTheLine`.

| ORE category | Source labels recognised (after lower-casing and underscores) |
|---|---|
| `real_estate_taxes` | real_estate_taxes, property_tax(es), taxes, tax, re_taxes |
| `insurance` | insurance |
| `utilities` | utilities, utility, water_sewer, electric, gas |
| `repairs_maintenance` | repairs_maintenance, repairs, maintenance, turnover, turn, make_ready |
| `management_fee` | management_fee, management, mgmt, property_management |
| `administrative` | administrative, admin, general_administrative, g_a |
| `cam` | cam, contract_services, contract, landscaping, grounds, janitorial, trash, snow_removal, security, pest_control |
| `reserves` | reserves, replacement_reserves, capital_reserves, capex_reserve |
| `other` | other, and **everything else**: payroll, marketing, leasing, professional fees, and any label not listed. The label survives in the item's `name` and `notes`, and the count is reported and noted in provenance. |

## Deal JSON

Required (a missing one is an error):

`name`, `street1`, `city`, `state`, `postalCode`, `asOfDate`,
`generalVacancyPercent`, `marketRentGrowthPercent`, `expenseGrowthPercent`,
`capRatePercent`, `discountRatePercent`, `holdPeriodYears` (whole years, 1 to 30).

Optional: `county`, `yearBuilt`, `yearRenovated`, `stories`, `propertySubtype`,
`buildingSF` (otherwise the sum of the leased and leasable unit areas), `purchasePrice`,
`acquisitionCostsPercent`, `sellingCostsPercent`, `creditLossPercent`,
`missingUnitSF` (`refuse`, the default, or `type_average`: a blank unit area becomes the mean of the stated areas of units of the same type in the same file; noted on the lease and counted in provenance), `leaseDatePolicy` (`assume_missing`, the default compatibility behavior, or `require_stated`: refuse any occupied row with blank or `<= asOfDate` lease dates instead of backfilling commencements, rolling terms forward, or assuming month-to-month), `terminalCapRatePercent` (otherwise the cap rate), `turnCostPerSF` (written as
new-tenant tenant improvements), `renewalRentPercentOfMarket`, `confidentiality`,
`notes`, `preparedBy` (`name`, `organization`, `role`, `email`), `generatedAt`
(otherwise now), and `loan`:
`{ "ltvPercent" | "loanAmount", "interestRatePercent", "termMonths", "amortizationMonths"?, "interestOnlyMonths"?, "originationFeePercent"? }`.
An LTV loan needs `purchasePrice`.

Defaults applied when the deal file omits them, each recorded in `provenance.notes`:
`leaseTermMonths` 12, `downtimeMonths` 1, `renewalProbabilityPercent` 55.
(Set them in the deal file, as `leaseTermMonths`, `downtimeMonths` and
`renewalProbabilityPercent`, to state your own.)

## What the file does not carry

ORE has no place yet for other income (laundry, parking, fees), a unit mix
table, rent regulation, a unit's status beyond occupied or vacant, bath count,
deposits or concessions. A CSV column for any of them is refused as unknown
rather than silently dropped. Per-unit market rent differences inside one type
are averaged into one per-square-foot figure, which is how the format states
market rent today.
