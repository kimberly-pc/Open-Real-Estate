# Where ORE stops: the layers on either side

ORE is the transaction layer: the underwriting inputs for **one property**, the
calculation assumptions needed to value it, and a record of who produced the file
and from what. The README's [Where ORE fits](../README.md#where-ore-fits) says
when in a deal's life that is useful. This note says where the edge of the format
is, and for each neighbouring kind of data, where the hand-off happens and what
would join the two.

Positioning is the same as everywhere in this repo: each neighbour is described
on its own terms. ORE does not replace any of them, does not read or write any
proprietary file format, and a crosswalk is only ever to an open, published model.

## What an ORE file carries

- **Property facts that underwriting needs**: identity, location, parcels, and the
  physical characteristics that move value (`property`).
- **The income side for one property as of one date**: the rent roll and vacant
  suites (`rentRoll`), the operating expense schedule (`expenses`).
- **Assumptions that travel with the data**: growth, vacancy, credit loss, leasing
  profiles (`marketAssumptions`), and the valuation method inputs (`valuation`),
  so any conforming engine reproduces the same outputs from the same file.
- **Optional simple loan terms** (`debt`), enough for levered returns.
- **Provenance**: who produced the file, when, and from which source documents
  (`provenance`).

## What it deliberately does not carry

Anything that is a different job from valuing one property on one date: the
marketing record of a property, the general ledger, work orders and tenant
ledgers, the full text of a lease, a loan's servicing history, geometry of the
building or the parcel, energy meter data, and portfolio or fund roll-ups. Each
has its own data model. ORE holds the few fields the valuation needs from each and
points to the rest, usually through `notes` or `provenance.sourceDocuments`.

## How to read the sections below

Each neighbour has the same five parts. **Hand-off** is the point at which data
leaves one model and enters the other. **Crosswalk** says whether a mapping
document exists, is needed, or is not worth writing. **Owner** is who would
maintain it; ORE only owns the ORE side. The tables map at category level on
purpose: a field-by-field mapping belongs in the crosswalk document for that
neighbour, written against the neighbour's published definitions.

Property-level joins today rest on `property.parcels[].apn` and
`property.address`. There is no shared property identifier in the schema; whether
to add an optional list of external identifiers is an open question on
[issue #51](https://github.com/graham1776/Open-Real-Estate/issues/51) and needs
its own issue before any schema change.

---

## 1. Listing and availability data

- **Neighbour.** The marketing record that comes before a deal file: asking price
  or rent, available space, broker contacts, marketing status.
- **Hand-off.** When a listed property becomes a deal. ORE takes the facts needed
  to underwrite it; the marketing status and the listing's own history stay in the
  listing record.
- **Crosswalk.** Needed; none exists in this repo. The category is small enough
  that a short table may be all it takes.
- **Owner.** The listing data's own standards body or publisher for their side;
  ORE for the ORE side.

| ORE field | Neighbour concept (category) |
|---|---|
| `property.address`, `property.parcels[].apn` | property location and identifier |
| `rentRoll.vacantSuites[].suite`, `.sf`, `.spaceType` | available space |
| `valuation.purchasePrice` | asking or contract price |
| `provenance.contacts[]` | listing agent or contact |
| `provenance.sourceDocuments[]` | the marketing package the data came from |

Not in ORE: marketing status, days on market, listing history, asking rent as a
listing attribute (ORE carries market rent as an assumption, in
`marketAssumptions.leasingProfiles`).

## 2. Investor and fund reporting standards

- **Neighbour.** The reporting layer after a deal closes: a periodic, portfolio-level,
  backward-looking data set an owner sends to its investors. Open examples are the
  NCREIF PREA Reporting Standards and the REDI data model.
- **Hand-off.** From an ORE file to a reporting record at the property level, once
  the property is held.
- **Crosswalk.** Tracked in
  [issue #25](https://github.com/graham1776/Open-Real-Estate/issues/25); not
  repeated here. [`spec/coverage.md`](../spec/coverage.md) already notes where an
  ORE element lines up with a reporting concept.
- **Owner.** The standards body for its model; ORE for the ORE side.

| ORE field | Neighbour concept (category) |
|---|---|
| `property.propertyType`, `property.propertySubtype` | property type classification |
| `property.physical.buildingSF`, `property.physical.unitCount` | area and unit counts |
| `rentRoll.asOfDate`, `rentRoll.leases[].leasedSF` | occupancy and leased area at a date |
| `expenses.items[].category` | operating expense categories |
| `valuation.valueDate`, `valuation.reconciliation.concludedValue` | reported value at a date |

Not in ORE: fund, investor and entity structure, period-by-period actuals,
ownership share, performance attribution.

## 3. Property and building physical data models

- **Neighbour.** Catalogues of a building's physical attributes, as published by
  industry bodies and public agencies.
- **Hand-off.** ORE carries the physical facts that change value. A fuller physical
  record, such as a condition assessment, stays with its owner.
- **Crosswalk.** Partly needed. The area-measurement question (gross versus rentable
  area, and the measurement standard) is tracked in
  [`spec/coverage.md`](../spec/coverage.md) section 2.
- **Owner.** The publisher of the physical model; ORE for the ORE side.

| ORE field | Neighbour concept (category) |
|---|---|
| `property.physical.buildingSF`, `.officeSF`, `.mezzanineSF` | building area |
| `property.physical.clearHeightFt`, `.dockHighDoors`, `.gradeLevelDoors`, `.truckCourtDepthFt` | industrial building features |
| `property.physical.yearBuilt`, `.yearRenovated`, `.stories`, `.construction` | age and construction |
| `property.physical.sprinkler`, `.powerAmps`, `.powerVolts` | building systems |
| `property.siteAreaAcres`, `property.physical.coverageRatio` | site |

## 4. Lease abstract data

- **Neighbour.** A structured summary of what a lease says, made for lease
  administration and audit. It usually follows each lessor's or abstracting
  service's own layout; no single open standard is assumed here.
- **Hand-off.** ORE holds the *economic* terms an engine can compute from. The
  clause text, notice mechanics and exceptions stay in the abstract or the lease.
- **Crosswalk.** Useful but only once a published open abstract layout exists to
  map to. Until then, `notes` on the lease and `provenance.sourceDocuments[]` are
  the pointer back to the abstract.
- **Owner.** Whoever publishes the abstract layout.

| ORE field | Neighbour concept (category) |
|---|---|
| `rentRoll.leases[].tenant`, `.suite`, `.leasedSF` | parties and premises |
| `.commencementDate`, `.expirationDate` | term |
| `.baseRent.schedule`, `.escalation` | rent and escalations |
| `.reimbursement` | recoveries and expense pass-throughs |
| `.freeRent`, `.tenantImprovements`, `.leasingCommissions` | concessions and leasing costs |
| `.options[]` | renewal, termination and other options |
| `.securityDeposit`, `.guarantor` | security |

## 5. Accounting and chart of accounts

- **Neighbour.** The ledger an owner keeps: accounts, periods, actuals. Charts of
  accounts differ by owner and by accounting framework.
- **Hand-off.** An ORE `expenses.items[]` entry is an underwriting amount (an
  annual figure with a category), not a ledger line. The ledger is one possible
  source of it, named in `provenance.sourceDocuments[]`.
- **Crosswalk.** Not needed as a standard; a mapping from an owner's chart of
  accounts to ORE's categories is the owner's own work. ORE's category list is
  deliberately short.
- **Owner.** The owner or its accountant.

| ORE field | Neighbour concept (category) |
|---|---|
| `expenses.items[].category` | expense account group (taxes, insurance, utilities, and so on) |
| `expenses.items[].amount`, `.amountUnit` | period total or rate |
| `expenses.items[].belowTheLine`, category `reserves` | operating versus capital items |
| `rentRoll.asOfDate` | accounting date of the source figures |

## 6. Property-management operational data

- **Neighbour.** Day-to-day records: tenant ledgers, work orders, charges, meter
  and vendor data.
- **Hand-off.** A rent roll as of one date is exported from operations into
  `rentRoll`; the operational history stays where it is. This is the "next" step in
  the README: keeping the file current after closing.
- **Crosswalk.** Worth writing if an open operational model emerges; none is
  assumed here.
- **Owner.** The operator.

| ORE field | Neighbour concept (category) |
|---|---|
| `rentRoll.asOfDate` | snapshot date |
| `rentRoll.leases[].suite`, `.tenant.name`, `.leasedSF` | occupancy record |
| `rentRoll.vacantSuites[]` | vacant units or suites |
| `expenses.items[]` | operating expense summary |

Not in ORE: tenant ledgers, delinquency, work orders, service history.

## 7. Loan, mortgage and securitisation data

- **Neighbour.** Two different things. A loan record (terms, servicing, covenants)
  and the periodic investor reporting that securitised loans carry, where trade
  bodies publish reporting packages.
- **Hand-off.** ORE's `debt` block carries simple terms for levered returns. A
  term sheet, loan agreement or servicing record is the source and is referenced
  from `provenance.sourceDocuments[]`.
- **Crosswalk.** Not planned. Debt waterfalls and servicing data are out of scope
  for ORE (see [CLAUDE.md](../CLAUDE.md) section 6).
- **Owner.** The lender, servicer or reporting body.

| ORE field | Neighbour concept (category) |
|---|---|
| `debt.loanAmount`, `.ltvPercent` | principal and leverage |
| `debt.interestRatePercent`, `.rateType` | rate terms |
| `debt.termMonths`, `.amortizationMonths`, `.interestOnlyMonths` | term and amortisation |
| `debt.originationFeePercent`, `.fundingDate` | fees and timing |

## 8. Market data and comparables

- **Neighbour.** Rent, vacancy and sale-comparable data, produced by many
  publishers under many licences.
- **Hand-off.** ORE carries the *assumption* used (a growth rate, a market rent in
  a leasing profile) or the comparables a valuer chose, each with a `source`. The
  data set itself is not copied in.
- **Crosswalk.** Not needed; sources differ per file and are cited in the file.
- **Owner.** The data publisher.

| ORE field | Neighbour concept (category) |
|---|---|
| `marketAssumptions.leasingProfiles`, `.growth.marketRent` | market rent assumptions |
| `marketAssumptions.generalVacancyPercent`, `.creditLossPercent` | vacancy and credit loss assumptions |
| `valuation.salesComparison.comparables[]` | sale comparables |
| `valuation.salesComparison.comparables[].source` | where the comparable came from |
| `property.location.market`, `.submarket` | market geography labels |

## 9. Geospatial and parcel data

- **Neighbour.** Parcel boundaries and zoning layers kept by local governments,
  and open geospatial formats (for example GeoJSON, IETF RFC 7946, and standards
  from the Open Geospatial Consortium).
- **Hand-off.** ORE carries the parcel number and a point. The geometry stays in
  the parcel layer and is joined on the parcel number.
- **Crosswalk.** Not needed for geometry. The join key is the parcel number, which
  each jurisdiction formats its own way; ORE stores it as given.
- **Owner.** The county or other local authority.

| ORE field | Neighbour concept (category) |
|---|---|
| `property.parcels[].apn` | parcel identifier |
| `property.parcels[].zoning`, `.landAcres` | zoning and land area |
| `property.location.latitude`, `.longitude` | point location |
| `property.address` | postal address |

## 10. Building-information models

- **Neighbour.** Three-dimensional models of a building's geometry and components,
  such as the open IFC interchange format maintained by buildingSMART.
- **Hand-off.** None in practice. A model describes the building as designed or as
  built; an ORE file needs a handful of totals from it (areas, stories, year).
- **Crosswalk.** Not needed. A producer reads those totals from the model and
  writes them to `property.physical`.
- **Owner.** The model's author.

| ORE field | Neighbour concept (category) |
|---|---|
| `property.physical.buildingSF`, `.stories` | quantities derived from a model |
| `property.physical.yearBuilt` | project completion |

## 11. Energy and sustainability disclosure

- **Neighbour.** Energy use and emissions data reported under public benchmarking
  and disclosure programs, and voluntary frameworks. Programs and thresholds vary
  by jurisdiction.
- **Hand-off.** ORE has no energy fields. The cost of utilities is in
  `expenses.items[]` (category `utilities`); a disclosure record is a different
  document about the same building.
- **Crosswalk.** Possible later, if underwriting needs a compliance-cost input.
  Not planned.
- **Owner.** The program's administrator.

| ORE field | Neighbour concept (category) |
|---|---|
| `expenses.items[].category` = `utilities` | energy cost |
| `property.physical.buildingSF`, `.yearBuilt` | the denominators and vintage such records use |
| `property.parcels[].apn`, `property.address` | how a disclosure record is matched to a property |

## 12. Tax assessment

- **Neighbour.** The assessor's roll: assessed value, tax rate and bills, kept per
  parcel by local authorities.
- **Hand-off.** ORE carries the tax *expense* and, where a sale can reset the
  assessment, the reassessment assumption. The roll itself stays with the assessor.
- **Crosswalk.** Not needed; the join is the parcel number.
- **Owner.** The assessing authority.

| ORE field | Neighbour concept (category) |
|---|---|
| `expenses.items[].category` = `real_estate_taxes` | tax bill |
| `valuation.taxReassessment.effectiveTaxRatePercent` | tax rate |
| `valuation.taxReassessment.reassessOnAcquisition`, `.reassessAtReversion` | reassessment events |
| `property.parcels[].apn` | parcel the bill belongs to |

---

## Open items

1. A shared property identifier. Today `property.parcels[].apn` and
   `property.address` are the only joins; an optional list of external identifiers
   would need its own issue before a schema change.
2. The reporting-layer crosswalk ([#25](https://github.com/graham1776/Open-Real-Estate/issues/25)).
3. A listing-data crosswalk, if a published open listing model is chosen as the
   target.
