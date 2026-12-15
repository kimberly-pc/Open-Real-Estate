# ORE Calculation Conventions, Renewal Blending & Memo Glossary

This document gives **one quotable answer** for every calculation convention that
the JSON Schemas alone do not settle, walks through a **worked renewal-blending
example** verified against the reference engine, and provides a **memo-to-ORE
glossary** for translating offering memoranda, T-12 statements, and rent rolls
into `.ore` files.

The calculation rules below were checked against `engine/src/index.ts` (v0.1.0),
and `spec/test-conventions.mjs` (part of `npm test`) re-runs the worked example
and probes the easiest rules to get wrong. The glossary's advice on how to enter
a figure is guidance, not engine behaviour. Where a source document uses a
different convention, convert the input to ORE's basis or note the difference in
`notes`; never guess silently.

---

## 1. Quotable calculation conventions

Each rule ends with an **Engine** line naming the function or functions in
`engine/src/index.ts` that implement it. These rules describe what engine
`0.1.0` does; they are not a claim that every choice is final. A paragraph or
note marked **Known limit**, **Known defect** or **Known issue** describes
behaviour that is not a convention and may change.

### Leasing commission (LC) base
**Charged on full scheduled base rent over the entire lease term, *before* free rent is deducted.**

- **Market / rollover leases** (`newTenant.lcPercentOfRent`, `renewal.lcPercentOfRent`):
  `(lcPercentOfRent / 100) × termRentTotal`, where `termRentTotal` sums scheduled
  base rent (including escalations) across every month of the new lease's term,
  with **no free rent subtracted**, even when that term extends past the hold
  period. The term is the profile's `termMonths`, except on the renewal branch of
  a `fixed` or `percent_of_market` renewal option that states `renewalTermMonths`.
  Booked in full in the first month of the new lease (not at signing).
- **In-place unpaid LCs** (`leases[].leasingCommissions.percentOfTotalRent`):
  applies to total remaining scheduled contract rent from
  `max(analysisStart, commencement)` through `expirationDate`, before free rent.
  Booked in the month of `fundingDate` (a date before the analysis start books in
  month `0`). When `fundingDate` is omitted it is booked in month `1` (the second
  analysis month, counting from `0`), or in the commencement month if later.
  Unpaid in-place TI follows the same timing.

*Engine: `termRentTotal`, `rolloverStreams`, `buildModel`.*

### Free rent scope
**Base rent only by default; in-place leases have an explicit switch for reimbursements.**

- **In-place** (`leases[].freeRent[]`): abates base rent by `percentAbated`
  (default `100`); overlapping entries multiply. Recoveries continue to bill
  unless an active entry sets `abatesReimbursements: true`. In that case, in any
  month where some base rent is abated, **all** of that lease's recoveries are
  removed, even if `percentAbated` is below `100`. Both `startDate` and
  `endDate` are inclusive.
- **Market / rollover** (`newTenant.freeRentMonths`, `renewal.freeRentMonths`):
  abates 100% of base rent for the first `freeRentMonths` months of the new
  lease. NNN/NN expense recoveries still bill during those months.
  **Enter whole months.** Known limit: the schema accepts a fraction, but the
  engine abates each month it starts, so `1.5` abates two full months.

*Engine: `abatement`, `buildModel`, `leaseSegment`.*

### Fee simple values ignore the in-place leases
**With `valuation.interestAppraised: "fee_simple"`, every lease in `leases[]` is replaced by a market rollover at month `0`.**

- The cash flows use each space's leasing profile (renewal and new-tenant
  blend); a file with no leasing profiles therefore shows no rent. The leases' own rent, escalations, reimbursements, free rent, unpaid
  TI/LC and options are not used; the engine warns `fee_simple_basis`.
- The in-place lease and free-rent rules in this document therefore do not
  apply to those cash flows. The headline `rent.inPlace...`, `occupancy` and
  `leaseMetrics` outputs still read the leases in the file.

*Engine: `buildModel`, `rolloverStreams`, `computeAll`.*

### Sign conventions
**Enter losses, costs and deductions as positive numbers.**

- Vacancy (`generalVacancyPercent`), credit loss (`creditLossPercent`),
  concessions (`percentAbated`, `freeRentMonths`), operating expenses
  (`expenses.items[].amount`), selling costs (`sellingCostsPercent`),
  acquisition costs (`acquisitionCostsPercent`), origination fees
  (`originationFeePercent`), and direct-cap deductions
  (`adjustments[].amount` with `type: "deduction"`) are never negative; the
  field or `type` carries the sign.
- Fields that describe a rate of change or a signed adjustment may be negative:
  growth curves and `growthOverridePercent`, escalation rates and CPI
  floor/cap, `annualAppreciationPercent`, `customNOI`, and comparable
  adjustments in `valuation.salesComparison.comparables[].adjustments[]`.
- In engine *outputs* (`cashFlows.annual[]` and `noiBridgeYear1`), loss and
  outflow lines (`freeRent`, `absorptionVacancy`, `generalVacancy`,
  `creditLoss`, `operatingExpenses`, `managementFee`, `belowTheLine`,
  `tiCosts`, `lcCosts`) are reported as negative numbers.
- `scheduledBaseRent` is **already net of** free rent and downtime, so
  `freeRent` and `absorptionVacancy` are memo lines: do not add them again.
  The columns tie as follows (before rounding to whole dollars):
  - `effectiveGrossRevenue = scheduledBaseRent + expenseRecoveries + generalVacancy + creditLoss`
  - `noi = effectiveGrossRevenue + operatingExpenses + managementFee`
  - `cashFlow = noi + belowTheLine + tiCosts + lcCosts`

*Engine: `annualTable`, `buildModel`, `computeDirectCap`.*

### Date semantics
**Dates are read to month precision; expiration and free-rent end dates are inclusive; no day-level proration.**

- All dates are ISO 8601 (`YYYY-MM-DD`). The engine computes month offsets from
  year and month only (`(year - startYear) × 12 + (month - startMonth)`) and
  ignores the day of month. `2029-03-01` and `2029-03-31` are the same month.
- **`analysisStartDate`** (defaulting to `rentRoll.asOfDate` if `valuation` is
  omitted) is month `0`, the first month of analysis year 1. Growth, downtime,
  and discounting measure from here.
- **Known defect:** `rent.inPlaceAnnualBaseRent`, the other `rent.inPlace...`
  outputs and the rent weights in `leaseMetrics` apply **0% CPI** (or the
  lease's `cpiFloorPercent`) to a `cpi` escalation, whatever
  `growth.cpi` says. They can disagree with month `0` of the cash flows, and can
  raise `cpi_assumption_missing` although CPI was given.
- **`asOfDate` fields do not trend anything.** The schema states expense amounts
  as of `rentRoll.asOfDate` and market rent as of `marketAssumptions.asOfDate`,
  but the engine applies both as analysis-year-1 figures. If those dates are well
  before `analysisStartDate`, trend the amounts yourself and say so in `notes`.
- **Lease boundaries:** a lease is active from `commencementDate` through
  `expirationDate` **inclusive**; rollover begins the month after
  `expirationDate`. Signed-but-not-yet-commenced leases
  (`commencementDate > analysisStartDate`) produce no rent, occupancy, or
  recoveries in the monthly cash flows until their commencement month. The
  headline `occupancy` and `rent.inPlace...` outputs do count them.
  **Known issue (#81):** a lease that expired before the analysis start rolls over
  as of its past expiration date, so downtime and costs dated before month `0`
  drop out, with no warning. An agreed change, not yet in this version, treats
  that space as vacant.
- **Partial final years:** when `dcf.holdPeriodMonths` is not a multiple of 12,
  the final row of `cashFlows.annual[]` sums only the remaining `months` and
  reports `yieldOnCostPercent: null`.

*Engine: `monthIndex`, `buildModel`, `computeAll`, `annualTable`, `withYieldOnCost`.*

### Escalation anchoring
**Never anchored to the calendar year.**

- **In-place leases** (`leases[].escalation`): counts whole months from the
  `startDate` of the **last entry** in `baseRent.schedule` and steps every
  `frequencyMonths` (default `12`):
  `k = floor((m - lastStepStartMonth) / frequencyMonths)`.
  Until the last step's start month, the scheduled steps apply as written with
  no escalation.
  - `fixed_percent`: `lastStepRent × (1 + rate / 100)^k`.
  - `fixed_amount`: `lastStepRent + amount × k` (in `baseRent.unit`).
  - `cpi`: `lastStepRent × (1 + r / 100)^k`, where `r` is Year-1
    `marketAssumptions.growth.cpi` clamped to `[cpiFloorPercent, cpiCapPercent]`
    (emits `cpi_curve_flattened` if a stepped CPI curve is supplied, and
    `cpi_assumption_missing` with a 0% rate before clamping if none is).
  - With a single schedule entry at commencement, escalations fall on the
    commencement anniversary. For a mid-lease rent roll, date the step at the
    most recent escalation anniversary (not `asOfDate`) with the current rent.
- **Market / rollover leases** (`leasingProfiles.<key>.escalation`): counts
  whole months from the new lease's own start month
  (`k = floor((m - leaseStartMonth) / frequencyMonths)`). Note: `fixed_amount`
  on a leasing profile is modeled as flat rent in v0.1 (with warning
  `market_fixed_amount_escalation`).

*Engine: `contractRate`, `escalationFactor`, `leaseSegment`.*

### Area & rent basis conversions
**Units are always declared explicitly (`baseRent.unit`, `marketRent.unit`, `expenses.items[].amountUnit`) and converted to monthly USD as follows:**

| Field / unit | Monthly USD formula |
|---|---|
| `per_sf_per_month` (rent) | `amount × leasedSF` |
| `per_sf_per_year` (rent) | `(amount × leasedSF) / 12` |
| `total_per_month` (rent) | `amount` |
| `total_per_year` (rent) | `amount / 12` |
| `per_sf_per_year` (expense) | `(amount × property.physical.buildingSF) / 12` |
| `total_per_year` (expense) | `amount / 12` |
| `percent_of_egr` (expense) | `(amount / 100) × base`, where `percentOf` sets the base: `egr` (default) is effective gross revenue after general vacancy and credit loss; `scheduled_rent` is scheduled base rent; `scheduled_total` is scheduled base rent plus recoveries (the last two before vacancy and credit loss) |

- With the default `percentOf: "egr"` the fee is the percent times the reported
  `effectiveGrossRevenue`. `percentOf` is only valid on `percent_of_egr` items.
  The fee is never negative: where the base falls below zero, the fee is zero.
  Known issue (#84): the base can fall below zero because the general-vacancy
  allowance can exceed a fully abated month's revenue.
- `percent_of_egr` items do not grow on a curve and are always above the line.

*Engine: `monthlyTotal`, `expensesAt`, `buildModel`.*

### Growth compounding
**Annual step compounding on each 12-month anniversary of `analysisStartDate`, never monthly compounding.**

- For month `m` (0-indexed from `analysisStartDate`), completed analysis years
  are `Y = floor(m / 12)` and:
  `growthFactor(curve, m) = Π_{y=1..Y} (1 + rateForYear(curve, y) / 100)`.
- Months `0–11` (Year 1) have `growthFactor = 1.0`. Months `12–23` (Year 2)
  step up once by Year 1's rate; months `24–35` (Year 3) compound by Year 2's
  rate; and so on.
- For a stepped curve `[{ fromYear, annualPercent }, ...]`, `fromYear` is
  1-based (starting at `1`), and each step applies until the next `fromYear`.
- An expense item's `growthOverridePercent` replaces `growth.expenses` for that
  item.

*Engine: `growthFactor`, `rateForYear`, `expensesAt`, `marketRate`.*

### Recovery & reimbursement mechanics
- **`nnn` and `nn`:** tenant reimburses its pro-rata share
  (`proRataSharePercent`, defaulting to `leasedSF / buildingSF × 100`) of all
  `recoverable: true` above-the-line operating expenses, excluding any IDs in
  `excludedExpenses`. When a `percent_of_egr` management fee is
  `recoverable: true`, the engine solves the circularity algebraically on the
  aggregate NNN/NN pool. Each percentage item is recovered only if it is itself
  `recoverable: true`, and on the base it is charged on (`percentOf`).
  An in-place lease with a non-empty `excludedExpenses` list is billed outside
  that pool and recovers **none** of the percentage fee.
  In v0.1, `nn` is modeled like `nnn`; exclude landlord roof/structure costs by
  setting `recoverable: false` on those expense items.
- **Market / rollover NNN/NN leases** recover `leasedSF / buildingSF` of
  recoverable expenses. An in-place lease's stated share, exclusions, admin fee
  and cap do not carry into the rollover.
- **`mg` (modified gross):** tenant reimburses
  `max(0, share × (recoverableExpenses - base))` each month. The percentage fee
  is not part of `recoverableExpenses` here. The first of these that is present
  sets the base:
  - `expenseStopPerSF`: building-level monthly base is
    `(expenseStopPerSF × leasedSF) / 12 / share`.
  - `baseYearExpenseAmount`: building-level monthly base is
    `baseYearExpenseAmount / 12` (exact, no warning).
  - `baseYear`: building-level monthly base is estimated by deflating month-0
    recoverable expenses at Year-1 `growth.expenses`
    (emits `mg_base_year_estimated`).
  - None of them: `$0` recoveries (emits `mg_no_base`).
  - Market/rollover MG leases model `$0` recoveries in v0.1
    (emits `market_mg_simplified`).
- **`gross`:** `$0` recoveries.
- **A leasing profile with no `reimbursementStructure` is `nnn`**, so a vacant
  suite or rollover recovers expenses even where the in-place lease was `gross`.
- **`adminFeePercent`:** adds `share × recoverableExpenses × (adminFeePercent / 100)`
  as additional recovery income on top of the tenant's share (e.g. `15` means
  the tenant pays 115% of its recoverable share, the percentage fee excluded).
  On MG leases, `1 + adminFeePercent / 100` multiplies the overage recovery.
- **Controllable-expense caps** (`reimbursement.expenseCap`, in-place NNN/NN
  only): caps annual growth of recoverable **controllable** expenses
  (`controllable: true`; when omitted, `real_estate_taxes`, `insurance`, and
  `utilities` default to non-controllable and all other categories default to
  controllable). Non-controllable expenses are uncapped. Let `B` be the
  building-level annual `baseYearControllableAmount` (or Year-1 recoverable
  controllable expenses if omitted) and `c = capPercent / 100`.
  In analysis year `y` (`y = 1, 2, ...`):
  - `cumulative_compounded` (default): `ceiling(y) = B × (1 + c)^(y - 1)`.
  - `cumulative`: `ceiling(y) = B × (1 + c × (y - 1))`.
  - `non_cumulative`: `ceiling(1) = B`; `ceiling(y) = prevPaid × (1 + c)`,
    where `prevPaid = min(actual(y - 1), ceiling(y - 1))`.
  Any excess above `ceiling(y) / 12` reduces monthly recoveries by
  `share × excess × (1 + adminFeePercent / 100)`. The Year-1 ceiling is `B`, so
  with `baseYearControllableAmount` omitted a cap does not bite in Year 1; a
  stated amount below Year-1 expenses **does** bite in Year 1.

*Engine: `buildModel`, `expensesAt`, `leaseRecovBase`, `capCeilingsAnnual`, `isControllable`, `leaseSegment`.*

### Direct cap vs DCF NOI basis & vacancy/credit-loss de-duplication
- **General vacancy de-duplication:** in each month of the monthly model,
  `explicitVacancy = potentialBaseRent - scheduledBaseRent - freeRent`
  (downtime / absorption lost rent). Then:
  `generalVacancyLoss = max(0, gv% × (potentialBaseRent + recoveries) - explicitVacancy)`.
  General vacancy never double-counts explicit modeled downtime.
  **Known issue (#84):** in a month with free rent the allowance can exceed that
  month's revenue, which leaves negative EGR and NOI. A change that counts
  abated rent together with downtime here is agreed and not yet in this version.
- **Credit loss:** `creditLoss = cl% × max(0, egr - generalVacancyLoss)`,
  where `egr` is revenue before both allowances; applied after general vacancy.
- **Direct cap `noiBasis`** (`valuation.directCap.noiBasis`):
  - `year1`: sum of months `0–11` NOI from the full monthly model.
  - `in_place`: month-0 NOI from the monthly model `× 12`, so any free rent,
    general vacancy or credit loss in month `0` is annualized too.
  - `stabilized_at_market`: full building SF at month-0 blended market rent and
    the first profile's reimbursement structure, deducting general vacancy and credit loss in turn, `(1 - gv%) × (1 - cl%)`, as
    the monthly model does.
  - `trailing12` / `custom`: uses `directCap.customNOI`.
  - `applyGeneralVacancy: false` adds back Year-1 `generalVacancyLoss + creditLoss`
    (ignored for `custom`/`trailing12`). `deductBelowTheLineItems: true`
    subtracts Year-1 below-the-line items.
- **DCF terminal `noiBasis`** (`valuation.dcf.terminalValue.noiBasis`):
  - `forward_year` (default): sum of months `H` to `H + 11` NOI.
  - `trailing_year`: sum of months `H - 12` to `H - 1` NOI.
  - `stabilized_at_market`: stabilized annual NOI at month `H`.
- **DCF discounting:** `discountTiming: "monthly"` (default) discounts month
  `m` by `(1 + r)^t` with `t = (m + 1) / 12` (`periodConvention: "end"`) or
  `t = (m + 0.5) / 12` (`"mid"`). `discountTiming: "annual"` sums each 12-month
  block (year index `y` from `0`) and discounts at `t = y + 1` (`"end"`) or
  `y + 0.5` (`"mid"`). Net reversion always discounts from `H / 12` at
  `reversionDiscountRatePercent` (defaulting to `discountRatePercent`).

*Engine: `buildModel`, `computeDirectCap`, `stabilizedAnnualNOI`, `computeDCF`, `pvOf`.*

### Property-tax reassessment (`valuation.taxReassessment`)
Requires `valuation.purchasePrice` and a `real_estate_taxes` expense item (or
explicit `expenseId`). If `effectiveTaxRatePercent` is omitted, the engine
derives `currentTax / purchasePrice` and warns (`tax_rate_derived`). **One item
is reassessed:** the one named by `expenseId`, otherwise the first with
`category: "real_estate_taxes"`.

- **Going-in (`reassessOnAcquisition`, default `true`):** resets that item's
  Year-1 annual base to `purchasePrice × (effectiveTaxRatePercent / 100)` from
  month `0`, then grows it on that item's growth curve.
- **Exit / reversion (`reassessAtReversion`, default `true`):** applies to a
  `direct_cap` terminal value. It loads the terminal cap rate by the effective
  tax rate so the exit value reflects the buyer's reassessment to the sale price:
  `terminalGross = (terminalNOI + sellerTerminalTax) / (capRate + effectiveTaxRate)`.
  **Known defect:** this is applied to the DCF value only. The `sensitivity`
  grid capitalizes terminal NOI at the unloaded cap rate, so its centre can
  differ from `dcf.indicatedValue`.
- **Ad valorem vs direct assessments:** `taxReassessment` applies a single
  percentage rate to the targeted tax item. Put fixed parcel / direct
  assessments (which do not reassess on transfer) in their own expense item
  (e.g. `category: "other"`) so only ad valorem taxes reassess.

*Engine: `resolveTaxReassessment`, `expensesAt`, `computeDCF`.*

---

## 2. Worked renewal-blending example (engine-verified)

When a lease expires at month `t`, the engine constructs two complete streams
and blends every line item by straight probability weight — `p` for the renewal
branch and `1 - p` for the new-tenant branch (`rolloverStreams` in
`engine/src/index.ts`). Nothing is netted or rounded between branches.

| Line item | Renewal branch (weight `p`) | New-tenant branch (weight `1 - p`) |
|---|---|---|
| Lease start | Month `t` (month after expiry; no downtime) | Month `t + downtimeMonths` |
| Starting rent | `renewalRentPercentOfMarket × market(t)` (or option rent capped at `market(t)`) | `100% × market(t + downtimeMonths)` |
| Downtime loss | `$0` | `market(m)` booked as absorption vacancy for each downtime month `t .. t + D - 1` (`D` = `downtimeMonths`, whole months) |
| Free rent | First `renewal.freeRentMonths` months of the renewal lease | First `newTenant.freeRentMonths` months of the new lease |
| TI | `renewal.tiPerSF × leasedSF`, booked in month `t` | `newTenant.tiPerSF × leasedSF`, booked in month `t + D` |
| LC | `renewal.lcPercentOfRent × termRentTotal`, booked in month `t` | `newTenant.lcPercentOfRent × termRentTotal`, booked in month `t + D` |

After each new term expires, both branches recurse into the next rollover using
the same two-branch blend (switching to `rolloverProfile` if set). A vacant
suite has no renewal branch for its first lease.

**Enter `downtimeMonths` as a whole number.** Known defect: the schema accepts a
fraction, but the engine then drops the new-tenant lease (its rent, TI, LC and
later rollovers) with no warning. A vacant suite with fractional downtime never
leases.

*Engine: `rolloverStreams`, `leaseSegment`, `termRentTotal`, `resolveRenewalOption`, `rolloverWithRenewalOption`.*

### Synthetic deal

All figures are synthetic and verified directly against `computeAll()` and
`buildModel()` with zero lint errors and zero warnings:

- **Building:** 10,000 SF single-tenant warehouse (`gross` lease).
- **Analysis start:** `2029-01-01` (month `0`), 3-year hold (36 months).
- **In-place lease (`L1`):** `$1.50/SF/mo` (`$15,000/mo`, `$180,000/yr`),
  expires `2030-06-30` (active through month `17`, Jun Yr 2; rolls at month `18`, Jul Yr 2).
- **Operating expenses:** `$60,000/yr` (`$5,000/mo`), non-recoverable, 0% growth.
- **Market profile (`warehouse`):**
  - Market rent: `$2.00/SF/mo` (`$20,000/mo`), 0% growth, 36-month term, no escalation, `gross`.
  - Renewal probability: `p = 70%` (`0.70`), new-tenant weight `1 - p = 30%` (`0.30`).
  - Renewal rent: `95%` of market = `$1.90/SF/mo` = `$19,000/mo`.
  - Downtime: `4` months (Jul–Oct Yr 2, months `18–21`) on the new-tenant branch only.
  - **Renewal costs:** `1` month free (`$19,000`), TI `$2.00/SF` (`$20,000`),
    LC `2%` of full 36-month scheduled rent (`0.02 × $19,000 × 36 = $13,680`, before free rent).
  - **New-tenant costs:** `3` months free (`$20,000/mo`), TI `$10.00/SF` (`$100,000`),
    LC `5%` of full 36-month scheduled rent (`0.05 × $20,000 × 36 = $36,000`, before free rent).

### Step-by-step monthly blend around expiry

Each cell is `0.70 × renewal + 0.30 × newTenant` (all amounts in USD, shown as
unsigned monthly magnitudes; `annual[]` negates loss/cost lines):

| Month (`m`) | What happens in each branch | Scheduled base rent | Free rent | Downtime loss | TI | LC |
|---|---|---:|---:|---:|---:|---:|
| Jun Yr 2 (`17`) | Last in-place month (`$15,000`) | 15,000 | 0 | 0 | 0 | 0 |
| Jul Yr 2 (`18`) | Renewal: mo 1 free (`$19,000`), TI `$20,000`, LC `$13,680`. New: downtime mo 1 (`$20,000`). | 0 | 13,300 | 6,000 | 14,000 | 9,576 |
| Aug Yr 2 (`19`) | Renewal: paying `$19,000`. New: downtime mo 2 (`$20,000`). | 13,300 | 0 | 6,000 | 0 | 0 |
| Sep Yr 2 (`20`) | Renewal: paying `$19,000`. New: downtime mo 3 (`$20,000`). | 13,300 | 0 | 6,000 | 0 | 0 |
| Oct Yr 2 (`21`) | Renewal: paying `$19,000`. New: downtime mo 4 (`$20,000`). | 13,300 | 0 | 6,000 | 0 | 0 |
| Nov Yr 2 (`22`) | Renewal: paying `$19,000`. New: starts — mo 1 free (`$20,000`), TI `$100,000`, LC `$36,000`. | 13,300 | 6,000 | 0 | 30,000 | 10,800 |
| Dec Yr 2 (`23`) | Renewal: paying `$19,000`. New: free mo 2 (`$20,000`). | 13,300 | 6,000 | 0 | 0 | 0 |
| Jan Yr 3 (`24`) | Renewal: paying `$19,000`. New: free mo 3 (`$20,000`). | 13,300 | 6,000 | 0 | 0 | 0 |
| Feb Yr 3+ (`25+`) | Renewal: paying `$19,000`. New: paying `$20,000`. | 19,300 | 0 | 0 | 0 | 0 |

Check the arithmetic on the two event months:
- **Jul Yr 2 (`m = 18`):** Free rent = `0.70 × $19,000 = $13,300`; Downtime = `0.30 × $20,000 = $6,000`; TI = `0.70 × $20,000 = $14,000`; LC = `0.70 × $13,680 = $9,576`.
- **Nov Yr 2 (`m = 22`):** Base rent = `0.70 × $19,000 = $13,300`; Free rent = `0.30 × $20,000 = $6,000`; TI = `0.30 × $100,000 = $30,000`; LC = `0.30 × $36,000 = $10,800`.
- **Feb Yr 3 (`m = 25`):** Base rent = `0.70 × $19,000 + 0.30 × $20,000 = $13,300 + $6,000 = $19,300`.

### Annual summary (exact `computeAll()` output)

| Line (`cashFlows.annual[]`) | Year 1 | Year 2 | Year 3 |
|---|---:|---:|---:|
| `scheduledBaseRent` | 180,000 | 156,500 | 225,600 |
| `freeRent` | 0 | -25,300 | -6,000 |
| `absorptionVacancy` | 0 | -24,000 | 0 |
| `effectiveGrossRevenue` | 180,000 | 156,500 | 225,600 |
| `operatingExpenses` | -60,000 | -60,000 | -60,000 |
| **`noi`** | **120,000** | **96,500** | **165,600** |
| `tiCosts` | 0 | -44,000 | 0 |
| `lcCosts` | 0 | -20,376 | 0 |
| **`cashFlow`** | **120,000** | **32,124** | **165,600** |

> **Reading blended cash flows:** No actual tenant produces a month with both
> renewal rent and new-tenant downtime. Blended outputs are **expected values**
> across the two outcomes. When `growth.marketRent > 0`, the renewal branch
> reads market rent at month `t` while the new-tenant branch reads market rent
> at `t + downtimeMonths`, so the new-tenant branch starts at a higher rent.

### How a renewal option cap changes the renewal branch

If lease `L1` carries a stated-rent renewal option (`options: [{ type: "renewal", renewalTermMonths: 36, rentBasis: "fixed", fixedRent: ... }]`), the renewal branch uses `min(optionRent, marketRent(t))` (flat over a `fixed` option term; a rational tenant will not exercise above market). The new-tenant branch is unchanged:

- **Below-market option (`fixedRent: 1.70`, i.e. `$17,000/mo < $20,000/mo`):**
  Renewal branch uses `$17,000/mo` instead of `$19,000/mo`. Jul Yr 2 free rent
  becomes `0.70 × $17,000 = $11,900`; Jul Yr 2 LC becomes
  `0.70 × 0.02 × ($17,000 × 36) = $8,568`; Year-2 NOI drops to **`$89,500`**
  and Year-3 NOI to **`$148,800`**. The engine emits warning
  `renewal_option_below_market` because real exercise probability is likely
  higher than the market profile's 70%.
- **Above-market option (`fixedRent: 2.25`, i.e. `$22,500/mo > $20,000/mo`):**
  Capped at market (`$20,000/mo`). Jul Yr 2 free rent becomes
  `0.70 × $20,000 = $14,000`; Jul Yr 2 LC becomes
  `0.70 × 0.02 × ($20,000 × 36) = $10,080`; Year-2 NOI is **`$100,000`** and
  Year-3 NOI is **`$174,000`**.

<details>
<summary>Complete synthetic <code>.ore</code> file for this example</summary>

```json
{
  "formatVersion": "0.1.0",
  "property": {
    "name": "Example Rollover Suite",
    "propertyType": "industrial",
    "propertySubtype": "warehouse_distribution",
    "tenancy": "single",
    "address": {
      "street1": "100 Example Way",
      "city": "Exampleville",
      "state": "XX",
      "postalCode": "00000",
      "country": "US"
    },
    "physical": { "buildingSF": 10000 }
  },
  "rentRoll": {
    "asOfDate": "2029-01-01",
    "leases": [
      {
        "leaseId": "L1",
        "tenant": { "name": "Example Tenant LLC" },
        "suite": "100",
        "spaceType": "warehouse",
        "leasedSF": 10000,
        "commencementDate": "2026-07-01",
        "expirationDate": "2030-06-30",
        "baseRent": {
          "unit": "per_sf_per_month",
          "schedule": [{ "startDate": "2026-07-01", "amount": 1.5 }]
        },
        "escalation": { "type": "none" },
        "reimbursement": { "structure": "gross" }
      }
    ]
  },
  "expenses": {
    "items": [
      {
        "expenseId": "E1",
        "name": "Operating Expenses",
        "category": "other",
        "amount": 60000,
        "amountUnit": "total_per_year",
        "recoverable": false
      }
    ]
  },
  "marketAssumptions": {
    "asOfDate": "2029-01-01",
    "growth": { "marketRent": 0, "expenses": 0 },
    "generalVacancyPercent": 0,
    "creditLossPercent": 0,
    "leasingProfiles": {
      "warehouse": {
        "marketRent": { "amount": 2.0, "unit": "per_sf_per_month" },
        "termMonths": 36,
        "escalation": { "type": "none" },
        "reimbursementStructure": "gross",
        "downtimeMonths": 4,
        "renewalProbabilityPercent": 70,
        "renewalRentPercentOfMarket": 95,
        "renewal": { "tiPerSF": 2.0, "lcPercentOfRent": 2.0, "freeRentMonths": 1 },
        "newTenant": { "tiPerSF": 10.0, "lcPercentOfRent": 5.0, "freeRentMonths": 3 }
      }
    }
  },
  "valuation": {
    "analysisStartDate": "2029-01-01",
    "methods": ["dcf"],
    "interestAppraised": "leased_fee",
    "valuePremise": "as_is",
    "purpose": "acquisition",
    "dcf": {
      "holdPeriodYears": 3,
      "discountRatePercent": 8.0,
      "discountTiming": "monthly",
      "periodConvention": "end",
      "terminalValue": {
        "method": "direct_cap",
        "capRatePercent": 6.0,
        "noiBasis": "forward_year",
        "sellingCostsPercent": 0
      }
    }
  },
  "provenance": {
    "generatedAt": "2029-01-01T00:00:00Z",
    "generatedBy": { "name": "ORE Spec Example", "role": "other" },
    "notes": "Synthetic example for spec/conventions.md."
  }
}
```
</details>

---

## 3. Memo-to-ORE glossary

Common offering-memorandum, investment-committee, broker, T-12, and rent-roll
terms mapped to exact ORE paths, along with the traps that cause silent basis
errors.

| Memo / underwriting term | ORE path or output | Translation notes & traps |
|---|---|---|
| **Market leasing assumptions (MLA), leasing profile** | `marketAssumptions.leasingProfiles.<key>` | `<key>` is a free-text name matched by `leases[].spaceType` and `vacantSuites[].spaceType`. Use `rolloverProfile` when initial lease-up terms differ from later rollovers. |
| **Downtime, months vacant, absorption lag** | `marketAssumptions.leasingProfiles.<key>.downtimeMonths` | Applied to the new-tenant branch and vacant suites only — never to renewals. Whole months only: a fraction is mis-computed (known defect, see section 2). |
| **Renewal probability, retention rate, turnover** | `marketAssumptions.leasingProfiles.<key>.renewalProbabilityPercent` | Percent `0–100`. Turnover rate is `100 - renewalProbabilityPercent`. |
| **Going-in cap rate** | `valuation.directCap.capRatePercent` | Always a positive percent (`5.5` = 5.5%). |
| **Exit cap rate, terminal cap rate, reversion cap** | `valuation.dcf.terminalValue.capRatePercent` | Requires `terminalValue.method: "direct_cap"`. Loaded by `effectiveTaxRatePercent` when `taxReassessment.reassessAtReversion` is true. |
| **Discount rate, unlevered IRR hurdle** | `valuation.dcf.discountRatePercent` | Separate reversion rate goes in `reversionDiscountRatePercent` if different. |
| **Rent roll** | `rentRoll.leases[]` and `rentRoll.vacantSuites[]` | Occupied and signed-not-yet-commenced leases go in `leases[]`; unleased space goes in `vacantSuites[]`. |
| **GPR (Gross Potential Rent)** | *Computed* (`scheduledBaseRent + \|freeRent\| + \|absorptionVacancy\|`) | Not an input field. Memos often quote GPR at 100% market rent; in ORE, potential rent is contract rent for in-place leases, market rent for vacant and downtime months, and for rolled space the probability blend of renewal (or option) rent and market rent (a vacant suite with no leasing profile adds nothing). |
| **Scheduled Base Rent** | *Computed* (`cashFlows.annual[].scheduledBaseRent`) | Collected base rent *after* free rent and downtime, before general vacancy and credit loss. Do not confuse with GPR. |
| **GOI / EGI / EGR (Gross Operating Income / Effective Gross Income / Effective Gross Revenue)** | *Computed* (`effectiveGrossRevenue`) | All income (base rent + recoveries) after free rent, downtime, general vacancy, and credit loss. Multifamily statements say EGI; ORE says EGR. Management fees quoted as `% of EGI` map to `amountUnit: "percent_of_egr"`, and the default base, `percentOf: "egr"`, is `effectiveGrossRevenue`. If the memo charges the fee on rent, or on rent plus recoveries, before vacancy, set `percentOf` to `scheduled_rent` or `scheduled_total`. |
| **Vacant-at-asking (vacant space priced at asking rent)** | `rentRoll.vacantSuites[]` + `leasingProfiles.<key>.marketRent` | Never put vacant space in `leases[]` with a fake tenant. Put it in `vacantSuites[]` with a `spaceType` pointing at a leasing profile; the engine models downtime, lease-up rent, TI, LC, and free rent automatically. |
| **Loss to lease (LTL)** | *Computed* (`rent.inPlaceVsMarketPercent` output) | No input field. In-place rent per occupied SF against blended market rent per SF (`computeAll`); negative means in-place is below market. Known defect: a `cpi` escalation is not applied to this in-place figure. |
| **Concessions, free rent, rent abatement** | `leases[].freeRent[]` (in-place); `renewal.freeRentMonths` / `newTenant.freeRentMonths` (rollover) | Enter `percentAbated` as a positive percent (`100` = full abatement). Abates base rent only unless `abatesReimbursements: true` is set on an in-place entry. |
| **Vacancy & collection loss, credit loss, bad debt** | `marketAssumptions.generalVacancyPercent`, `marketAssumptions.creditLossPercent` | Positive percents. General vacancy is automatically de-duplicated against explicit modeled downtime. |
| **CAM / NNN / NN / Modified Gross / Full-Service Gross** | `leases[].reimbursement.structure` (`nnn`, `nn`, `mg`, `gross`) | For `mg`, provide `baseYear` (and ideally `baseYearExpenseAmount` to avoid deflation estimation) **or** `expenseStopPerSF` — never both. For `nn`, mark landlord-retained roof/structure expenses `recoverable: false`. |
| **Admin fee, CAM management markup** | `leases[].reimbursement.adminFeePercent` | Positive percent markup on recoverable expenses (e.g. `15` = 115% of tenant's share), booked as additional recovery income. |
| **Controllable expense cap, CAM cap** | `leases[].reimbursement.expenseCap` | Specify `capPercent`, `basis` (`cumulative_compounded`, `cumulative`, `non_cumulative`), and optional `baseYearControllableAmount`. Applies to controllable expenses only (`real_estate_taxes`, `insurance`, `utilities` default to non-controllable). |
| **RUBS (Ratio Utility Billing System)** | *No structured field yet* | Document in `rentRoll.notes` or `expenses.notes` until other-income / utility-billback support lands; do not invent a field name. |
| **Other income (parking, laundry, storage, pet/late fees, signage)** | *No structured field yet* | Document in `rentRoll.notes` until other-income support lands; do not fold into `baseRent`. |
| **Manager unit, model unit, down unit** | *No structured field yet* | Document in `rentRoll.notes`. Do not invent a lease status or negative rent to represent non-revenue units. |
| **Direct assessments vs ad valorem property taxes** | Separate `expenses.items[]` entries | Put ad valorem taxes in `category: "real_estate_taxes"` (targeted by `valuation.taxReassessment`) and fixed parcel/direct assessments in a separate item (`category: "other"`) so reassessment on sale does not scale fixed assessments. |
| **T-12, T-3 annualized, Pro Forma** | `expenses.items[].amount` + `valuation.directCap.noiBasis` | All dollar `expenses.items[].amount` values (not `percent_of_egr` percents) must be **annualized** as of `rentRoll.asOfDate` (if the memo gives T-3, multiply by 4 and note it in `expenses.notes`). Map historical T-12 NOI to `directCap.noiBasis: "trailing12"` with `customNOI`; map Year-1 pro forma to `noiBasis: "year1"`; map all-at-market pro forma to `noiBasis: "stabilized_at_market"`. |
| **Make-ready, unit turn cost** | `marketAssumptions.leasingProfiles.<key>.newTenant.tiPerSF` | Convert per-unit turn cost to `$/SF` by dividing by unit SF (e.g. `$2,000 / 1,000 SF = $2.00/SF`). |
| **GRM (Gross Rent Multiplier)** | *Not an ORE input* | Derived metric (`purchasePrice / annualGPR`). If a memo prices off GRM, state it in `valuation.reconciliation` notes and use `directCap` or `dcf` for engine valuation. |
| **WALT (Weighted Average Lease Term)** | *Computed* (`leaseMetrics.waltYearsByRent`, `leaseMetrics.waltYearsBySF`) | Remaining years from `analysisStartDate` through `expirationDate` (inclusive), excluding vacant space (`computeLeaseMetrics`). Also emits `rollNext12ByRentPercent` and `rollNext12BySFPercent`. |
| **Yield on Cost (YoC), Development Yield, Stabilized Yield** | *Computed* (`cashFlows.annual[].yieldOnCostPercent`, `marketYieldOnCostPercent`) | Annual NOI divided by cumulative cost (`purchasePrice × (1 + acquisitionCostsPercent/100) + cumulative TI + cumulative LC` through that year). Requires `valuation.purchasePrice`. `yieldOnCostPercent` is `null` for a partial final year; `marketYieldOnCostPercent` uses stabilized market NOI and is still reported (`withYieldOnCost`). |
