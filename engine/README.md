# ORE Reference Engine

TypeScript reference implementation of the ORE calculation methodology. Pure
functions, zero runtime dependencies; compiles to ESM that runs identically in
Node and the browser (the demo imports `dist/` directly).

```bash
npm run build    # tsc -p engine  ->  engine/dist/
npm test         # build + schema validation + golden reproduction + lint fixtures
```

## What it computes

- Monthly cash model: contractual rent steps and escalations (fixed %, fixed
  amount, CPI with collar), free rent (including reimbursement abatement),
  NNN/NN pro-rata recoveries, **MG base-year / expense-stop recoveries**
  (base year estimated by deflating current expenses when actuals are absent —
  disclosed via warning), per-lease expense exclusions
- Rollover: true two-branch renewal/new-tenant blending (memoized), with
  branch-correct downtime, free rent, and split TI/LC; vacant-suite lease-up
- General vacancy de-duplicated against modeled downtime and abated rent; credit loss
- Valuation: direct capitalization (five NOI bases, near-term deductions at
  face or PV, mark-to-market, lump-sum adjustments) and DCF (four terminal
  value methods, mid/end period, monthly/annual timing, unfunded free-rent
  obligations deducted at exit)
- Debt: amortization schedule with IO period, DSCR, levered cash flows; optional `debt.sizing` (max loan by LTV, DSCR and debt yield, binding constraint, or pass/fail tests of a stated loan)
- Returns: unlevered/levered IRR, NPV vs price, equity multiples
- Yield on cost, every year of the annual table (needs `purchasePrice`):
  `yieldOnCostPercent` = that year's NOI ÷ total cost to date, and
  `marketYieldOnCostPercent` = NOI with all space at market (the
  `stabilized_at_market` calculation at the year's first month) ÷ the same
  cost. Cost to date = price × (1 + acquisition costs %) + TI + LC through the
  end of the year; recurring below-the-line reserves are excluded. A partial
  final year has no actual figure (null). `returns.yieldOnCost` repeats the
  year-1 pair as `year1Percent` / `year1MarketPercent`
- Annual cash flow table, year-1 NOI bridge, 5×5 sensitivity grid
  (discount rate × exit cap)
- **Warnings as a first-class output**: every estimate or simplification
  applied to the file at hand is named

## Conformance

Golden outputs for every example are locked in `golden/`:

```bash
npm run golden          # check examples against goldens
npm run golden:update   # consciously re-lock after a methodology change
```

A conforming third-party implementation reproduces the golden outputs exactly.

`golden/coverage/` holds small synthetic files for engine paths the examples do not reach
(expense stops, estimated base years, the non-compounding expense-cap bases, annual and mid-period
discounting). Each is locked like an example, and `golden/coverage/check-coverage.mjs`
re-derives its key numbers by hand arithmetic (`npm run golden:coverage`).

Cross-field validation (`lint()`) is locked the same way: each file in
`golden/invalid/` is paired with a `.lint.json` listing the rule id, severity,
and JSON Pointer `lint()` must produce. See [`spec/validation.md`](../spec/validation.md).
The [ORE Workbook](../excel/) is one: native Excel formulas, held to these outputs
by `npm run excel:test`.
Methodology changes must re-lock goldens with justification in the commit.

### Laws any conforming engine can run

Goldens lock what this engine says today. The laws in
`golden/invariants/run-invariants.mjs` (`npm run invariants`) check what any
correct engine must say, whatever the numbers are, and they read only the
public output shape, so another implementation can run the same file against
its own output. They run over every file in `examples/`, `excel/fixtures/`
and `golden/fee-basis/`:

1. Annual table rows sum to the monthly model over the hold.
2. The NOI bridge foots: collected rent + recoveries - vacancy - credit loss =
   effective gross revenue; EGR - operating expenses - management fee = NOI;
   year-1 bridge = first annual row; collected rent + free rent + absorption
   vacancy = potential rent.
3. Direct-cap value strictly falls as the cap rate rises.
4. DCF value strictly falls as the discount rate rises, and as the exit cap rises.
5. NPV at the reported IRR is about zero. The IRR is rounded to two places, so
   the law is that NPV just below the reported IRR (0.005 points) is
   non-negative and just above it is non-positive. Unlevered and levered.
6. A loan varied to amortize over 36 months reaches a zero balance on the last
   payment, and no balance ever rises or goes negative.
7. The sensitivity grid's centre cell equals the headline DCF value, and the
   grid falls with the discount rate and with the exit cap.
8. Portfolio totals equal the sum of the members.

A law that fails on a file is listed in an explicit allow-list in the harness
with the file and a reason, and an entry that starts passing fails the run, so
the list cannot go stale.

### Warning pairs

A warning is a contract: it fires if and only if the engine did what it says.
`golden/warnings/` builds, for every engine warning code, a pair of files from a
shipped example (one where the warning fires, one with the triggering field changed)
and asserts that the warning appears in the first and not the second, and that the
outputs the warning text speaks about move, stay equal to the plainly stated
equivalent, or are not claimed about, as the case declares. A default that the text
names (for example 0% CPI) is checked against a file that states it explicitly.

```bash
npm run warning-pairs           # part of npm test
node engine/golden/warnings/run-warning-pairs.mjs --table
```

The runner scans `engine/src/index.ts` for every `.add(` call on a Warnings-typed
receiver (any receiver name, including aliases of one). Each call must pass a plain string
literal code (single, double or backtick quotes; letters, digits, underscore) or be an
explicit entry in the runner's `DYNAMIC_SITES` list; any other form fails the run. A new
literal code fails the run until it has a case in `golden/warnings/cases.mjs` (or an entry
in `UNPAIRED` with the reason). The scanner is self-tested on every run. A known untruthful
warning is listed under `allow` with the reason and the specific checks it excuses (`checks`
is required); the run fails when an allowed failure starts passing, so the entry cannot go
stale.

Planned package: `@ore-format/engine`. Layout: `src/` TypeScript sources,
`dist/` committed build output (so the zero-build demo and static hosting
work), `golden/` locked outputs + harness.
