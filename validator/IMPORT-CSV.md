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
three defaults below, each written to `provenance.notes`, and the lease dates it
has to assume (below), each labelled on the lease.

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
| `status` | yes | `occupied` (also `notice`, `month_to_month`, `mtm`, `current`), `vacant` (also `available`), or any other word (`manager`, `model`, `down`, ...), which marks a non-revenue unit. |
| `notes` | no | Carried to the lease's or vacant suite's `notes`, after any note the importer writes. Use it to say how a figure was arrived at, e.g. that an area is estimated. |

How each status and date case is carried (with the default `leaseDatePolicy: "assume_missing"`):

- **Occupied, `lease_end` after the as-of date:** a lease from `lease_start` to `lease_end`. If `lease_start` is blank it is set `leaseTermMonths` before `lease_end`, or to the as-of date when that would fall later (an occupied unit has commenced by then). The lease notes say `Assumed commencementDate`.
- **Occupied, `lease_end` blank (with or without a `lease_start`), or on or before the as-of date:** assumed month to month. `commencementDate` is the stated `lease_start` if it is on or before the as-of date, otherwise the as-of date. `expirationDate` is one month after the as-of date. The lease notes begin `Assumed month to month: ` and give the reason. This also applies when the status is `month_to_month` or `mtm`: the written dates are the importer's, not stated contract terms.
- **Vacant:** a `vacantSuites` entry with the unit's area and type; the engine leases it up at market.
- **Non-revenue:** counted in `physical.unitCount`, left out of the rent roll and of vacant suites, and stated in `provenance.notes`. When `buildingSF` is derived, its area is left out too, and `property.notes` says how much: otherwise rent-roll area would fall short of `buildingSF` and the engine's stabilized view would price the gap at market as if it were leasable. If the deal file supplies `buildingSF`, that figure is used as given. A non-revenue status with a positive `current_rent` is treated as occupied, with the source status in the lease notes.

### What an assumed date does to the numbers

ORE 0.1 requires dated lease terms, so a month-to-month lease is written to end one month after the as-of date, and the reference engine then rolls the unit to market within months. **Where market rent is above in-place rent this raises year-1 NOI over what the sitting tenancy pays, and lint reports nothing.**

For example: one 1,000 SF unit, as-of date `2030-01-01`, `lease_start` `2029-07-01`, $1,000 a month in place, $1,500 market, $2,400 a year of insurance, no growth, vacancy or credit loss, 100% renewal, no downtime. A stated `lease_end` of `2034-12-31` gives $9,600 year-1 NOI ($15,600 stabilized). A blank `lease_end` gives $14,600.

So the importer reports every assumed date:

- the command prints the number of assumed dates and the unit ids (to stderr when the file goes to stdout);
- `--report` carries `monthToMonthAssumed` and `leaseStartBackfilled`, with the ids in `monthToMonthUnits` and `commencementAssumedUnits`;
- `provenance.notes` states both counts;
- a row that states both dates with the start after a lease_end that has already passed is still written month to month (the value is unchanged), counted in `dateContradictions` (ids in `dateContradictionUnits`), printed as a warning line, and named in `provenance.notes`. A stated future start and end raises no warning;
- each affected lease is labelled in its `notes`.

### Refusing instead: `leaseDatePolicy: "require_stated"`

Set `"leaseDatePolicy": "require_stated"` in the deal file to assume no lease date:

- Every occupied row must state both `lease_start` and `lease_end`, with `lease_start` before `lease_end` and `lease_end` after the as-of date.
- Any other occupied row is refused with exit code 2, naming the CSV line and the missing or unusable date. No file is created, and an existing file at `-o` is left as it was.
- Vacant and non-revenue rows need no lease dates.

### The as-of-day boundary

The importer compares exact dates, while the reference engine treats a lease as in place through the whole calendar month of `expirationDate`. With an as-of date of `2030-01-01`:

- `lease_end` of `2030-01-01` is not after the as-of date, so by default it is replaced by `2030-02-01` (two months in place, January and February), and `require_stated` refuses it;
- `lease_end` of `2030-01-02` or `2030-01-31` is kept as stated in both modes, and the unit rolls from February.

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
`missingUnitSF` (`refuse`, the default, or `type_average`: a blank unit area becomes the mean of the stated areas of units of the same type in the same file; noted on the lease and counted in provenance), `leaseDatePolicy` (`assume_missing`, the default: assume and label, as above; or `require_stated`: refuse instead), `terminalCapRatePercent` (otherwise the cap rate), `turnCostPerSF` (written as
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
