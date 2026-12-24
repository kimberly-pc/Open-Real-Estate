// ORE reference engine — v0.1.
//
// Pure functions, zero UI/runtime dependencies; compiles to a single ESM file
// that runs identically in Node and the browser. Replaces the thin calc kernel
// and closes its disclosed simplifications:
//   - MG leases: base-year / expense-stop recoveries computed (base year
//     estimated by deflating current expenses at the expense growth rate)
//   - rollover: true two-branch (renewal vs new tenant) expected-value
//     blending, memoized, with branch-correct timing of downtime, free rent,
//     and TI/LC (split, not lumped)
//   - general vacancy: de-duplicated against explicit modeled downtime and abated (free) rent
//   - DCF: mid-period and annual discounting conventions; unfunded free-rent
//     obligations deducted at exit when requested
//   - debt: full amortization schedule, levered cash flows, levered returns
//
// Conformance: engine outputs are locked by the golden files in
// engine/golden/. Any methodology change must re-lock goldens consciously.

import type {
  OreFile, Lease, LeasingProfile, Escalation, GrowthCurve, Warning, LintProblem,
  DirectCap, Dcf, Debt, RentUnit, ExpenseItem, OtherIncome, CapitalItem,
} from "./types.js";

export const ENGINE_VERSION = "0.1.0";

// ---------------------------------------------------------------- utilities

function monthIndex(dateStr: string, startStr: string): number {
  const [y, m] = dateStr.split("-").map(Number) as [number, number];
  const [sy, sm] = startStr.split("-").map(Number) as [number, number];
  return (y - sy) * 12 + (m - sm);
}

function yearOf(dateStr: string): number {
  return Number(dateStr.split("-")[0]);
}

function monthlyTotal(amount: number, unit: RentUnit | "per_sf_per_month" | "per_sf_per_year", sf: number): number {
  switch (unit) {
    case "per_sf_per_month": return amount * sf;
    case "per_sf_per_year": return (amount * sf) / 12;
    case "total_per_month": return amount;
    case "total_per_year": return amount / 12;
  }
}

function rateForYear(curve: GrowthCurve, year1based: number): number {
  if (typeof curve === "number") return curve;
  let rate = curve[0]!.annualPercent;
  for (const step of curve) if (step.fromYear <= year1based) rate = step.annualPercent;
  return rate;
}

/**
 * Month offset of a growth curve's first step: how many months after the
 * analysis start the curve first compounds. With no step month declared the
 * curve steps on each anniversary of the analysis start (offset 12). With a
 * calendar step month (1 = January ... 12 = December) it steps the next time
 * that calendar month begins, 1 to 12 months after the start; a start month
 * that is already the step month waits a full year, so a step month equal to
 * the start month reproduces the anniversary behavior exactly.
 */
function stepOffset(start: string, stepMonth: number | undefined): number {
  if (stepMonth == null) return 12;
  const startMonth = Number(start.split("-")[1]);
  const d = (((stepMonth - startMonth) % 12) + 12) % 12;
  return d === 0 ? 12 : d;
}

/**
 * Compound growth factor from analysis start to month m. The curve compounds
 * once a year at its step months: the first step falls `first` months after
 * the start (see stepOffset; 12 = anniversaries) and the k-th step applies the
 * curve's rate for analysis year k.
 * With `monthly` (marketAssumptions.growthCompounding "monthly") the rate of the
 * curve year in progress instead accrues smoothly, (1+r)^(k/12) for k months into
 * that year; the two agree on every anniversary. Monthly accrual is anchored to the
 * analysis start, so it replaces the step month: `first` is not used.
 */
function growthFactor(curve: GrowthCurve | undefined, m: number, first = 12, monthly = false): number {
  if (curve == null) return 1;
  let f = 1;
  if (monthly) {
    const years = Math.floor(m / 12);
    for (let y = 1; y <= years; y++) f *= 1 + rateForYear(curve, y) / 100;
    const k = m - years * 12;
    if (k > 0) f *= Math.pow(1 + rateForYear(curve, years + 1) / 100, k / 12);
    return f;
  }
  if (m < first) return f;
  const steps = 1 + Math.floor((m - first) / 12);
  for (let y = 1; y <= steps; y++) f *= 1 + rateForYear(curve, y) / 100;
  return f;
}

/** First-step offset for one expense item: its own growthStepMonth, else growth.stepMonth, else anniversaries. */
function itemStepOffset(deal: OreFile, item: ExpenseItem | undefined, start: string): number {
  return stepOffset(start, item?.growthStepMonth ?? deal.marketAssumptions?.growth.stepMonth);
}

/** True when the file declares marketAssumptions.growthCompounding: "monthly". */
function monthlyGrowth(deal: OreFile): boolean {
  return deal.marketAssumptions?.growthCompounding === "monthly";
}

const round0 = (x: number) => Math.round(x);
const round2 = (x: number) => Math.round(x * 100) / 100;

function sum(a: number[], from: number, to: number): number {
  let s = 0;
  for (let i = Math.max(0, from); i < Math.min(a.length, to); i++) s += a[i]!;
  return s;
}

/** Effective leased SF for a lease: explicit leasedSF, else sum of premises[].leasedSF. */
function leaseSF(lease: Lease): number {
  if (lease.leasedSF != null) return lease.leasedSF;
  if (Array.isArray(lease.premises) && lease.premises.length > 0) {
    return lease.premises.reduce((s, p) => s + p.leasedSF, 0);
  }
  return 0;
}

// What the engine does not yet model for each property type beyond industrial.
// A type with no entry is fully covered. The format carries all of these; this
// table is how a file is told, in its own warnings, what was left out.
const UNIT_BASED_TYPES = new Set(["multifamily", "student_housing", "senior_housing", "manufactured_housing", "self_storage"]);
const UNIT_BASED_GAP = "units are computed one lease at a time; unit-mix conventions (loss to lease, concessions, other income, per-unit metrics) are not modeled yet.";
const OFFICE_GAP = "load factors (rentable vs usable area), expense gross-up to occupancy, and parking income are not modeled yet.";
const PROPERTY_TYPE_GAPS: Record<string, string> = {
  office: OFFICE_GAP,
  medical_office: OFFICE_GAP,
  life_science: OFFICE_GAP,
  retail: "percentage rent and recovery pools with anchor exclusions are not modeled yet.",
  multifamily: UNIT_BASED_GAP,
  student_housing: UNIT_BASED_GAP,
  senior_housing: UNIT_BASED_GAP,
  manufactured_housing: UNIT_BASED_GAP,
  self_storage: UNIT_BASED_GAP,
  data_center: "power-based rent (per kW) and utility pass-throughs are not modeled yet.",
  hospitality: "operating revenue (room rate and occupancy) is not modeled; only leases are computed.",
  mixed_use: "conventions specific to each component (unit mix, percentage rent, load factors) are not modeled yet.",
  other: "this property type has no engine conventions of its own.",
};

class Warnings {
  list: Warning[] = [];
  private seen = new Set<string>();
  add(code: string, message: string, dedupeKey?: string) {
    const key = dedupeKey ?? code + message;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ code, message });
  }
}

// ----------------------------------------------------------- space streams
//
// Each space (a lease's premises or a vacant suite) produces monthly arrays:
//   sched   — expected base rent, unabated, for occupied (expected) months
//   free    — expected abated rent (free rent value)
//   pot     — potential base rent if fully occupied (vacancy base)
//   occSF   — expected occupied SF
//   recovNNN— expected SF recovering pro-rata (NNN/NN structures)
//   recovMG — direct recovery dollars (market MG leases that name base-year items)
//   feeSF   — expected SF of those market MG leases, which also reimburse a recoverable percent fee
//   ti, lc  — leasing costs (split)

interface Streams {
  sched: number[]; free: number[]; pot: number[]; occSF: number[];
  recovNNN: number[]; recovMG: number[]; feeSF: number[]; ti: number[]; lc: number[];
}

function emptyStreams(h: number): Streams {
  const z = () => new Array<number>(h).fill(0);
  return { sched: z(), free: z(), pot: z(), occSF: z(), recovNNN: z(), recovMG: z(), feeSF: z(), ti: z(), lc: z() };
}

function addInto(dst: Streams, src: Streams, weight: number, h: number) {
  for (const k of Object.keys(dst) as (keyof Streams)[]) {
    for (let m = 0; m < h; m++) dst[k][m]! += weight * src[k][m]!;
  }
}

/**
 * The area every per-SF metric and pro-rata share divides by: `netRentableAreaSF` when
 * the file declares it, otherwise `buildingSF` (today's behaviour). `grossAreaSF` is
 * descriptive and never a denominator.
 */
export function areaBasisSF(physical: { buildingSF: number; netRentableAreaSF?: number }): number {
  const nra = physical.netRentableAreaSF;
  return typeof nra === "number" && nra > 0 ? nra : physical.buildingSF;
}

interface EngineCtx {
  deal: OreFile;
  start: string;
  buildingSF: number;
  horizon: number;
  warnings: Warnings;
  cpiAnnualPercent: number | null;
  taxOverride?: { expenseId: string; baseAnnual: number };
  /** Recovery pools in force (N8, #130); undefined when no recoverable item names a pool. */
  pools?: PoolCtx;
}

// ----------------------------------------------------------- recovery pools
//
// property.recoveryPools[] gives a group of expenses its own denominator (areaSF)
// and a tenant its own share of it (reimbursement.shares[poolId], else the tenant's
// SF in the pool over areaSF). An item with no poolId keeps the lease's
// proRataSharePercent (default leasedSF / buildingSF), so a file without pools is
// computed exactly as before. Each pool tracks its variable portion separately so
// gross-up uses the same shares and exclusions as the base billing.

interface PoolInfo {
  poolId: string;
  areaSF: number;
  /** Building ids inside the pool, or null when the pool names no buildings or parcels (every space is in it). */
  members: Set<string> | null;
}
interface PoolCtx {
  pools: PoolInfo[];
  ids: Set<string>;
  /** A recoverable controllable item sits in a pool (the expense cap does not reach it). */
  hasControllable: boolean;
}

function resolvePools(deal: OreFile): PoolCtx | undefined {
  const raw = deal.property?.recoveryPools;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const items = (deal.expenses?.items ?? []).filter(
    (i) => typeof i.poolId === "string" && i.recoverable && i.amountUnit !== "percent_of_egr" && !i.belowTheLine,
  );
  const pools: PoolInfo[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    if (p == null || typeof p !== "object" || typeof p.poolId !== "string" || seen.has(p.poolId)) continue;
    if (typeof p.areaSF !== "number" || !(p.areaSF > 0)) continue;
    if (!items.some((i) => i.poolId === p.poolId)) continue;
    seen.add(p.poolId);
    const ids = new Set<string>();
    let restricted = false;
    if (Array.isArray(p.buildings) && p.buildings.length > 0) {
      restricted = true;
      for (const b of p.buildings) ids.add(b);
    }
    if (Array.isArray(p.parcels) && p.parcels.length > 0) {
      restricted = true;
      for (const b of deal.property.buildings ?? []) {
        if (b?.parcelApn != null && p.parcels.includes(b.parcelApn)) ids.add(b.buildingId);
      }
    }
    pools.push({ poolId: p.poolId, areaSF: p.areaSF, members: restricted ? ids : null });
  }
  if (pools.length === 0) return undefined;
  const poolIds = new Set(pools.map((p) => p.poolId));
  return {
    pools,
    ids: poolIds,
    hasControllable: items.some((i) => poolIds.has(i.poolId!) && isControllable(i)),
  };
}

/** SF of a lease's space inside a pool (by premises building, else the lease's building). */
function leaseSFInPool(pool: PoolInfo, lease: Lease): number {
  if (pool.members === null) return leaseSF(lease);
  if (Array.isArray(lease.premises) && lease.premises.length > 0) {
    return lease.premises.reduce((s, p) => s + (pool.members!.has(p.buildingId ?? lease.buildingId ?? "") ? p.leasedSF : 0), 0);
  }
  return lease.buildingId != null && pool.members.has(lease.buildingId) ? leaseSF(lease) : 0;
}

/** A lease's share of each pool, as fractions: its stated shares[poolId], else its SF in the pool over areaSF. */
function leasePoolShares(ctx: EngineCtx, lease: Lease, defaulted: Map<string, string[]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const pool of ctx.pools!.pools) {
    const stated = lease.reimbursement.shares?.[pool.poolId];
    if (typeof stated === "number") out.set(pool.poolId, stated / 100);
    else {
      out.set(pool.poolId, leaseSFInPool(pool, lease) / pool.areaSF);
      const l = defaulted.get(pool.poolId) ?? [];
      l.push(lease.leaseId);
      defaulted.set(pool.poolId, l);
    }
  }
  return out;
}

/** Adds a space's expected SF recovering (a rollover stream's recovNNN) to each pool's recovered fraction. */
function addPoolFrac(ctx: EngineCtx, poolFrac: Map<string, number[]>, recov: number[], sfIn: (p: PoolInfo) => number, totalSF: number) {
  if (totalSF <= 0) return;
  for (const pool of ctx.pools!.pools) {
    const k = sfIn(pool) / totalSF / pool.areaSF;
    if (k === 0) continue;
    const arr = poolFrac.get(pool.poolId)!;
    for (let m = 0; m < arr.length; m++) arr[m]! += recov[m]! * k;
  }
}

interface TaxReassessInfo {
  expenseId: string;
  ratePct: number;
  baseAnnual: number;    // reassessed (going-in) property tax, USD/yr, before growth
  currentAnnual: number; // the file's stated current property tax, USD/yr
  reassessAcq: boolean;
  reassessRev: boolean;
  rateDerived: boolean;
}

/** Effective unit count: property.physical.unitCount if positive, else sum of rentRoll.unitMix[].unitCount. */
function effectiveUnitCount(deal: OreFile): number | null {
  const phys = deal.property?.physical?.unitCount;
  if (typeof phys === "number" && phys > 0) return phys;
  const um = deal.rentRoll?.unitMix;
  if (Array.isArray(um) && um.length > 0) {
    let s = 0;
    for (const u of um) if (typeof u?.unitCount === "number") s += u.unitCount;
    if (s > 0) return s;
  }
  return null;
}

/** Resolve property-tax reassessment config, or null if disabled/inapplicable. */
function resolveTaxReassessment(deal: OreFile): TaxReassessInfo | null {
  const tr = deal.valuation?.taxReassessment;
  if (!tr) return null;
  const price = deal.valuation?.purchasePrice;
  const items = deal.expenses?.items ?? [];
  const taxItem = tr.expenseId
    ? items.find((i) => i.expenseId === tr.expenseId)
    : items.find((i) => i.category === "real_estate_taxes");
  if (!taxItem || price == null) return null;
  const sf = areaBasisSF(deal.property.physical);
  const units = effectiveUnitCount(deal) ?? 0;
  const currentTaxAnnual = taxItem.amountUnit === "per_sf_per_year"
    ? taxItem.amount * sf
    : taxItem.amountUnit === "per_unit_per_year"
      ? taxItem.amount * units
      : taxItem.amount;
  const rateDerived = tr.effectiveTaxRatePercent == null;
  const ratePct = tr.effectiveTaxRatePercent ?? (currentTaxAnnual / price) * 100;
  return {
    expenseId: taxItem.expenseId,
    ratePct,
    baseAnnual: price * (ratePct / 100),
    currentAnnual: currentTaxAnnual,
    reassessAcq: tr.reassessOnAcquisition !== false,
    reassessRev: tr.reassessAtReversion !== false,
    rateDerived,
  };
}

/** Growth curve for a specific expense item (its override, else the global expense curve). */
function itemGrowthCurve(deal: OreFile, expenseId: string): GrowthCurve | undefined {
  const item = (deal.expenses?.items ?? []).find((i) => i.expenseId === expenseId);
  return item?.growthOverridePercent != null ? item.growthOverridePercent : deal.marketAssumptions?.growth.expenses;
}

function escalationFactor(esc: Escalation | undefined, monthsIntoLease: number, ctx: EngineCtx): number {
  if (!esc || esc.type === "none") return 1;
  const freq = esc.frequencyMonths ?? 12;
  const k = Math.floor(monthsIntoLease / freq);
  if (k <= 0) return 1;
  if (esc.type === "fixed_percent") return Math.pow(1 + (esc.rate ?? 0) / 100, k);
  if (esc.type === "cpi") {
    let r = ctx.cpiAnnualPercent;
    if (r == null) {
      ctx.warnings.add("cpi_assumption_missing", "A lease escalates on CPI but marketAssumptions.growth.cpi is absent; 0% CPI assumed.");
      r = 0;
    }
    if (esc.cpiFloorPercent != null) r = Math.max(r, esc.cpiFloorPercent);
    if (esc.cpiCapPercent != null) r = Math.min(r, esc.cpiCapPercent);
    return Math.pow(1 + r / 100, k);
  }
  return 1; // fixed_amount handled by caller (additive)
}

function profileFor(ctx: EngineCtx, spaceType: string | undefined): LeasingProfile | null {
  const profiles = ctx.deal.marketAssumptions?.leasingProfiles ?? {};
  const keys = Object.keys(profiles);
  if (keys.length === 0) return null;
  if (spaceType && profiles[spaceType]) return profiles[spaceType]!;
  if (spaceType && !profiles[spaceType]) {
    ctx.warnings.add("space_type_unmapped", `Space type "${spaceType}" has no leasing profile; first profile ("${keys[0]}") applied.`, "stu:" + spaceType);
  } else if (keys.length > 1) {
    ctx.warnings.add("profile_fallback", `Multiple leasing profiles and no space-type mapping for a lease; first profile ("${keys[0]}") applied.`);
  }
  return profiles[keys[0]!]!;
}

/**
 * The profile for every rollover after the first lease a profile generates.
 * A profile's own terms price the first lease generated for a space (lease-up
 * of a vacant suite, or the first rollover of an in-place lease); from the
 * expiry of that lease on, its rolloverProfile applies. One step only: the
 * named profile may not itself name a rolloverProfile (lint
 * rollover_profile_chain), and an unknown key is a lint error, so the
 * fallbacks here serve invalid files only.
 */
function rolloverProfileOf(ctx: EngineCtx, profile: LeasingProfile): LeasingProfile {
  const key = profile.rolloverProfile;
  if (!key) return profile;
  return ctx.deal.marketAssumptions?.leasingProfiles?.[key] ?? profile;
}

/** Rollover memo, per profile then per event month. */
type RolloverMemo = Map<LeasingProfile, Map<number, Streams>>;

/**
 * A lease's own rollover override (lease.rollover) for its first rollover only, in
 * the units the rollover recurrences use (p is a fraction). Present fields replace
 * the profile's value; absent ones inherit. Never memoized: it is specific to one
 * lease, and every later rollover reverts to the profile (or its rolloverProfile).
 */
interface FirstEvent { p?: number; D?: number; renPct?: number; }

function firstEventOf(lease: Lease): FirstEvent | undefined {
  const r = lease.rollover;
  if (!r) return undefined;
  const f: FirstEvent = {};
  if (r.vacate === true) f.p = 0;
  else if (r.renewalProbabilityPercent != null) f.p = r.renewalProbabilityPercent / 100;
  if (r.downtimeMonths != null) f.D = r.downtimeMonths;
  if (r.renewalRentPercentOfMarket != null) f.renPct = r.renewalRentPercentOfMarket / 100;
  return Object.keys(f).length > 0 ? f : undefined;
}

function marketRate(profile: LeasingProfile, sf: number, m: number, ctx: EngineCtx): number {
  const base = monthlyTotal(profile.marketRent.amount, profile.marketRent.unit, sf);
  return base * growthFactor(ctx.deal.marketAssumptions?.growth.marketRent, m, stepOffset(ctx.start, ctx.deal.marketAssumptions?.growth.stepMonth), monthlyGrowth(ctx.deal));
}

/** Every space priced at market: each lease (per premises when they carry space types) and each vacant suite. */
function marketSpaces(deal: OreFile): { sf: number; spaceType?: string }[] {
  return [
    ...(deal.rentRoll.leases ?? []).flatMap((l) =>
      Array.isArray(l.premises) && l.premises.length > 0 && l.premises.some((p) => p.spaceType)
        ? l.premises.map((p) => ({ sf: p.leasedSF, spaceType: p.spaceType ?? l.spaceType }))
        : [{ sf: leaseSF(l), spaceType: l.spaceType }],
    ),
    ...(deal.rentRoll.vacantSuites ?? []).map((v) => ({ sf: v.sf, spaceType: v.spaceType })),
  ];
}

/**
 * Building-level market rent for month m, SF-weighted across the spaces in the
 * rent roll (each lease and vacant suite priced by its own leasing profile via
 * spaceType). With one profile — or no spaceType mapping — this reduces exactly
 * to the single profile's rate on the full building SF.
 */
function blendedMarketMonthlyRent(ctx: EngineCtx, m: number): number | null {
  const profiles = ctx.deal.marketAssumptions?.leasingProfiles ?? {};
  const keys = Object.keys(profiles);
  if (keys.length === 0) return null;
  let num = 0, den = 0;
  const spaces = marketSpaces(ctx.deal);
  for (const s of spaces) {
    const p = profileFor(ctx, s.spaceType);
    if (!p) continue;
    num += marketRate(p, s.sf, m, ctx);
    den += s.sf;
  }
  if (den <= 0) return marketRate(profiles[keys[0]!]!, ctx.buildingSF, m, ctx);
  return (num / den) * ctx.buildingSF;
}

/**
 * Expected-value stream from a rollover event at month t, memoized.
 * Renewal branch: lease starts at t (no downtime) at renewal % of market.
 * New-tenant branch: downtime, then a market lease with new-tenant costs.
 * Both branches recurse into the next rollover with full two-branch blending.
 */
function rolloverStreams(t: number, sf: number, profile: LeasingProfile, ctx: EngineCtx, memo: RolloverMemo, first?: FirstEvent): Streams {
  const h = ctx.horizon;
  let byMonth: Map<number, Streams> | undefined;
  if (!first) {
    byMonth = memo.get(profile);
    if (!byMonth) memo.set(profile, (byMonth = new Map()));
    const cached = byMonth.get(t);
    if (cached) return cached;
  }
  const out = emptyStreams(h);
  byMonth?.set(t, out); // set before recursing (cycles impossible: t strictly increases)
  if (t >= h) return out;
  const next = rolloverProfileOf(ctx, profile);

  const p = first?.p ?? (profile.renewalProbabilityPercent ?? 0) / 100;
  const T = profile.termMonths;
  const D = first?.D ?? profile.downtimeMonths ?? 0;
  const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";
  const hy = hybridIds(profile);
  if ((profile.reimbursementStructure ?? "nnn") === "mg" && !hy) {
    ctx.warnings.add("market_mg_simplified", "MG leasing profile: first-calendar-year base year means near-zero recoveries early in each market lease; engine models zero recoveries for market MG leases.");
  }

  // renewal branch (weight p)
  if (p > 0) {
    const br = emptyStreams(h);
    const rate0 = (first?.renPct ?? (profile.renewalRentPercentOfMarket ?? 100) / 100) * marketRate(profile, sf, t, ctx);
    const Fr = profile.renewal?.freeRentMonths ?? 0;
    leaseSegment(br, t, T, rate0, Fr, nnn, sf, profile.escalation, ctx, hy);
    br.ti[t]! += (profile.renewal?.tiPerSF ?? 0) * sf;
    br.lc[t]! += ((profile.renewal?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, T, ctx);
    addInto(br, rolloverStreams(t + T, sf, next, ctx, memo), 1, h);
    addInto(out, br, p, h);
  }

  // new-tenant branch (weight 1-p)
  if (p < 1) {
    const bn = emptyStreams(h);
    for (let m = t; m < Math.min(t + D, h); m++) bn.pot[m]! += marketRate(profile, sf, m, ctx); // downtime: potential rent, no occupancy
    const s = t + D;
    if (s < h || true) {
      const rate0 = marketRate(profile, sf, Math.min(s, h - 1), ctx);
      const Fn = profile.newTenant?.freeRentMonths ?? 0;
      leaseSegment(bn, s, T, rate0, Fn, nnn, sf, profile.escalation, ctx, hy);
      if (s < h) {
        bn.ti[s]! += (profile.newTenant?.tiPerSF ?? 0) * sf;
        bn.lc[s]! += ((profile.newTenant?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, T, ctx);
      }
      addInto(bn, rolloverStreams(s + T, sf, next, ctx, memo), 1, h);
    }
    addInto(out, bn, 1 - p, h);
  }
  return out;
}

/**
 * Resolve a lease's renewal option into a renewal-branch override, or null.
 * Only options with a *stated* rent (fixed / percent_of_market) or a rentFloor
 * differ from the generic market rollover; a "market" option without a floor is
 * the generic case and stays on the profile path. A stated option rent is capped
 * at market — a rational tenant will not renew above market, so an
 * out-of-the-money option is ignored, and an in-the-money (below-market) option
 * correctly lowers the renewal-branch rent.
 *
 * rentFloor (N2): the renewal rent is never less than the floor, so the branch
 * is priced at max(floor, base) where base is market x renewalRentPercentOfMarket
 * (market basis) or the capped option rent (fixed / percent_of_market). The
 * floor is "last_payable_rent" (the lease's contract rent in its final month,
 * before free-rent abatement) or a number in the lease's baseRent.unit. When the
 * floor binds the renewal is priced above market, so a warning says the tenant
 * may rationally decline.
 */
interface RenewalOverride {
  leaseId: string;
  rate0: number;
  termMonths: number;
  isFixed: boolean;
  basis: "market" | "fixed" | "percent_of_market";
  rawFixedMonthly?: number;
  percentOfMarket?: number;
  remainingCount: number;
  belowMarket: boolean;
}

type RentFloor = "last_payable_rent" | number;

function renewalFloorOf(opt: { rentFloor?: unknown }): RentFloor | null {
  const f = opt.rentFloor;
  if (f === "last_payable_rent") return f;
  if (typeof f === "number" && Number.isFinite(f) && f >= 0) return f;
  return null;
}

function resolveRenewalOption(lease: Lease, profile: LeasingProfile, expiry: number, ctx: EngineCtx): RenewalOverride | null {
  const opt = (lease.options ?? []).find((o) => o.type === "renewal") as
    | { type: string; rentBasis?: string; fixedRent?: number; percentOfMarket?: number; renewalTermMonths?: number; renewalCount?: number; rentFloor?: unknown }
    | undefined;
  if (!opt) return null;
  const basis = opt.rentBasis ?? "market";
  const floor = renewalFloorOf(opt);
  if (basis === "market" && floor == null) return null;
  const lsf = leaseSF(lease);
  const market = marketRate(profile, lsf, expiry, ctx);
  let optRent: number;
  let rawFixedMonthly: number | undefined;
  let percentOfMarket: number | undefined;
  let rate0: number;
  let isFixed = false;
  let termMonths = profile.termMonths;
  let belowMarket = false;
  if (basis === "fixed") {
    if (opt.fixedRent == null) return null;
    rawFixedMonthly = monthlyTotal(opt.fixedRent, lease.baseRent.unit, lsf);
    optRent = rawFixedMonthly;
  } else if (basis === "percent_of_market") {
    if (opt.percentOfMarket == null) return null;
    percentOfMarket = opt.percentOfMarket;
    optRent = (opt.percentOfMarket / 100) * market;
  } else if (basis === "market") {
    optRent = ((profile.renewalRentPercentOfMarket ?? 100) / 100) * market; // the generic renewal rent
  } else {
    return null;
  }
  if (basis === "market") {
    rate0 = optRent; // a floor-only option: the profile's term and escalation, the rent floored below
  } else {
    rate0 = Math.min(optRent, market);
    isFixed = basis === "fixed";
    termMonths = opt.renewalTermMonths ?? profile.termMonths;
    belowMarket = optRent < market - 1e-6;
  }
  if (floor != null) {
    // last payable rent: the contract rent in the lease's final month (expiry is the first month after it)
    const floorRent = floor === "last_payable_rent"
      ? (expiry >= 1 ? contractRate(lease, expiry - 1, ctx) : 0)
      : monthlyTotal(floor, lease.baseRent.unit, leaseSF(lease));
    // a non-finite floor (an absurd stated number) is ignored rather than priced as Infinity
    if (Number.isFinite(floorRent) && floorRent > rate0 + 1e-6) {
      // the warning is about a renewal that is modelled; with no renewal probability it is moot
      if ((profile.renewalProbabilityPercent ?? 0) > 0) ctx.warnings.add("renewal_floor_binds", `Lease ${lease.leaseId}: the renewal rent floor (${floor === "last_payable_rent" ? "last payable rent" : "stated floor"}) is above the market-based renewal rent at expiry, so the renewal branch is priced at the floor, above market. A rational tenant may not renew above market: consider lowering renewalProbabilityPercent.`, "rfloor:" + lease.leaseId);
      rate0 = floorRent;
      belowMarket = false;
    }
  }
  return {
    leaseId: lease.leaseId,
    rate0,
    termMonths,
    isFixed,
    basis: basis === "fixed" ? "fixed" : basis === "percent_of_market" ? "percent_of_market" : "market",
    rawFixedMonthly,
    percentOfMarket,
    remainingCount: basis === "market" ? 1 : Math.max(1, Math.floor(opt.renewalCount ?? 1)),
    belowMarket,
  };
}

/**
 * Rollover at a lease's own expiry when it holds a stated-rent renewal option.
 * Same two-branch blend as rolloverStreams, but the renewal branch uses the
 * contractual option rent and term. Chains consecutive renewal options when
 * remainingCount > 1, pricing each option against projected market at its own
 * exercise date; declining at any step or exhausting remainingCount reverts to
 * the generic (memoized) market rollover path.
 */
function rolloverWithRenewalOption(t: number, sf: number, profile: LeasingProfile, ctx: EngineCtx, memo: RolloverMemo, ov: RenewalOverride, first?: FirstEvent): Streams {
  const h = ctx.horizon;
  const out = emptyStreams(h);
  if (t >= h) return out;
  const next = rolloverProfileOf(ctx, profile);
  const p = first?.p ?? (profile.renewalProbabilityPercent ?? 0) / 100;
  const T = profile.termMonths;
  const D = first?.D ?? profile.downtimeMonths ?? 0;
  const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";
  const hy = hybridIds(profile);

  // renewal branch (weight p): tenant exercises the option — its rent and term
  if (p > 0) {
    const br = emptyStreams(h);
    const esc = ov.isFixed ? undefined : profile.escalation; // a fixed option holds flat over its term
    const Fr = profile.renewal?.freeRentMonths ?? 0;
    leaseSegment(br, t, ov.termMonths, ov.rate0, Fr, nnn, sf, esc, ctx, hy);
    br.ti[t]! += (profile.renewal?.tiPerSF ?? 0) * sf;
    br.lc[t]! += ((profile.renewal?.lcPercentOfRent ?? 0) / 100) * termRentTotal(ov.rate0, esc, ov.termMonths, ctx);
    const tNext = t + ov.termMonths;
    if (ov.remainingCount > 1 && tNext < h) {
      const mktNext = marketRate(profile, sf, tNext, ctx);
      const optRentNext = ov.basis === "fixed"
        ? ov.rawFixedMonthly!
        : (ov.percentOfMarket! / 100) * mktNext;
      const nextOv: RenewalOverride = {
        ...ov,
        rate0: Math.min(optRentNext, mktNext),
        remainingCount: ov.remainingCount - 1,
        belowMarket: optRentNext < mktNext - 1e-6,
      };
      addInto(br, rolloverWithRenewalOption(tNext, sf, profile, ctx, memo, nextOv), 1, h);
    } else {
      addInto(br, rolloverStreams(tNext, sf, next, ctx, memo), 1, h);
    }
    addInto(out, br, p, h);
  }
  // new-tenant branch (weight 1-p): tenant declines — market re-let (unchanged)
  if (p < 1) {
    const bn = emptyStreams(h);
    for (let m = t; m < Math.min(t + D, h); m++) bn.pot[m]! += marketRate(profile, sf, m, ctx);
    const s = t + D;
    const rate0 = marketRate(profile, sf, Math.min(s, h - 1), ctx);
    const Fn = profile.newTenant?.freeRentMonths ?? 0;
    leaseSegment(bn, s, T, rate0, Fn, nnn, sf, profile.escalation, ctx, hy);
    if (s < h) {
      bn.ti[s]! += (profile.newTenant?.tiPerSF ?? 0) * sf;
      bn.lc[s]! += ((profile.newTenant?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, T, ctx);
    }
    addInto(bn, rolloverStreams(s + T, sf, next, ctx, memo), 1, h);
    addInto(out, bn, 1 - p, h);
  }
  if (ov.belowMarket && p < 1) {
    ctx.warnings.add("renewal_option_below_market", `Lease ${ov.leaseId}: renewal option is below projected market at expiry; the renewal branch is modeled at the option rent, but renewal probability is ${first?.p != null ? "the lease's rollover override" : "the market profile's"} ${Math.round(p * 100)}% — a rational tenant is likelier to exercise an in-the-money option, so raise renewalProbabilityPercent to reflect it.`, "ropt-bm:" + ov.leaseId);
  }
  return out;
}

/**
 * The base-year items of a market MG profile (hybrid recovery), or null. Only an MG profile that
 * names at least one item is hybrid; every other MG profile stays at zero recoveries.
 */
function hybridIds(profile: LeasingProfile): string[] | null {
  const ids = profile.baseYearExpenseIds;
  return profile.reimbursementStructure === "mg" && ids && ids.length > 0 ? ids : null;
}

/** Recoverable fixed expenses (monthly, building level) split into the named base-year items and the rest, net of exclusions. */
function hybridSplit(ctx: EngineCtx, m: number, ids: string[], excludeIds?: string[]): { net: number; base: number } {
  const all = (ctx.deal.expenses?.items ?? []).map((it) => it.expenseId);
  const notBase = all.filter((id) => !ids.includes(id));
  return {
    net: expensesAt(ctx, m, [...(excludeIds ?? []), ...ids]).recoverableFixed,
    base: expensesAt(ctx, m, [...(excludeIds ?? []), ...notBase]).recoverableFixed,
  };
}

/**
 * One occupied lease segment: rent with escalations, free rent at start, occupancy, NNN recovery share.
 * `hy` (market MG profile naming base-year items): the lease recovers its share of the net items, plus
 * its share of the base-year items' increase over their level in the lease's first month, and
 * also its share of a recoverable percent fee (feeSF).
 */
function leaseSegment(dst: Streams, start: number, term: number, rate0: number, freeMonths: number, nnn: boolean, sf: number, esc: Escalation | undefined, ctx: EngineCtx, hy: string[] | null = null) {
  const base0 = hy ? hybridSplit(ctx, Math.max(0, start), hy).base : 0;
  for (let m = Math.max(0, start); m < Math.min(start + term, ctx.horizon); m++) {
    const t = m - start;
    let rate = rate0 * escalationFactor(esc, t, ctx);
    if (esc?.type === "fixed_amount") rate = rate0; // per-SF fixed-amount steps for market leases not modeled; warn once
    dst.pot[m]! += rate;
    dst.occSF[m]! += sf;
    if (nnn) dst.recovNNN[m]! += sf;
    if (hy) {
      const sp = hybridSplit(ctx, m, hy);
      dst.recovMG[m]! += (sf / ctx.buildingSF) * (sp.net + Math.max(0, sp.base - base0));
      dst.feeSF[m]! += sf;
    }
    if (t < freeMonths) dst.free[m]! += rate;
    else dst.sched[m]! += rate;
  }
  if (esc?.type === "fixed_amount") {
    ctx.warnings.add("market_fixed_amount_escalation", "fixed_amount escalation on a leasing profile is modeled as flat rent; use fixed_percent for market profiles in v0.1.");
  }
}

function termRentTotal(rate0: number, esc: Escalation | undefined, term: number, ctx: EngineCtx): number {
  let s = 0;
  for (let t = 0; t < term; t++) {
    s += esc?.type === "fixed_amount" ? rate0 : rate0 * escalationFactor(esc, t, ctx);
  }
  return s;
}

// ------------------------------------------------------- in-place contracts

function contractRate(lease: Lease, m: number, ctx: EngineCtx): number {
  const sched = lease.baseRent.schedule;
  let step = sched[0]!;
  let found = false;
  for (const s of sched) {
    if (monthIndex(s.startDate, ctx.start) <= m) { step = s; found = true; }
  }
  if (!found && m >= monthIndex(lease.commencementDate, ctx.start)) {
    // pre-commencement queries (metrics on a signed-not-yet-commenced lease) are fine
    ctx.warnings.add("schedule_starts_late", `Lease ${lease.leaseId}: rent schedule starts after an analysis month; earliest step used.`, "ssl:" + lease.leaseId);
  }
  const lsf = leaseSF(lease);
  let rate = monthlyTotal(step.amount, lease.baseRent.unit, lsf);
  const esc = lease.escalation;
  const last = sched[sched.length - 1]!;
  const lastStart = monthIndex(last.startDate, ctx.start);
  if (esc && esc.type !== "none" && lastStart <= m) {
    const base = monthlyTotal(last.amount, lease.baseRent.unit, lsf);
    const monthsSince = m - lastStart;
    if (esc.type === "fixed_amount") {
      const k = Math.floor(monthsSince / (esc.frequencyMonths ?? 12));
      rate = base + monthlyTotal(esc.amount ?? 0, lease.baseRent.unit, lsf) * k;
    } else {
      rate = base * escalationFactor(esc, monthsSince, ctx);
    }
  }
  return rate;
}

// rentFactor: the share of base rent the tenant still owes in the hold cash flow, counting only
// periods the buyer bears. creditedFactor: the same with seller-credited periods (creditedAtClosing)
// also applied; the gap between the two, times the contract rent, is that month's closing credit.
// abatesReimb is read over every period, credited or not: the credit covers base rent only.
function abatement(lease: Lease, m: number, ctx: EngineCtx): { rentFactor: number; creditedFactor: number; abatesReimb: boolean } {
  let factor = 1;
  let all = 1;
  let abatesReimb = false;
  for (const fr of lease.freeRent ?? []) {
    if (monthIndex(fr.startDate, ctx.start) <= m && m <= monthIndex(fr.endDate, ctx.start)) {
      const pct = (fr.percentAbated ?? 100) / 100;
      all *= 1 - pct;
      if (!fr.creditedAtClosing) factor *= 1 - pct;
      if (fr.abatesReimbursements) abatesReimb = true;
    }
  }
  return { rentFactor: factor, creditedFactor: all, abatesReimb };
}

// --------------------------------------------------------------- expenses

interface ExpenseMonth {
  aboveFixed: number;          // above-the-line non-mgmt expenses (all)
  recoverableFixed: number;    // recoverable subset (non-mgmt), every item whether pooled or not
  recoverableUnpooled: number; // the part of recoverableFixed with no recovery pool (recovered at the lease's proRataSharePercent)
  recoverableControllable: number; // unpooled recoverable subset that is controllable (cap-eligible)
  /** Recoverable dollars of each recovery pool in force, by poolId. */
  pools: Record<string, { recoverable: number; variable: number }>;
  recoverableVariable: number; // unpooled recoverable subset flagged variable (gross-up eligible)
  belowLine: number;
  mgmtPct: number;             // all percent_of_egr items, as a fraction (reporting only)
  /** Percent items by fee base, as fractions: all of them, and the recoverable subset. */
  pct: FeePct;
  pctRec: FeePct;
}

/** Fee-base buckets (expense item `percentOf`): egr (default), scheduled_rent, scheduled_total. */
interface FeePct { egr: number; rent: number; total: number }

// ----------------------------------------------------------- other income
//
// rentRoll.otherIncome.items[]: income that is not lease rent (laundry, parking,
// storage, fees, pass-throughs). Each line is an annual or monthly amount that
// grows once a year on the analysis anniversary, like expenses, and stops after
// the month containing endsOn. It adds no SF and never rolls over. A line that
// is subject to general vacancy (the default) joins the base the general
// vacancy percent is applied to; a line that is not skips that deduction. Credit
// loss applies to both kinds. A percent fee is charged on other income on the base
// it names (egr: after allowances; scheduled_total: before them; scheduled_rent:
// never), but tenants do not reimburse a fee on it, so a recoverable fee is solved
// on lease revenue alone.

function otherIncomeAt(deal: OreFile, start: string, m: number): { subject: number; exempt: number } {
  const out = { subject: 0, exempt: 0 };
  for (const line of deal.rentRoll.otherIncome?.items ?? []) {
    if (line.endsOn != null && m > monthIndex(line.endsOn, start)) continue;
    const base = line.amountUnit === "total_per_month" ? line.amount : line.amount / 12;
    const v = base * growthFactor(line.growth ?? 0, m);
    if (line.subjectToGeneralVacancy === false) out.exempt += v; else out.subject += v;
  }
  return out;
}

/** Controllable classification: explicit flag, else category default (taxes/insurance/utilities are not controllable). */
function isControllable(item: ExpenseItem): boolean {
  if (item.controllable != null) return item.controllable;
  return !(item.category === "real_estate_taxes" || item.category === "insurance" || item.category === "utilities");
}

function expensesAt(ctx: EngineCtx, m: number, excludeIds?: string[], capExcludeIds?: string[]): ExpenseMonth {
  const out: ExpenseMonth = { aboveFixed: 0, recoverableFixed: 0, recoverableUnpooled: 0, pools: Object.create(null), recoverableControllable: 0, recoverableVariable: 0, belowLine: 0, mgmtPct: 0, pct: { egr: 0, rent: 0, total: 0 }, pctRec: { egr: 0, rent: 0, total: 0 } };
  const growth = ctx.deal.marketAssumptions?.growth.expenses;
  for (const item of ctx.deal.expenses?.items ?? []) {
    if (excludeIds?.includes(item.expenseId)) continue;
    if (item.amountUnit === "percent_of_egr") {
      const f = item.amount / 100;
      const basis = item.percentOf === "scheduled_rent" ? "rent" : item.percentOf === "scheduled_total" ? "total" : "egr";
      out.mgmtPct += f;
      out.pct[basis] += f;
      if (item.recoverable) out.pctRec[basis] += f;
      continue;
    }
    let annual = item.amountUnit === "per_sf_per_year"
      ? item.amount * ctx.buildingSF
      : item.amountUnit === "per_unit_per_year"
        ? item.amount * (effectiveUnitCount(ctx.deal) ?? 0)
        : item.amount;
    if (ctx.taxOverride && item.expenseId === ctx.taxOverride.expenseId) annual = ctx.taxOverride.baseAnnual; // property tax reassessed to purchase price
    const curve = item.growthOverridePercent != null ? item.growthOverridePercent : growth;
    const monthly = (annual / 12) * growthFactor(curve, m, itemStepOffset(ctx.deal, item, ctx.start), monthlyGrowth(ctx.deal));
    if (item.belowTheLine) out.belowLine += monthly;
    else {
      out.aboveFixed += monthly;
      if (item.recoverable) {
        out.recoverableFixed += monthly;
        // a lease's expenseCap.excludedExpenseIds takes an item out of that lease's controllable (capped) pool
        if (item.poolId != null && ctx.pools?.ids.has(item.poolId)) {
          const pm = (out.pools[item.poolId] ??= { recoverable: 0, variable: 0 });
          pm.recoverable += monthly;
          if (item.variable) pm.variable += monthly;
        } else {
          out.recoverableUnpooled += monthly;
          if (isControllable(item) && !capExcludeIds?.includes(item.expenseId)) out.recoverableControllable += monthly;
          if (item.variable) out.recoverableVariable += monthly;
        }
      }
    }
  }
  // Capital items with amortizationYears: the dated amount is charged straight-line as an operating
  // expense from the item's first month, not as a below-the-line outlay. Recoverable ones join the
  // recoverable pool (never cap-eligible); excluding an item by lease exclusions is not offered.
  for (const item of ctx.deal.expenses?.capitalItems ?? []) {
    if (item.amortizationYears == null || !(item.amortizationYears > 0)) continue;
    const span = capitalItemMonths(item, ctx.start);
    const total = capitalItemTotal(ctx.deal, item, ctx.buildingSF);
    if (!span || total == null) continue;
    const months = Math.round(item.amortizationYears * 12);
    if (m < span.first || m >= span.first + months) continue;
    const monthly = total / months;
    out.aboveFixed += monthly;
    if (item.recoverable) { out.recoverableFixed += monthly; out.recoverableUnpooled += monthly; }
  }
  return out;
}

/** Recoverable fixed expenses for a single lease's recovery base (handles per-lease exclusions). */
function leaseRecovBase(ctx: EngineCtx, m: number, lease: Lease): number {
  return expensesAt(ctx, m, lease.reimbursement.excludedExpenses).recoverableFixed;
}

/**
 * A lease's billed recoverable dollars in a month under recovery pools: its share of
 * each pool's recoverable expenses plus its proRataSharePercent share of the
 * unpooled ones, after the lease's own exclusions.
 */
function leaseBilled(ctx: EngineCtx, m: number, lease: Lease, share: number, shares: Map<string, number>): number {
  const e = expensesAt(ctx, m, lease.reimbursement.excludedExpenses);
  let b = share * e.recoverableUnpooled;
  for (const [id, s] of shares) b += s * (e.pools[id]?.recoverable ?? 0);
  return b;
}

/**
 * Annual ceiling on a capped lease's recoverable controllable expenses, per analysis
 * year (1-based, returned 0-indexed). Year 1 equals the base in every basis, so a cap
 * never bites in the base year. Non-cumulative requires the prior year's billed amount,
 * hence the iterative pass.
 */
function capCeilingsAnnual(ctx: EngineCtx, lease: Lease, years: number): number[] {
  const cap = lease.reimbursement.expenseCap!;
  const excl = lease.reimbursement.excludedExpenses;
  const c = cap.capPercent / 100;
  const basis = cap.basis ?? "cumulative_compounded";
  const capExcl = cap.excludedExpenseIds;
  const base = cap.baseYearControllableAmount ?? expensesAt(ctx, 0, excl, capExcl).recoverableControllable * 12;
  const actual = (y: number) => expensesAt(ctx, (y - 1) * 12, excl, capExcl).recoverableControllable * 12;
  const out: number[] = [];
  if (basis === "non_cumulative") {
    let prevPaid = base;
    for (let y = 1; y <= years; y++) {
      const ceiling = y === 1 ? base : prevPaid * (1 + c);
      out.push(ceiling);
      prevPaid = Math.min(actual(y), ceiling);
    }
  } else {
    for (let y = 1; y <= years; y++) {
      out.push(basis === "cumulative" ? base * (1 + c * (y - 1)) : base * Math.pow(1 + c, y - 1));
    }
  }
  return out;
}

// ------------------------------------------------------------ the model

export interface MonthlyModel {
  sched: number[]; free: number[]; pot: number[]; occSF: number[];
  umDeduct: number[];
  recoveries: number[]; otherIncome: number[]; generalVacancyLoss: number[]; creditLoss: number[];
  egr: number[]; opexFixed: number[]; mgmtFee: number[]; noi: number[];
  belowLine: number[]; capitalItems: number[]; ti: number[]; lc: number[]; cashFlow: number[];
  contractVsMarket: number[];
  /** Seller closing credits (creditedAtClosing), one entry per lease and kind; empty when none are flagged. */
  closingCredits: ClosingCreditItem[];
}

export interface ClosingCreditItem { leaseId: string; kind: "freeRent" | "tenantImprovements" | "leasingCommissions"; amount: number }

export function buildModel(deal: OreFile, horizon: number, warnings: Warnings): MonthlyModel {
  const start = deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate;
  const reassess = resolveTaxReassessment(deal);
  const ctx: EngineCtx = {
    deal, start,
    buildingSF: areaBasisSF(deal.property.physical),
    horizon,
    warnings,
    cpiAnnualPercent: deal.marketAssumptions?.growth.cpi != null
      ? rateForYear(deal.marketAssumptions.growth.cpi, 1) : null,
    taxOverride: reassess?.reassessAcq ? { expenseId: reassess.expenseId, baseAnnual: reassess.baseAnnual } : undefined,
    pools: resolvePools(deal),
  };
  if (deal.valuation?.taxReassessment && !reassess) {
    warnings.add("tax_reassessment_skipped", "valuation.taxReassessment is set but could not be applied (needs valuation.purchasePrice and a real_estate_taxes expense or a matching expenseId).");
  } else if (reassess?.rateDerived) {
    warnings.add("tax_rate_derived", `Property-tax reassessment: effective rate derived from current taxes ÷ purchase price (${round2(reassess.ratePct)}%); this assumes current taxes already reflect the price. State valuation.taxReassessment.effectiveTaxRatePercent for a long-held asset.`);
  }
  if (deal.marketAssumptions?.growth.cpi != null && typeof deal.marketAssumptions.growth.cpi !== "number") {
    warnings.add("cpi_curve_flattened", "CPI growth curve provided; engine v0.1 applies the year-1 CPI rate to CPI lease escalations across all years.");
  }
  const feeSimple = deal.valuation?.interestAppraised === "fee_simple";
  if (feeSimple) {
    warnings.add("fee_simple_basis", "interestAppraised is fee_simple: in-place leases are replaced with market terms from the analysis start.");
  }

  const total = emptyStreams(horizon);
  const mgRecov = new Array<number>(horizon).fill(0);
  // pro-rata share (fraction of the building) of hybrid MG leases, which also reimburse a recoverable percent fee
  const hybFeeShare = new Array<number>(horizon).fill(0);
  // gross-up provision: recorded per lease-month, resolved once occupancy is known (after rollover and lease-up)
  const grossUps: { m: number; leaseId: string; share: number; adminMarkup: number; gu: number; pshares: Map<string, number> | null; excl?: string[]; capped: boolean }[] = [];
  const buildingGU = deal.expenses?.grossUpOccupancyPercent ?? 0;
  const contractVsMarket = new Array<number>(horizon).fill(0);
  const closingCredits: ClosingCreditItem[] = [];
  // Leases flagged excludeFromGeneralVacancy: their potential rent, and their expense recoveries
  // (SF-fraction part and direct-dollar part, kept apart because the first scales with the month's
  // recoverable expenses), come out of the base the general-vacancy allowance is charged on.
  const gvExPot = new Array<number>(horizon).fill(0);
  const gvExFree = new Array<number>(horizon).fill(0);
  const gvExRecFrac = new Array<number>(horizon).fill(0);
  const gvExRecDirect = new Array<number>(horizon).fill(0);
  // recovery pools: the fraction of each pool recovered in a month, and the leases that took a defaulted share
  const poolFrac = new Map<string, number[]>();
  for (const p of ctx.pools?.pools ?? []) poolFrac.set(p.poolId, new Array<number>(horizon).fill(0));
  const defaultedShares = new Map<string, string[]>();

  // --- in-place leases (or market terms throughout, if fee simple)
  for (const lease of deal.rentRoll.leases ?? []) {
    const lsf = leaseSF(lease);
    const premSpaceTypes = Array.isArray(lease.premises) && lease.premises.length > 0
      ? new Set(lease.premises.map((p) => p.spaceType).filter((s): s is string => typeof s === "string"))
      : null;
    const effectiveSpaceType = lease.spaceType ?? (premSpaceTypes && premSpaceTypes.size === 1 ? [...premSpaceTypes][0] : undefined);
    const profile = profileFor(ctx, effectiveSpaceType);
    const memo: RolloverMemo = new Map();
    if (feeSimple) {
      if (profile) {
        const fs = rolloverStreams(0, lsf, profile, ctx, memo);
        addInto(total, fs, 1, horizon);
        if (ctx.pools) addPoolFrac(ctx, poolFrac, fs.recovNNN, (p) => leaseSFInPool(p, lease), lsf);
      }
      continue;
    }
    const expiry = monthIndex(lease.expirationDate, ctx.start) + 1; // active through expiration month
    const c0 = Math.max(0, monthIndex(lease.commencementDate, ctx.start)); // signed-not-yet-commenced: nothing before commencement
    const share = (lease.reimbursement.proRataSharePercent ?? (lsf / ctx.buildingSF) * 100) / 100;
    const structure = lease.reimbursement.structure;
    // recovery pools: this lease's share of each pool, and its billed dollars (undefined without pools)
    const pshares = ctx.pools && structure !== "gross" ? leasePoolShares(ctx, lease, defaultedShares) : null;
    const billedBase = (m: number) => pshares ? leaseBilled(ctx, m, lease, share, pshares) : share * leaseRecovBase(ctx, m, lease);

    // MG / expense-stop base
    let mgBaseMonthly: number | null = null;
    // Hybrid recovery: an MG lease that names base-year items recovers every other recoverable item net
    const hyIds = structure === "mg" && lease.reimbursement.baseYearExpenseIds?.length ? lease.reimbursement.baseYearExpenseIds : null;
    if (lease.reimbursement.baseYearExpenseIds?.length && structure !== "mg") {
      warnings.add("base_year_ids_ignored", `Lease ${lease.leaseId}: baseYearExpenseIds applies to MG leases only; ignored on a ${structure} lease.`, "byi:" + lease.leaseId);
    }
    if (structure === "mg") {
      const r = lease.reimbursement;
      if (r.expenseStopPerSF != null) {
        mgBaseMonthly = (r.expenseStopPerSF * lsf) / 12 / share; // stop stated per tenant SF; convert to building-level base
        warnings.add("mg_stop_applied", `Lease ${lease.leaseId}: expense-stop recovery computed (share of recoverable expenses above $${r.expenseStopPerSF}/SF/yr).`, "stop:" + lease.leaseId);
      } else if (r.baseYearExpenseAmount != null) {
        // exact base-year expenses provided — no deflation estimate, no warning
        mgBaseMonthly = r.baseYearExpenseAmount / 12;
      } else if (r.baseYear != null) {
        const yearsBack = yearOf(ctx.start) - r.baseYear;
        const g = rateForYear(deal.marketAssumptions?.growth.expenses ?? 0, 1);
        // The base year predates the sale, so deflate the tax the file states, not the reassessed
        // tax (valuation.taxReassessment), which would overstate the base and understate recoveries.
        const noTaxCtx = { ...ctx, taxOverride: undefined };
        const recovNow = hyIds ? hybridSplit(noTaxCtx, 0, hyIds, r.excludedExpenses).base : expensesAt(noTaxCtx, 0, r.excludedExpenses).recoverableFixed;
        mgBaseMonthly = recovNow / Math.pow(1 + g / 100, Math.max(0, yearsBack));
        const taxNote = ctx.taxOverride ? " Property tax is taken at the file's stated amount, before the valuation.taxReassessment increase." : "";
        warnings.add("mg_base_year_estimated", `Lease ${lease.leaseId}: ${r.baseYear} base-year expenses estimated by deflating current recoverable expenses at ${g}%/yr; provide the actual base-year amount via reimbursement.baseYearExpenseAmount for precision.${taxNote}`, "mgest:" + lease.leaseId);
      } else {
        warnings.add("mg_no_base", `Lease ${lease.leaseId}: MG lease has neither baseYear nor expenseStopPerSF; zero recoveries modeled.`, "mgnb:" + lease.leaseId);
      }
    }
    // Under pools, an MG lease's base is tenant-level dollars: its expense stop, else its billed share
    // at month 0 of the stated (or deflated) base-year amount. Equals share x the building-level base
    // when no item is pooled.
    let mgTenantBase: number | null = null;
    if (pshares && structure === "mg" && mgBaseMonthly != null) {
      const e0 = expensesAt(ctx, 0, lease.reimbursement.excludedExpenses).recoverableFixed;
      mgTenantBase = lease.reimbursement.expenseStopPerSF != null
        ? (lease.reimbursement.expenseStopPerSF * lsf) / 12
        : e0 > 0 ? (billedBase(0) / e0) * mgBaseMonthly : 0;
    }
    // a lease that excludes a percent-of-EGR item does not reimburse the fee (the fee solve is building-wide)
    const excludesPercentItem = (lease.reimbursement.excludedExpenses ?? []).some((id) =>
      (deal.expenses?.items ?? []).some((it) => it.expenseId === id && it.amountUnit === "percent_of_egr"));
    // admin/management fee markup the lease lets the landlord add to recoveries
    const adminMarkup = 1 + (lease.reimbursement.adminFeePercent ?? 0) / 100;

    // controllable-expense cap: ceilings on the recoverable controllable expenses (NNN/NN)
    const cap = lease.reimbursement.expenseCap;
    const capCeil = cap && (structure === "nnn" || structure === "nn")
      ? capCeilingsAnnual(ctx, lease, Math.ceil(horizon / 12)) : null;
    if (cap && capCeil && pshares && ctx.pools!.hasControllable) {
      ctx.warnings.add("pool_cap_not_applied", `Lease ${lease.leaseId}: expenseCap measures only the recoverable controllable expenses with no recovery pool; controllable items in a pool are recovered uncapped.`, "poolcap:" + lease.leaseId);
    }
    if (cap && capCeil) {
      ctx.warnings.add("expense_cap_applied", `Lease ${lease.leaseId}: ${cap.capPercent}% ${cap.basis ?? "cumulative_compounded"} cap applied to recoverable controllable expenses (taxes/insurance/utilities uncapped).`, "cap:" + lease.leaseId);
    }

    let creditedFree = 0;
    for (let m = c0; m < Math.min(expiry, horizon); m++) {
      const rate = contractRate(lease, m, ctx);
      const ab = abatement(lease, m, ctx);
      creditedFree += rate * (ab.rentFactor - ab.creditedFactor);
      const recFrac0 = total.recovNNN[m]!, recDirect0 = mgRecov[m]!;
      total.pot[m]! += rate;
      total.occSF[m]! += lsf;
      total.sched[m]! += rate * ab.rentFactor;
      total.free[m]! += rate * (1 - ab.rentFactor);
      const reimbursing = !(ab.abatesReimb && ab.creditedFactor < 1);
      if ((structure === "nnn" || structure === "nn") && reimbursing) {
        // Base recovery: an exclusion list forces the direct-dollar path (the
        // aggregate SF-fraction path can't carry it); otherwise stay aggregate so
        // the recoverable-management-fee gross-up still reaches this lease.
        if (lease.reimbursement.excludedExpenses?.length) {
          mgRecov[m]! += billedBase(m);
        } else {
          total.recovNNN[m]! += lsf * (share / (lsf / ctx.buildingSF)); // normalized SF honoring stated share
          if (pshares) for (const [id, s] of pshares) poolFrac.get(id)![m]! += s;
        }
        // Admin/management-fee markup on recoverable expenses — additional income
        // the landlord adds on top, taken as direct dollars over the base.
        if (adminMarkup !== 1) mgRecov[m]! += billedBase(m) * (adminMarkup - 1);
        // Controllable-expense cap: subtract the capped-out controllable excess
        // (kept on the aggregate path above so the lease still recovers its mgmt fee).
        if (capCeil) {
          const ceilingMonthly = capCeil[Math.min(Math.floor(m / 12), capCeil.length - 1)]! / 12;
          const controllableMonthly = expensesAt(ctx, m, lease.reimbursement.excludedExpenses, cap!.excludedExpenseIds).recoverableControllable;
          const excess = Math.max(0, controllableMonthly - ceilingMonthly);
          if (excess > 0) mgRecov[m]! -= share * excess * adminMarkup;
        }
        const guPct = lease.reimbursement.grossUpOccupancyPercent ?? buildingGU;
        if (guPct > 0) grossUps.push({ m, pshares, leaseId: lease.leaseId, share, adminMarkup, gu: guPct / 100, excl: lease.reimbursement.excludedExpenses, capped: !!capCeil });
      }
      if (structure === "mg" && mgBaseMonthly != null && reimbursing) {
        if (hyIds) {
          // net items recovered in full; the named items only above their base
          const sp = hybridSplit(ctx, m, hyIds, lease.reimbursement.excludedExpenses);
          mgRecov[m]! += (share * sp.net + Math.max(0, share * (sp.base - mgBaseMonthly * growthFactor(0, m)))) * adminMarkup;
        } else if (mgTenantBase != null) {
          mgRecov[m]! += Math.max(0, billedBase(m) - mgTenantBase) * adminMarkup;
        } else {
          const recovNow = leaseRecovBase(ctx, m, lease);
          mgRecov[m]! += Math.max(0, share * (recovNow - mgBaseMonthly * growthFactor(0, m))) * adminMarkup;
        }
        // A recoverable percent fee is not part of the base-year or stop amount (those state fixed
        // expenses), so the lease reimburses its share of the fee on top, as an NNN lease does.
        if (!excludesPercentItem) hybFeeShare[m]! += share;
      }
      // Gross: tenant pays gross rent, landlord absorbs operating expenses — no
      // reimbursement (an intentional $0 recovery, not a missing case).
      if (profile) contractVsMarket[m]! += rate - marketRate(profile, lsf, m, ctx);
      if (lease.excludeFromGeneralVacancy) {
        gvExPot[m]! += rate;
        gvExFree[m]! += rate * (1 - ab.rentFactor);
        gvExRecFrac[m]! += (total.recovNNN[m]! - recFrac0) / ctx.buildingSF;
        gvExRecDirect[m]! += mgRecov[m]! - recDirect0;
      }
    }

    // unfunded in-place TI/LC obligations
    const tiAmt = lease.tenantImprovements
      ? (lease.tenantImprovements.totalAmount ?? (lease.tenantImprovements.amountPerSF ?? 0) * lsf) : 0;
    if (creditedFree > 0) closingCredits.push({ leaseId: lease.leaseId, kind: "freeRent", amount: creditedFree });
    if (tiAmt > 0) {
      const fm = lease.tenantImprovements!.fundingDate ? Math.max(0, monthIndex(lease.tenantImprovements!.fundingDate, ctx.start)) : Math.max(1, c0);
      if (fm < horizon) {
        // credited at closing: the buyer is made whole by the seller, so the outflow leaves the hold cash flow
        if (lease.tenantImprovements!.creditedAtClosing) closingCredits.push({ leaseId: lease.leaseId, kind: "tenantImprovements", amount: tiAmt });
        else total.ti[fm]! += tiAmt;
      }
    }
    const lcObj = lease.leasingCommissions;
    if (lcObj) {
      let lcAmt = lcObj.totalAmount ?? (lcObj.amountPerSF != null ? lcObj.amountPerSF * lsf : 0);
      if (lcObj.percentOfTotalRent != null) {
        let totRent = 0;
        for (let m = c0; m < expiry; m++) totRent += contractRate(lease, m, ctx);
        lcAmt = (lcObj.percentOfTotalRent / 100) * totRent;
      }
      const fm = lcObj.fundingDate ? Math.max(0, monthIndex(lcObj.fundingDate, ctx.start)) : Math.max(1, c0);
      if (lcAmt > 0 && fm < horizon) {
        if (lcObj.creditedAtClosing) closingCredits.push({ leaseId: lease.leaseId, kind: "leasingCommissions", amount: lcAmt });
        else total.lc[fm]! += lcAmt;
      }
    }

    // rollover after expiry — honor a stated-rent renewal option at this lease's expiry
    if (!feeSimple && expiry < horizon) {
      if (profile) {
        const first = firstEventOf(lease);
        // vacate: true suppresses the renewal branch entirely, option included
        const ov = lease.rollover?.vacate === true ? null : resolveRenewalOption(lease, profile, expiry, ctx);
        if (ov && lease.rollover?.renewalRentPercentOfMarket != null) {
          ctx.warnings.add("rollover_renewal_rent_option_governs", `Lease ${lease.leaseId}: rollover.renewalRentPercentOfMarket is not used because the lease's renewal option states a rent; the option's rent governs the renewal branch.`, "rro-opt:" + lease.leaseId);
        }
        const streams = ov
          ? rolloverWithRenewalOption(expiry, lsf, profile, ctx, memo, ov, first)
          : rolloverStreams(expiry, lsf, profile, ctx, memo, first);
        addInto(total, streams, 1, horizon);
        if (ctx.pools) addPoolFrac(ctx, poolFrac, streams.recovNNN, (p) => leaseSFInPool(p, lease), lsf);
      } else warnings.add("no_market_profile", "No marketAssumptions.leasingProfiles profile: expired space produces no rent after expiry.");
    }
  }

  // --- vacant suites: new-tenant lease-up from month 0 (no renewal possibility at the first event)
  for (const suite of deal.rentRoll.vacantSuites ?? []) {
    const profile = profileFor(ctx, suite.spaceType);
    if (!profile) {
      warnings.add("vacant_no_profile", `Vacant suite ${suite.suite ?? "?"} has no leasing profile; modeled as permanently vacant.`, "vnp:" + (suite.suite ?? "?"));
      continue;
    }
    const memo: RolloverMemo = new Map();
    const bn = emptyStreams(horizon);
    const D = profile.downtimeMonths ?? 0;
    const nnn = (profile.reimbursementStructure ?? "nnn") !== "mg" && (profile.reimbursementStructure ?? "nnn") !== "gross";
    const hy = hybridIds(profile);
    for (let m = 0; m < Math.min(D, horizon); m++) bn.pot[m]! += marketRate(profile, suite.sf, m, ctx);
    const s = D;
    const rate0 = marketRate(profile, suite.sf, Math.min(s, horizon - 1), ctx);
    leaseSegment(bn, s, profile.termMonths, rate0, profile.newTenant?.freeRentMonths ?? 0, nnn, suite.sf, profile.escalation, ctx, hy);
    if (s < horizon) {
      bn.ti[s]! += (profile.newTenant?.tiPerSF ?? 0) * suite.sf;
      bn.lc[s]! += ((profile.newTenant?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, profile.termMonths, ctx);
    }
    addInto(bn, rolloverStreams(s + profile.termMonths, suite.sf, rolloverProfileOf(ctx, profile), ctx, memo), 1, horizon);
    addInto(total, bn, 1, horizon);
    if (ctx.pools) {
      addPoolFrac(ctx, poolFrac, bn.recovNNN, (p) => p.members === null || (suite.buildingId != null && p.members.has(suite.buildingId)) ? suite.sf : 0, suite.sf);
    }
  }

  for (const [id, leases] of defaultedShares) {
    const shown = leases.slice(0, 3).join(", ") + (leases.length > 3 ? ", ..." : "");
    warnings.add("pool_share_defaulted", `Recovery pool "${id}": ${leases.length} lease(s) state no reimbursement.shares entry (${shown}) and take their SF in the pool over the pool's areaSF.`, "pooldef:" + id);
  }

  // --- unit mix stream (parallel to lease streams; additive for mixed-use)
  const umDeduct = new Array<number>(horizon).fill(0);
  const umTurnCost = new Array<number>(horizon).fill(0);
  const unitMix = deal.rentRoll.unitMix ?? [];
  if (unitMix.length > 0) {
    let totalUnits = 0, umMarketRent0 = 0, umGap0 = 0;
    for (const u of unitMix) {
      totalUnits += u.unitCount;
      umMarketRent0 += u.unitCount * u.marketRentPerUnitPerMonth;
      if (!feeSimple) {
        umGap0 += u.unitCount * Math.max(0, u.marketRentPerUnitPerMonth - u.inPlaceRentPerUnitPerMonth);
      }
    }
    const uma = deal.marketAssumptions?.unitMixAssumptions;
    const burnOff = uma?.lossToLeaseBurnOffMonths ?? 12;
    const concessionsPct = (uma?.concessionsPercent ?? 0) / 100;
    const nonRevPct = (uma?.nonRevenueUnitsPercent ?? 0) / 100;
    const turnoverPct = (uma?.annualTurnoverPercent ?? 0) / 100;
    const turnCostPerUnit = uma?.turnCostPerUnit ?? 0;
    for (let m = 0; m < horizon; m++) {
      const gpr = umMarketRent0 * growthFactor(deal.marketAssumptions?.growth.marketRent, m, 12, monthlyGrowth(deal));
      const ltl = burnOff > 0 && m < burnOff ? umGap0 * (1 - m / burnOff) : 0;
      const deduct = ltl + gpr * (concessionsPct + nonRevPct);
      total.pot[m]! += gpr;
      total.sched[m]! += gpr - deduct;
      umDeduct[m] = deduct;
      umTurnCost[m] = ((totalUnits * turnoverPct) / 12) * turnCostPerUnit * growthFactor(deal.marketAssumptions?.growth.expenses, m, 12, monthlyGrowth(deal));
    }
  }

  // --- dated / one-time capital expenditures (below NOI, excluded from recoveries)
  const capex = new Array<number>(horizon).fill(0);
  for (const item of deal.expenses?.capitalItems ?? []) {
    const unit = item.amountUnit ?? "total";
    const baseTotal = capitalItemTotal(deal, item, ctx.buildingSF) ?? 0;
    if (unit === "per_unit" && deal.property.physical.unitCount == null && effectiveUnitCount(deal) == null) {
      warnings.add("capital_item_unit_count_missing", `Capital item "${item.itemId}": amountUnit is "per_unit" but property.physical.unitCount and rentRoll.unitMix are absent; $0 modeled.`, "cxu:" + item.itemId);
    }
    const span = capitalItemMonths(item, ctx.start);
    if (!span || span.last < span.first) {
      warnings.add("capital_item_unreadable_span", `Capital item "${item.itemId}" has no readable timing (a missing or malformed date, or an endMonth before its startMonth); $0 modeled.`, "cxs:" + item.itemId);
      continue;
    }
    // say so when money in the file reaches no cash flow
    if (span.first < 0) {
      warnings.add("capital_item_before_start", `Capital item "${item.itemId}" starts before the analysis start (${ctx.start}); outlays before it are not in any cash flow.`, "cxb:" + item.itemId);
    }
    if (!deal.valuation?.dcf && span.last >= 12) {
      warnings.add("capital_item_after_horizon", `Capital item "${item.itemId}" runs past month 12, the last month reported without a DCF; later outlays are not in any output.`, "cxh:" + item.itemId);
    }
    // an amortized item is an operating expense (see expensesAt), not an outlay below NOI
    if (item.amortizationYears != null && item.amortizationYears > 0) continue;
    const monthlyBase = baseTotal / (span.last - span.first + 1);
    const from = Math.max(0, span.first);
    const to = Math.min(horizon - 1, span.last);
    for (let m = from; m <= to; m++) {
      const f = item.escalate ? growthFactor(deal.marketAssumptions?.growth.expenses, m, 12, monthlyGrowth(deal)) : 1;
      capex[m]! += monthlyBase * f;
    }
  }

  // --- gross-up: variable recoverable expenses billed as if the building were at the stated occupancy.
  // Recoveries only; the landlord's actual expense is unchanged. Occupancy is the modeled occupied SF
  // (in-place, rolled-over and leased-up space) over building SF; no gross-up at or above the stated level.
  const guLeases = new Set<string>();
  for (const g of grossUps) {
    const occ = ctx.buildingSF > 0 ? total.occSF[g.m]! / ctx.buildingSF : 0;
    if (!(occ > 0) || occ >= g.gu) continue;
    const e = expensesAt(ctx, g.m, g.excl);
    let variable = g.share * e.recoverableVariable;
    for (const [id, pm] of Object.entries(e.pools)) variable += (g.pshares?.get(id) ?? 0) * pm.variable;
    const extra = g.adminMarkup * variable * (g.gu / occ - 1);
    if (extra <= 0) continue;
    mgRecov[g.m]! += extra;
    if (!guLeases.has(g.leaseId)) {
      guLeases.add(g.leaseId);
      warnings.add("gross_up_applied", `Lease ${g.leaseId}: variable recoverable expenses grossed up to ${round2(g.gu * 100)}% occupancy in recoveries (the landlord's actual expense is unchanged). Space leased after expiry recovers actual expenses, not grossed up.${g.capped ? " The lease's expense cap is tested on actual expenses; the gross-up amount is added outside it." : ""}`, "gu:" + g.leaseId);
    }
  }
  if (grossUps.length > 0 && !(deal.expenses?.items ?? []).some((i) => i.variable === true && i.recoverable)) {
    warnings.add("gross_up_no_variable_items", "A gross-up occupancy is stated but no recoverable expense item is flagged variable: nothing is grossed up.");
  }

  // --- monthly economics
  const gvPct = (deal.marketAssumptions?.generalVacancyPercent ?? 0) / 100;
  const clPct = (deal.marketAssumptions?.creditLossPercent ?? 0) / 100;

  const model: MonthlyModel = {
    sched: total.sched, free: total.free, pot: total.pot, occSF: total.occSF,
    umDeduct,
    recoveries: new Array(horizon).fill(0), otherIncome: new Array(horizon).fill(0), generalVacancyLoss: new Array(horizon).fill(0),
    creditLoss: new Array(horizon).fill(0), egr: new Array(horizon).fill(0),
    opexFixed: new Array(horizon).fill(0), mgmtFee: new Array(horizon).fill(0),
    noi: new Array(horizon).fill(0), belowLine: new Array(horizon).fill(0),
    capitalItems: capex,
    ti: total.ti, lc: total.lc, cashFlow: new Array(horizon).fill(0),
    contractVsMarket, closingCredits,
  };

  for (let m = 0; m < horizon; m++) {
    const e = expensesAt(ctx, m);
    const recovFrac = Math.min(1, total.recovNNN[m]! / ctx.buildingSF);
    // share of the building that reimburses a recoverable percent fee: NNN/NN leases on the aggregate
    // path, plus MG leases (in place; market hybrids via feeSF), whose fixed recoveries are direct dollars
    const feeFrac = Math.min(1, total.recovNNN[m]! / ctx.buildingSF + total.feeSF[m]! / ctx.buildingSF + hybFeeShare[m]!);
    // Percent fees are charged on a stated base, and a recoverable fee is itself recovered
    // from tenants, so recoveries (Rc) and the fee depend on each other. Closed form:
    //   R = scheduled rent, G = R + Rc (gross revenue before allowances),
    //   g, c = general-vacancy and credit-loss rates, ev = explicit vacancy (downtime + abated rent),
    //   gvLoss = g*(POT + Rc) - ev  (active branch; else 0),   cl = c*(G - gvLoss)
    //   N (EGR after both allowances) = (1-c)*(G - gvLoss) = a + b*Rc, with
    //     active branch: K = g*POT - ev, a = (1-c)*(R - K), b = (1-c)*(1-g)
    //     gvLoss = 0:    a = (1-c)*R,                       b = (1-c)
    //   Fee = pE*N + pR*R + pT*(R + Rc)        (pE: egr, pR: scheduled_rent, pT: scheduled_total)
    //   Recovered fee uses the recoverable subsets (pEr, pRr, pTr), scaled by the fee-recovery
    //   fraction rf, on top of fixed recoveries Rfix:
    //     Rc = Rfix + rf*(pEr*(a + b*Rc) + pRr*R + pTr*(R + Rc))
    //     Rc * (1 - rf*(pEr*b + pTr)) = Rfix + rf*(pEr*a + (pRr + pTr)*R)
    //   The branch is taken when its own solution has gvLoss >= 0 (the max() is continuous).
    // A fee is never negative: the egr part is charged on max(0, N), since N can go below zero
    // when the general-vacancy allowance exceeds a month's revenue (e.g. unit-mix deductions that take almost all of the rent).
    // The recovered fee then carries pEr*max(0, N), so Rc is the fixed point of max(f1, f2),
    // f1 with pEr and f2 without; both are increasing with slope < 1, so that fixed point is
    // the larger of their two fixed points.
    const rentCollected = total.sched[m]!;
    let fixedRecov = recovFrac * e.recoverableUnpooled + mgRecov[m]! + total.recovMG[m]!;
    for (const [id, pm] of Object.entries(e.pools)) fixedRecov += Math.min(1, poolFrac.get(id)![m]!) * pm.recoverable;
    // Explicit vacancy is downtime plus abated (free) rent: both are potential rent already not
    // collected. A lease excluded from general vacancy keeps its abated rent out, as its rent is.
    const explicitVacancy = total.pot[m]! - total.sched[m]! - umDeduct[m]! - gvExFree[m]!;
    const solveRc = (K: number, w: number, pEr: number): number => {
      const a = (1 - clPct) * (rentCollected - K);
      const b = (1 - clPct) * w;
      const den = 1 - feeFrac * (pEr * b + e.pctRec.total);
      const num = fixedRecov + feeFrac * (pEr * a + (e.pctRec.rent + e.pctRec.total) * rentCollected);
      return num / (den <= 0 ? 1 : den);
    };
    // Base the general-vacancy allowance is charged on, before the recoverable-fee recoveries:
    // potential rent less the excluded leases' potential rent and (fixed) recoveries.
    const gvPot = total.pot[m]! - gvExPot[m]! - (gvExRecFrac[m]! * e.recoverableFixed + gvExRecDirect[m]!);
    const solveBranches = (pEr: number): number => {
      const rc = solveRc(gvPct * gvPot - explicitVacancy, 1 - gvPct, pEr);
      return gvPct * (gvPot + rc) - explicitVacancy < 0 ? solveRc(0, 1, pEr) : rc;
    };
    const recoveries = Math.max(solveBranches(e.pctRec.egr), solveBranches(0));
    // Other income (S subject to general vacancy, X exempt) sits outside the recovery solve above:
    // tenants do not reimburse a fee on it, so the recoverable fee is solved on lease revenue alone.
    // The fee itself is charged on the full revenue: pE on max(0, N), pT on R + Rc + S + X.
    const oi = otherIncomeAt(deal, start, m);
    const egr = rentCollected + recoveries + oi.subject + oi.exempt;
    // general vacancy de-duplicated: allowance = max(0, gv% * (gvPot + recoveries + S) − explicit vacancy already modeled)
    const gvLoss = Math.max(0, gvPct * (gvPot + recoveries + oi.subject) - explicitVacancy);
    const clLoss = clPct * Math.max(0, egr - gvLoss);
    const egrNet = egr - gvLoss - clLoss;
    const mgmt = e.pct.egr * Math.max(0, egrNet) + e.pct.rent * rentCollected + e.pct.total * egr;
    const noi = egrNet - e.aboveFixed - mgmt;
    const below = e.belowLine + umTurnCost[m]!;

    model.recoveries[m] = recoveries;
    model.otherIncome[m] = oi.subject + oi.exempt;
    model.generalVacancyLoss[m] = gvLoss;
    model.creditLoss[m] = clLoss;
    model.egr[m] = egrNet;
    model.opexFixed[m] = e.aboveFixed;
    model.mgmtFee[m] = mgmt;
    model.noi[m] = noi;
    model.belowLine[m] = below;
    model.cashFlow[m] = noi - below - capex[m]! - total.ti[m]! - total.lc[m]!;
  }
  return model;
}

// -------------------------------------------------------------- valuation

function stabilizedAnnualNOI(deal: OreFile, atMonth: number, warnings: Warnings): number | null {
  const unitMix = deal.rentRoll.unitMix ?? [];
  const hasUnitMix = unitMix.length > 0;
  const profiles = deal.marketAssumptions?.leasingProfiles ?? {};
  const key = Object.keys(profiles)[0];
  if (!key && !hasUnitMix) return null;
  const reassess = resolveTaxReassessment(deal);
  const ctx: EngineCtx = {
    deal, start: deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate,
    buildingSF: areaBasisSF(deal.property.physical), horizon: atMonth + 1, warnings,
    cpiAnnualPercent: null,
    taxOverride: reassess?.reassessAcq ? { expenseId: reassess.expenseId, baseAnnual: reassess.baseAnnual } : undefined,
  };
  // rentM: market rent of everything let; leaseRentM: the lease-space part of it (the only part
  // tenants reimburse against); gvExtra: unit-mix concessions and non-revenue units, which are not
  // rent but stay inside the base the general-vacancy allowance is charged on (as in the monthly model).
  let rentM: number;
  let leaseRentM: number;
  let gvExtra = 0;
  let unitRecovFrac = 0;
  if (!hasUnitMix) {
    const profile = profiles[key!]!;
    rentM = blendedMarketMonthlyRent(ctx, atMonth) ?? marketRate(profile, ctx.buildingSF, atMonth, ctx);
    leaseRentM = rentM;
  } else {
    // Unit-mix (or mixed-use) stabilized NOI at market: zero loss to lease, market rent grown to
    // atMonth, concessions and non-revenue units applied to the unit mix, lease spaces priced at
    // their own leasing profiles.
    let umMarketRent0 = 0;
    for (const u of unitMix) umMarketRent0 += u.unitCount * u.marketRentPerUnitPerMonth;
    const umGPR = umMarketRent0 * growthFactor(deal.marketAssumptions?.growth.marketRent, atMonth, 12, monthlyGrowth(deal));
    const uma = deal.marketAssumptions?.unitMixAssumptions;
    const concessionsPct = (uma?.concessionsPercent ?? 0) / 100;
    const nonRevPct = (uma?.nonRevenueUnitsPercent ?? 0) / 100;
    const umNetRent = umGPR * (1 - concessionsPct - nonRevPct);
    gvExtra = umGPR - umNetRent;
    let leaseMarketRent = 0;
    let leaseRecovSF = 0;
    if (key) {
      for (const s of marketSpaces(deal)) {
        const p = profileFor(ctx, s.spaceType);
        if (!p) continue;
        leaseMarketRent += marketRate(p, s.sf, atMonth, ctx);
        const st = p.reimbursementStructure ?? "nnn";
        if (st === "nnn" || st === "nn") leaseRecovSF += s.sf;
      }
    }
    leaseRentM = leaseMarketRent;
    rentM = leaseMarketRent + umNetRent;
    unitRecovFrac = Math.min(1, leaseRecovSF / ctx.buildingSF);
  }
  const e = expensesAt(ctx, atMonth);
  let recovFrac: number;
  let recovFixed: number;
  if (!hasUnitMix) {
    const profile = profiles[key!]!;
    const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";
    // A market MG profile that names base-year items recovers the net items (its base year is the stabilized
    // year itself, so the named items add nothing) and the recoverable percent fee.
    const hy = hybridIds(profile);
    recovFrac = nnn || hy ? 1 : 0;
    recovFixed = hy ? hybridSplit(ctx, atMonth, hy).net : nnn ? e.recoverableFixed : 0;
  } else {
    recovFrac = unitRecovFrac;
    recovFixed = recovFrac * e.recoverableFixed;
  }
  // Same fee bases as the monthly model. G = rent + recoveries before allowances; the allowance
  // here is the monthly model's: credit loss is taken on revenue after general vacancy, so
  // N = G*(1-g)*(1-c). There is no explicit vacancy to de-duplicate (the stabilized suite is fully
  // let at market, so potential = scheduled), hence the general-vacancy allowance is exactly g*G
  // (g*(G + gvExtra) with a unit mix, whose concessions are not rent).
  // Fee = pE*N + pR*rent + pT*G, and the recoverable subset is recovered (when NNN):
  // G = rent + fixed + F_rec, with, writing k = (1-g)*(1-c),
  //   F_rec = (pEr*k + pTr)*G + pRr*rent
  //   G*(1 - (pEr*k + pTr)) = rent*(1 + pRr) + fixed
  // (with gvExtra, N carries a further -g*gvExtra*(1-c), which moves to the right-hand side).
  // Other income is added after the recovery solve (tenants do not reimburse a fee on it): with
  // S subject to general vacancy and X exempt, N = (Gl + S)*(1-g)*(1-c) + X*(1-c) and the
  // total-base fee is charged on G = Gl + S + X, where Gl is the lease-only gross solved below.
  const gvPct = (deal.marketAssumptions?.generalVacancyPercent ?? 0) / 100;
  const clPct = (deal.marketAssumptions?.creditLossPercent ?? 0) / 100;
  const gv = 1 - (1 - gvPct) * (1 - clPct);
  const den = 1 - recovFrac * (e.pctRec.egr * (1 - gv) + e.pctRec.total);
  const egrLease = (rentM * (1 + recovFrac * e.pctRec.rent) - (rentM - leaseRentM) * recovFrac * e.pctRec.rent
    + recovFixed - recovFrac * e.pctRec.egr * gvPct * gvExtra * (1 - clPct)) / (den <= 0 ? 1 : den);
  const oi = otherIncomeAt(deal, ctx.start, atMonth);
  const egr = egrLease + oi.subject + oi.exempt;
  const netRev = (egrLease + oi.subject) * (1 - gv) - gvPct * gvExtra * (1 - clPct) + oi.exempt * (1 - clPct);
  const fee = e.pct.egr * netRev + e.pct.rent * rentM + e.pct.total * egr;
  return (netRev - e.aboveFixed - fee) * 12;
}

function pvOf(cf: number[], from: number, to: number, annualRatePct: number, timing: "monthly" | "annual", convention: "end" | "mid"): number {
  const r = annualRatePct / 100;
  if (timing === "annual") {
    let pv = 0;
    for (let y = 0; y * 12 < to - from; y++) {
      const cfy = sum(cf, from + y * 12, Math.min(to, from + (y + 1) * 12));
      const t = convention === "mid" ? y + 0.5 : y + 1;
      pv += cfy / Math.pow(1 + r, t);
    }
    return pv;
  }
  let pv = 0;
  for (let m = from; m < to; m++) {
    const t = convention === "mid" ? (m - from + 0.5) / 12 : (m - from + 1) / 12;
    pv += cf[m]! / Math.pow(1 + r, t);
  }
  return pv;
}

export interface DirectCapResult {
  basis: string; basisNOI: number; capRatePercent: number; grossValue: number;
  adjustmentsApplied: { name: string; amount: number }[];
  indicatedValue: number; perSF: number;
}

export function computeDirectCap(deal: OreFile, model: MonthlyModel, warnings: Warnings): DirectCapResult | null {
  const dc: DirectCap | undefined = deal.valuation?.directCap;
  if (!dc) return null;
  const sf = areaBasisSF(deal.property.physical);
  let basisNOI: number | null = null;

  if (dc.excludeExpenseIds?.length) {
    // rebuild a small context to price the excluded items in year 1
    const rx = resolveTaxReassessment(deal);
    const ctx: EngineCtx = { deal, start: deal.valuation!.analysisStartDate, buildingSF: sf, horizon: 12, warnings, cpiAnnualPercent: null, taxOverride: rx?.reassessAcq ? { expenseId: rx.expenseId, baseAnnual: rx.baseAnnual } : undefined };
    let excluded = 0;
    for (let m = 0; m < 12; m++) {
      excluded += expensesAt(ctx, m).aboveFixed - expensesAt(ctx, m, dc.excludeExpenseIds).aboveFixed;
    }
    warnings.add("exclusions_added_back", `directCap.excludeExpenseIds: ${dc.excludeExpenseIds.join(", ")} added back to basis NOI (recovery interaction not re-solved).`);
    basisNOI = (dc.noiBasis === "year1" ? sum(model.noi, 0, 12) : null as never) ?? null;
    if (basisNOI != null) basisNOI += excluded;
  }

  if (basisNOI == null) {
    if (dc.noiBasis === "year1") basisNOI = sum(model.noi, 0, 12);
    else if (dc.noiBasis === "in_place") basisNOI = model.noi[0]! * 12;
    else if (dc.noiBasis === "stabilized_at_market") basisNOI = stabilizedAnnualNOI(deal, 0, warnings);
    else if (dc.noiBasis === "custom" || dc.noiBasis === "trailing12") basisNOI = dc.customNOI ?? null;
  }
  if (basisNOI == null) {
    warnings.add("direct_cap_incomputable", `Direct cap NOI basis "${dc.noiBasis}" could not be computed from this file.`);
    return null;
  }
  if (dc.applyGeneralVacancy === false && dc.noiBasis !== "custom" && dc.noiBasis !== "trailing12") {
    basisNOI += sum(model.generalVacancyLoss, 0, 12) + sum(model.creditLoss, 0, 12);
  }
  if (dc.deductBelowTheLineItems) basisNOI -= sum(model.belowLine, 0, 12);

  let value = basisNOI / (dc.capRatePercent / 100);
  const grossValue = value;
  const applied: { name: string; amount: number }[] = [];

  if (dc.markToMarket) {
    const r = dc.markToMarket.discountRatePercent / 100;
    let mtm = 0;
    for (let m = 0; m < model.contractVsMarket.length; m++) {
      mtm += model.contractVsMarket[m]! / Math.pow(1 + r, (m + 1) / 12);
    }
    value += mtm;
    applied.push({ name: "Mark-to-market (PV of contract vs market)", amount: round0(mtm) });
  }
  if (dc.nearTermAdjustments) {
    const n = dc.nearTermAdjustments;
    const P = Math.min(n.periodMonths, model.sched.length);
    const r = n.discountRatePercent;
    const df = (m: number) => (r == null ? 1 : 1 / Math.pow(1 + r / 100, (m + 1) / 12));
    let lost = 0, freeR = 0, ti = 0, lc = 0;
    for (let m = 0; m < P; m++) {
      lost += (model.pot[m]! - model.sched[m]! - model.free[m]!) * df(m);
      freeR += model.free[m]! * df(m);
      ti += model.ti[m]! * df(m);
      lc += model.lc[m]! * df(m);
    }
    const parts: [string, boolean, number][] = [
      ["downtime lost rent", n.includeDowntimeLostRent !== false, lost],
      ["free rent", n.includeFreeRent !== false, freeR],
      ["TI", n.includeTI !== false, ti],
      ["LC", n.includeLC !== false, lc],
    ];
    for (const [name, on, amt] of parts) {
      if (!on || amt === 0) continue;
      value -= amt;
      applied.push({ name: `Near-term ${name} (${n.periodMonths} mo${r != null ? ", PV" : ""})`, amount: -round0(amt) });
    }
  }
  for (const adj of deal.valuation?.directCap?.adjustments ?? []) {
    const signed = adj.type === "deduction" ? -adj.amount : adj.amount;
    value += signed;
    applied.push({ name: adj.name, amount: round0(signed) });
  }
  return {
    basis: dc.noiBasis, basisNOI: round0(basisNOI), capRatePercent: dc.capRatePercent,
    grossValue: round0(grossValue), adjustmentsApplied: applied,
    indicatedValue: round0(value), perSF: round2(value / sf),
  };
}

export interface DcfResult {
  holdMonths: number; discountRatePercent: number; reversionDiscountRatePercent: number;
  pvOperating: number; terminalGross: number; terminalNet: number; pvTerminal: number;
  indicatedValue: number; perSF: number;
  unfundedObligationsDeducted: number | null;
}

export function computeDCF(deal: OreFile, model: MonthlyModel, warnings: Warnings): DcfResult | null {
  const dcf: Dcf | undefined = deal.valuation?.dcf;
  if (!dcf) return null;
  const H = dcf.holdPeriodMonths ?? dcf.holdPeriodYears! * 12;
  const sf = areaBasisSF(deal.property.physical);
  const timing = dcf.discountTiming ?? "monthly";
  const convention = dcf.periodConvention ?? "end";
  const tv = dcf.terminalValue;

  let terminalGross: number | null = null;
  if (tv.method === "direct_cap") {
    let tNOI: number | null = null;
    const basis = tv.noiBasis ?? "forward_year";
    if (basis === "forward_year") tNOI = sum(model.noi, H, H + 12);
    else if (basis === "trailing_year") tNOI = sum(model.noi, H - 12, H);
    else tNOI = stabilizedAnnualNOI(deal, H, warnings);
    if (tNOI == null) { warnings.add("terminal_incomputable", "Terminal NOI basis could not be computed; DCF skipped."); return null; }
    if (tv.deductBelowTheLineItems) tNOI -= sum(model.belowLine, H, H + 12);
    const rx = resolveTaxReassessment(deal);
    if (rx?.reassessRev) {
      // Load the exit cap by the tax rate so the buyer's taxes reset to the sale
      // price: V = (terminal NOI + seller's terminal property tax) / (cap + rate).
      const from = basis === "trailing_year" ? H - 12 : H;
      const effBase = rx.reassessAcq ? rx.baseAnnual : rx.currentAnnual;
      const curve = itemGrowthCurve(deal, rx.expenseId);
      const taxItem = (deal.expenses?.items ?? []).find((i) => i.expenseId === rx.expenseId);
      const first = itemStepOffset(deal, taxItem, deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate);
      let sellerTax = 0;
      for (let m = from; m < from + 12; m++) sellerTax += (effBase / 12) * growthFactor(curve, m, first, monthlyGrowth(deal));
      terminalGross = (tNOI + sellerTax) / (tv.capRatePercent! / 100 + rx.ratePct / 100);
      warnings.add("tax_reassessment_reversion", `Terminal cap loaded by the ${round2(rx.ratePct)}% effective tax rate so the exit value reflects reassessment to the sale price (Prop 13-style).`);
    } else {
      terminalGross = tNOI / (tv.capRatePercent! / 100);
    }
  } else if (tv.method === "exit_price_psf") terminalGross = tv.exitPricePerSF! * sf;
  else if (tv.method === "fixed_value") terminalGross = tv.fixedValue!;
  else {
    if (deal.valuation?.purchasePrice == null) { warnings.add("terminal_incomputable", "grown_purchase_price terminal requires purchasePrice."); return null; }
    terminalGross = deal.valuation.purchasePrice * Math.pow(1 + tv.annualAppreciationPercent! / 100, H / 12);
  }

  let unfunded: number | null = null;
  if (tv.deductUnfundedObligations) {
    unfunded = sum(model.free, H, model.free.length); // remaining free rent on leases extending past sale, face value
    terminalGross -= unfunded;
  }
  const terminalNet = terminalGross * (1 - (tv.sellingCostsPercent ?? 0) / 100);
  const pvOperating = pvOf(model.cashFlow, 0, H, dcf.discountRatePercent, timing, convention);
  const rRev = dcf.reversionDiscountRatePercent ?? dcf.discountRatePercent;
  const pvTerminal = terminalNet / Math.pow(1 + rRev / 100, H / 12);
  const value = pvOperating + pvTerminal;
  return {
    holdMonths: H, discountRatePercent: dcf.discountRatePercent, reversionDiscountRatePercent: rRev,
    pvOperating: round0(pvOperating), terminalGross: round0(terminalGross), terminalNet: round0(terminalNet),
    pvTerminal: round0(pvTerminal), indicatedValue: round0(value), perSF: round2(value / sf),
    unfundedObligationsDeducted: unfunded != null ? round0(unfunded) : null,
  };
}

// ------------------------------------------------------------------ debt

export interface SizingConstraint {
  maxLoan: number;
  /** Stated loan within this limit; null when the loan is sized (nothing to test). */
  passes: boolean | null;
  /** maxLoan minus the stated loan; negative = the stated loan is over the limit. Null when sized. */
  headroom: number | null;
}

export interface SizingResult {
  loanSource: "sized" | "stated";
  noiBasis: string;
  noi: number | null;
  valueBasis: string | null;
  value: number | null;
  constraints: { ltv: SizingConstraint | null; dscr: SizingConstraint | null; debtYield: SizingConstraint | null };
  maxLoan: number | null;
  bindingConstraint: "ltv" | "dscr" | "debtYield" | null;
  actual: { ltvPercent: number | null; dscr: number | null; debtYieldPercent: number | null };
}

export interface DebtSchedule {
  loanAmount: number; netProceeds: number; fundingMonth: number;
  service: number[]; balance: number[]; // by month index
  year1DebtService: number | null; dscrYear1: number | null;
  sizing: SizingResult | null;
}

// Annual debt constant (annual debt service per $1 of loan) for the DSCR test.
function dscrConstant(rateAnnualPercent: number, amortMonths: number | null): number | null {
  const i = rateAnnualPercent / 100 / 12;
  if (amortMonths == null) return i > 0 ? i * 12 : null; // interest-only
  if (i === 0) return 12 / amortMonths;
  return (12 * i) / (1 - Math.pow(1 + i, -amortMonths));
}

// Maximum loan under each stated constraint, on the stated NOI and value bases.
// `statedLoan` null = the loan is sized to the smallest result; otherwise each
// constraint is reported as a test of the stated loan. Returns null when the
// loan is sized and a stated constraint cannot be computed.
function sizeLoan(deal: OreFile, model: MonthlyModel, statedLoan: number | null,
  concludedValue: (() => number | null) | undefined, warnings: Warnings): { sizing: SizingResult; loan: number | null } | null {
  const z = deal.debt!.sizing!;
  const d = deal.debt!;
  const noi = z.noiBasis === "stabilized_at_market" ? stabilizedAnnualNOI(deal, 0, warnings) : sum(model.noi, 0, 12);
  let value: number | null = null;
  if (z.maxLTVPercent != null) {
    value = z.valueBasis === "concluded_value" ? (concludedValue?.() ?? null) : (deal.valuation?.purchasePrice ?? null);
  }
  const maxs: { ltv: number | null; dscr: number | null; debtYield: number | null } = { ltv: null, dscr: null, debtYield: null };
  const missing: string[] = [];
  if (z.maxLTVPercent != null) {
    if (value != null) maxs.ltv = (z.maxLTVPercent / 100) * value;
    else missing.push("maxLTVPercent (no value on the stated basis)");
  }
  let k: number | null = null;
  if (z.minDSCR != null) {
    const amort = z.dscrDebtService === "amortizing" ? (z.dscrAmortizationMonths ?? d.amortizationMonths ?? null) : null;
    k = z.dscrDebtService === "amortizing" && amort == null ? null : dscrConstant(z.dscrRatePercent ?? d.interestRatePercent, amort);
    if (noi != null && k != null) maxs.dscr = Math.max(0, noi) / (z.minDSCR * k);
    else missing.push("minDSCR");
  }
  if (z.minDebtYieldPercent != null) {
    if (noi != null) maxs.debtYield = Math.max(0, noi) / (z.minDebtYieldPercent / 100);
    else missing.push("minDebtYieldPercent (no NOI on the stated basis)");
  }
  if (missing.length) {
    warnings.add("sizing_incomputable", `debt.sizing could not compute: ${missing.join("; ")}.`);
    if (statedLoan == null) return null;
  }
  let maxLoan: number | null = null;
  let binding: SizingResult["bindingConstraint"] = null;
  for (const key of ["ltv", "dscr", "debtYield"] as const) {
    const v = maxs[key];
    if (v != null && (maxLoan == null || v < maxLoan)) { maxLoan = v; binding = key; }
  }
  const loan = statedLoan ?? maxLoan;
  const entry = (v: number | null): SizingConstraint | null => v == null ? null : {
    maxLoan: round0(v),
    passes: statedLoan == null ? null : statedLoan <= v + 1e-6,
    headroom: statedLoan == null ? null : round0(v - statedLoan),
  };
  return {
    loan,
    sizing: {
      loanSource: statedLoan == null ? "sized" : "stated",
      noiBasis: z.noiBasis,
      noi: noi != null ? round0(noi) : null,
      valueBasis: z.maxLTVPercent != null ? (z.valueBasis ?? null) : null,
      value: value != null ? round0(value) : null,
      constraints: { ltv: entry(maxs.ltv), dscr: entry(maxs.dscr), debtYield: entry(maxs.debtYield) },
      maxLoan: maxLoan != null ? round0(maxLoan) : null,
      bindingConstraint: binding,
      actual: {
        ltvPercent: loan != null && loan > 0 && value ? round2((loan / value) * 100) : null,
        dscr: loan != null && loan > 0 && noi != null && k != null ? round2(noi / (loan * k)) : null,
        debtYieldPercent: loan != null && loan > 0 && noi != null ? round2((noi / loan) * 100) : null,
      },
    },
  };
}

export function buildDebt(deal: OreFile, model: MonthlyModel, H: number, warnings: Warnings,
  concludedValue?: () => number | null): DebtSchedule | null {
  const d: Debt | undefined = deal.debt;
  if (!d) return null;
  let amount = d.loanAmount ?? null;
  if (amount == null && d.ltvPercent != null) {
    if (deal.valuation?.purchasePrice == null) {
      warnings.add("ltv_needs_price", "debt.ltvPercent requires valuation.purchasePrice; debt skipped.");
      return null;
    }
    amount = (d.ltvPercent / 100) * deal.valuation.purchasePrice;
  }
  let sizing: SizingResult | null = null;
  if (d.sizing) {
    const sized = sizeLoan(deal, model, amount, concludedValue, warnings);
    if (sized == null) return null;
    sizing = sized.sizing;
    if (amount == null) {
      amount = sized.loan;
      if (amount == null || amount <= 0) {
        warnings.add("sizing_no_loan", "debt.sizing supports no loan (the smallest constraint is zero); debt skipped.");
        return null;
      }
      // Coverage and debt-yield limits carry no price cap, and a concluded value can exceed the price.
      const price = deal.valuation?.purchasePrice;
      if (price != null && round0(amount) > round0(price)) {
        warnings.add("sized_loan_above_price", `debt.sizing sized a loan of ${round0(amount)}, above valuation.purchasePrice ${round0(price)}: no stated limit holds it to the price. Equity may be nil or negative, so check it before relying on levered returns. maxLTVPercent with valueBasis "purchase_price" keeps the loan at or below the price.`);
      }
    }
  }
  if (amount == null) return null;
  const start = deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate;
  const f0 = d.fundingDate ? Math.max(0, monthIndex(d.fundingDate, start)) : 0;
  const i = d.interestRatePercent / 100 / 12;
  const io = d.interestOnlyMonths ?? 0;
  const horizon = model.cashFlow.length;
  const service = new Array<number>(horizon).fill(0);
  const balance = new Array<number>(horizon).fill(0);
  let bal = amount;
  let pmt: number | null = null;
  if (d.termMonths < H) {
    warnings.add("loan_term_lt_hold", `Loan term (${d.termMonths} mo) ends before the hold (${H} mo); per spec, payoff is assumed refinanced on identical terms (schedule continues).`);
  }
  for (let m = f0; m < horizon; m++) {
    const age = m - f0;
    if (age < io || d.amortizationMonths == null) {
      service[m] = bal * i;
    } else {
      if (pmt == null) pmt = i === 0 ? bal / d.amortizationMonths : (bal * i) / (1 - Math.pow(1 + i, -(d.amortizationMonths)));
      const interest = bal * i;
      const principal = Math.min(bal, pmt - interest);
      service[m] = interest + principal;
      bal -= principal;
    }
    balance[m] = bal;
  }
  const y1 = sum(service, 0, 12);
  const noiY1 = sum(model.noi, 0, 12);
  return {
    loanAmount: round0(amount),
    netProceeds: round0(amount * (1 - (d.originationFeePercent ?? 0) / 100)),
    fundingMonth: f0,
    service, balance,
    year1DebtService: round0(y1),
    dscrYear1: y1 > 0 ? round2(noiY1 / y1) : null,
    sizing,
  };
}

// --------------------------------------------------------------- returns

function irrAnnual(cashflows: number[], convention: "monthly_compounded" | "annual_cash_flows" = "monthly_compounded"): number | null {
  if (convention === "annual_cash_flows") return irrOnAnnualFlows(cashflows);
  // cashflows[t] at month t (t=0 is the initial outflow). Bisection on monthly rate.
  const npv = (rm: number) => cashflows.reduce((s, cf, t) => s + cf / Math.pow(1 + rm, t), 0);
  let lo = -0.08, hi = 0.5; // monthly: ~-63%/yr .. ~13000%/yr
  let flo = npv(lo), fhi = npv(hi);
  if (isNaN(flo) || isNaN(fhi) || flo * fhi > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  const rm = (lo + hi) / 2;
  return round2((Math.pow(1 + rm, 12) - 1) * 100);
}

/**
 * valuation.dcf.irrConvention "annual_cash_flows": month t >= 1 falls in year
 * ceil(t/12) (the same year-end grouping as discountTiming "annual"); the flows
 * of a year are summed and the IRR is solved on the annual series directly.
 */
function irrOnAnnualFlows(cashflows: number[]): number | null {
  const years = Math.ceil((cashflows.length - 1) / 12);
  const annual: number[] = new Array<number>(years + 1).fill(0);
  annual[0] = cashflows[0] ?? 0;
  for (let t = 1; t < cashflows.length; t++) annual[Math.ceil(t / 12)]! += cashflows[t]!;
  const npv = (r: number) => annual.reduce((s, cf, y) => s + cf / Math.pow(1 + r, y), 0);
  let lo = -0.63, hi = 130; // annual: same range as the monthly solve
  let flo = npv(lo), fhi = npv(hi);
  if (isNaN(flo) || isNaN(fhi) || flo * fhi > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return round2(((lo + hi) / 2) * 100);
}

export interface ReturnsResult {
  unlevered: { irrPercent: number | null; npvAtDiscountRate: number | null; equityMultiple: number | null; totalProfit: number | null } | null;
  levered: { irrPercent: number | null; equityMultiple: number | null; initialEquity: number; totalProfit: number | null } | null;
}

export function computeReturns(deal: OreFile, model: MonthlyModel, dcfRes: DcfResult | null, debt: DebtSchedule | null): ReturnsResult {
  const v = deal.valuation;
  if (!v?.purchasePrice || !dcfRes) return { unlevered: null, levered: null };
  const H = dcfRes.holdMonths;
  const totalCost = v.purchasePrice * (1 + (v.acquisitionCostsPercent ?? 0) / 100);
  const irrConv = v.dcf?.irrConvention ?? "monthly_compounded";

  const cfU: number[] = [-totalCost];
  for (let m = 0; m < H; m++) cfU.push(model.cashFlow[m]!);
  cfU[H] = cfU[H]! + dcfRes.terminalNet;
  const distributionsU = cfU.slice(1).reduce((s, x) => s + x, 0);
  const unlevered = {
    irrPercent: irrAnnual(cfU, irrConv),
    npvAtDiscountRate: round0(dcfRes.indicatedValue - totalCost),
    equityMultiple: totalCost > 0 ? round2(distributionsU / totalCost) : null,
    totalProfit: round0(cfU.reduce((s, x) => s + x, 0)),
  };

  let levered: ReturnsResult["levered"] = null;
  if (debt) {
    const equity0 = totalCost - debt.netProceeds;
    const cfL: number[] = [-equity0];
    for (let m = 0; m < H; m++) cfL.push(model.cashFlow[m]! - debt.service[m]!);
    const payoff = debt.balance[H - 1] ?? 0;
    cfL[H] = cfL[H]! + dcfRes.terminalNet - payoff;
    levered = {
      irrPercent: irrAnnual(cfL, irrConv),
      equityMultiple: equity0 > 0 ? round2(cfL.slice(1).reduce((s, x) => s + x, 0) / equity0) : null,
      initialEquity: round0(equity0),
      totalProfit: round0(cfL.reduce((s, x) => s + x, 0)),
    };
  }
  return { unlevered, levered };
}

// ------------------------------------------------------------ sensitivity

export interface SensitivityResult {
  discountRatesPercent: number[];
  exitCapRatesPercent: number[] | null;
  values: number[][]; // rows: discount rates; cols: exit caps (or single col)
}

export function computeSensitivity(deal: OreFile, model: MonthlyModel, warnings: Warnings): SensitivityResult | null {
  const dcf = deal.valuation?.dcf;
  if (!dcf) return null;
  const H = dcf.holdPeriodMonths ?? dcf.holdPeriodYears! * 12;
  const timing = dcf.discountTiming ?? "monthly";
  const convention = dcf.periodConvention ?? "end";
  const tv = dcf.terminalValue;
  const discounts = [-1, -0.5, 0, 0.5, 1].map((d) => round2(dcf.discountRatePercent + d));

  let tNOI: number | null = null;
  if (tv.method === "direct_cap") {
    const basis = tv.noiBasis ?? "forward_year";
    if (basis === "forward_year") tNOI = sum(model.noi, H, H + 12);
    else if (basis === "trailing_year") tNOI = sum(model.noi, H - 12, H);
    else tNOI = stabilizedAnnualNOI(deal, H, warnings);
    if (tNOI != null && tv.deductBelowTheLineItems) tNOI -= sum(model.belowLine, H, H + 12);
  }
  const caps = tv.method === "direct_cap" && tNOI != null
    ? [-0.5, -0.25, 0, 0.25, 0.5].map((d) => round2(tv.capRatePercent! + d))
    : null;

  const unfunded = tv.deductUnfundedObligations ? sum(model.free, H, model.free.length) : 0;
  const fixedGross = tv.method === "exit_price_psf" ? tv.exitPricePerSF! * areaBasisSF(deal.property.physical)
    : tv.method === "fixed_value" ? tv.fixedValue!
    : tv.method === "grown_purchase_price" && deal.valuation?.purchasePrice != null
      ? deal.valuation.purchasePrice * Math.pow(1 + tv.annualAppreciationPercent! / 100, H / 12)
      : null;

  const values: number[][] = [];
  for (const dr of discounts) {
    const pvOp = pvOf(model.cashFlow, 0, H, dr, timing, convention);
    const rRev = (dcf.reversionDiscountRatePercent ?? dcf.discountRatePercent) + (dr - dcf.discountRatePercent);
    const row: number[] = [];
    for (const cap of caps ?? [null]) {
      const gross = cap != null ? tNOI! / (cap / 100) : fixedGross;
      if (gross == null) return null;
      const net = (gross - unfunded) * (1 - (tv.sellingCostsPercent ?? 0) / 100);
      row.push(round0(pvOp + net / Math.pow(1 + rRev / 100, H / 12)));
    }
    values.push(row);
  }
  return { discountRatesPercent: discounts, exitCapRatesPercent: caps, values };
}

// -------------------------------------------------------- annual rollup

export interface AnnualRow {
  year: number; months: number;
  scheduledBaseRent: number; freeRent: number; absorptionVacancy: number;
  expenseRecoveries: number; otherIncome?: number; generalVacancy: number; creditLoss: number;
  effectiveGrossRevenue: number; operatingExpenses: number; managementFee: number;
  noi: number; belowTheLine: number; capitalItems?: number; tiCosts: number; lcCosts: number; cashFlow: number;
}

export function annualTable(model: MonthlyModel, H: number, includeCapitalItems = false): AnnualRow[] {
  const rows: AnnualRow[] = [];
  // The otherIncome column appears only when the file earns other income, so a file without it
  // prints the same table as before the field existed.
  const hasOtherIncome = model.otherIncome.some((v) => v !== 0);
  for (let y = 0; y * 12 < H; y++) {
    const a = y * 12, b = Math.min(H, a + 12);
    rows.push({
      year: y + 1, months: b - a,
      scheduledBaseRent: round0(sum(model.sched, a, b)),
      freeRent: round0(-sum(model.free, a, b)),
      absorptionVacancy: round0(-(sum(model.pot, a, b) - sum(model.sched, a, b) - sum(model.free, a, b) - sum(model.umDeduct, a, b))),
      expenseRecoveries: round0(sum(model.recoveries, a, b)),
      ...(hasOtherIncome ? { otherIncome: round0(sum(model.otherIncome, a, b)) } : {}),
      generalVacancy: round0(-sum(model.generalVacancyLoss, a, b)),
      creditLoss: round0(-sum(model.creditLoss, a, b)),
      effectiveGrossRevenue: round0(sum(model.egr, a, b)),
      operatingExpenses: round0(-sum(model.opexFixed, a, b)),
      managementFee: round0(-sum(model.mgmtFee, a, b)),
      noi: round0(sum(model.noi, a, b)),
      belowTheLine: round0(-sum(model.belowLine, a, b)),
      ...(includeCapitalItems ? { capitalItems: round0(-sum(model.capitalItems, a, b)) } : {}),
      tiCosts: round0(-sum(model.ti, a, b)),
      lcCosts: round0(-sum(model.lc, a, b)),
      cashFlow: round0(sum(model.cashFlow, a, b)),
    });
  }
  return rows;
}

// Yield on cost per year: that year's NOI ÷ total cost to date, where cost =
// price × (1 + acquisition costs %) + TI + LC + dated capital items through the
// end of that year. Recurring below-the-line reserves stay out. Market:
// stabilizedAnnualNOI at the year's first month (year 1 ties to direct cap's
// stabilized_at_market basis). A partial final year has no full-year actual
// NOI, so its actual yield is null.
export type AnnualRowWithYield = AnnualRow & { yieldOnCostPercent: number | null; marketYieldOnCostPercent: number | null };

export function withYieldOnCost(deal: OreFile, model: MonthlyModel, rows: AnnualRow[], warnings: Warnings): AnnualRowWithYield[] {
  const v = deal.valuation;
  return rows.map((row) => {
    if (!v?.purchasePrice) return { ...row, yieldOnCostPercent: null, marketYieldOnCostPercent: null };
    const a = (row.year - 1) * 12, b = a + row.months;
    const cost = v.purchasePrice * (1 + (v.acquisitionCostsPercent ?? 0) / 100) + sum(model.ti, 0, b) + sum(model.lc, 0, b) + sum(model.capitalItems, 0, b);
    const market = stabilizedAnnualNOI(deal, a, warnings);
    const pct = (noi: number) => (cost > 0 ? round2((noi / cost) * 100) : null);
    return {
      ...row,
      yieldOnCostPercent: row.months === 12 ? pct(sum(model.noi, a, b)) : null,
      marketYieldOnCostPercent: market != null ? pct(market) : null,
    };
  });
}

// ----------------------------------------------------- lease term metrics
//
// WALT and lease-roll, the standard occupancy-quality measures (and REDI asset
// Operations fields). Weighted by in-place contract rent (the REDI convention)
// and, separately, by SF. Remaining term runs from the analysis start to the end
// of the expiration month; vacant space is excluded.

export interface LeaseMetrics {
  waltYearsByRent: number | null;
  waltYearsBySF: number | null;
  rollNext12ByRentPercent: number;
  rollNext12BySFPercent: number;
}

function computeLeaseMetrics(deal: OreFile, start: string, ctx0: EngineCtx): LeaseMetrics {
  let remRent = 0, totRent = 0, remSF = 0, totSF = 0, rollRent = 0, rollSF = 0;
  for (const lease of deal.rentRoll.leases ?? []) {
    const remMonths = Math.max(0, monthIndex(lease.expirationDate, start) + 1);
    const remYears = remMonths / 12;
    const rentAnnual = contractRate(lease, 0, ctx0) * 12;
    const sf = leaseSF(lease);
    remRent += remYears * rentAnnual; totRent += rentAnnual;
    remSF += remYears * sf; totSF += sf;
    if (monthIndex(lease.expirationDate, start) < 12) { rollRent += rentAnnual; rollSF += sf; }
  }
  return {
    waltYearsByRent: totRent > 0 ? round2(remRent / totRent) : null,
    waltYearsBySF: totSF > 0 ? round2(remSF / totSF) : null,
    rollNext12ByRentPercent: totRent > 0 ? round2((rollRent / totRent) * 100) : 0,
    rollNext12BySFPercent: totSF > 0 ? round2((rollSF / totSF) * 100) : 0,
  };
}

// ------------------------------------------------------------ lease status
//
// Rent and area by lease status (lease.status, default "executed"). Reporting
// only: every lease is computed as written, so no rent, occupancy, recovery,
// NOI or value changes with status. The block is present only when some lease
// is not executed, so a file that never states a status is unchanged.

export const LEASE_STATUSES = ["executed", "out_for_signature", "in_negotiation", "speculative"] as const;

export interface LeaseStatusReport {
  nonExecutedLeaseCount: number;
  nonExecutedPercentOfInPlaceRent: number;
  byStatus: { status: string; leaseCount: number; leasedSF: number; annualRent: number; percentOfLeasedSF: number; percentOfInPlaceRent: number }[];
}

function computeLeaseStatus(deal: OreFile, ctx0: EngineCtx): LeaseStatusReport | undefined {
  const statusOf = (l: Lease): string => l.status ?? "executed";
  if (!(deal.rentRoll.leases ?? []).some((l) => statusOf(l) !== "executed")) return undefined;
  const acc = new Map<string, { n: number; sf: number; rent: number }>(LEASE_STATUSES.map((s) => [s, { n: 0, sf: 0, rent: 0 }]));
  let totSF = 0, totRent = 0;
  for (const l of deal.rentRoll.leases ?? []) {
    const rent = contractRate(l, 0, ctx0) * 12;
    const a = acc.get(statusOf(l)) ?? { n: 0, sf: 0, rent: 0 };
    a.n++; a.sf += leaseSF(l); a.rent += rent;
    acc.set(statusOf(l), a);
    totSF += leaseSF(l); totRent += rent;
  }
  const byStatus = [...acc.entries()].map(([status, a]) => ({
    status,
    leaseCount: a.n,
    leasedSF: round0(a.sf),
    annualRent: round0(a.rent),
    percentOfLeasedSF: totSF > 0 ? round2((a.sf / totSF) * 100) : 0,
    percentOfInPlaceRent: totRent > 0 ? round2((a.rent / totRent) * 100) : 0,
  }));
  const exec = acc.get("executed")!;
  return {
    nonExecutedLeaseCount: (deal.rentRoll.leases ?? []).length - exec.n,
    nonExecutedPercentOfInPlaceRent: totRent > 0 ? round2(((totRent - exec.rent) / totRent) * 100) : 0,
    byStatus,
  };
}

// ----------------------------------------------------- landlord rights
//
// Disclosure of landlord-held rights (lease.landlordRights[]) and a
// terminable-SF schedule. Nothing here feeds a cash flow or a value: the
// schedule says how much leased area the landlord could recover and when, it
// does not assume the right is exercised. Exercise scenarios are out of scope.
//
// A termination right (termination_redevelopment, termination_other) takes
// effect noticeDays after it is exercised. It may be exercised from
// earliestExerciseDate (from the analysis start when omitted or earlier).
// A lease's break date is the earliest effective date among its termination
// rights; a right that would take effect on or after the expiration date never
// shortens the lease and is not a break. Relocation moves the tenant and the
// lease continues, so it is counted but is not in the schedule.
// Weighted average lease to break (the REDI field) is WALT with each break
// lease's remaining term cut at its break date, measured like WALT.

export interface LandlordRightsReport {
  rightCount: number;
  leaseCount: number;
  rightsByType: { termination_redevelopment: number; termination_other: number; relocation: number };
  relocationLeaseCount: number;
  relocationSF: number;
  terminableLeaseCount: number;
  terminableSF: number;
  terminableAnnualRent: number;
  terminablePercentOfLeasedSF: number;
  terminablePercentOfInPlaceRent: number;
  weightedAverageLeaseToBreakYearsByRent: number | null;
  weightedAverageLeaseToBreakYearsBySF: number | null;
  /** Cumulative terminable area and in-place rent by the end of each analysis year, to the last break. */
  schedule: { analysisYear: number; cumulativeTerminableSF: number; cumulativeTerminableAnnualRent: number; percentOfLeasedSF: number; percentOfInPlaceRent: number }[];
  leases: { leaseId: string; tenant: string; leasedSF: number; annualRent: number; rightCount: number; earliestBreakDate: string | null }[];
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function isTerminationRight(type: string): boolean {
  return type === "termination_redevelopment" || type === "termination_other";
}

function computeLandlordRights(deal: OreFile, start: string, ctx0: EngineCtx): LandlordRightsReport | undefined {
  const withRights = (deal.rentRoll.leases ?? []).filter((l) => Array.isArray(l.landlordRights) && l.landlordRights.length > 0);
  if (withRights.length === 0) return undefined;

  const byType = { termination_redevelopment: 0, termination_other: 0, relocation: 0 };
  let rightCount = 0, relocLeases = 0, relocSF = 0;
  const rows: LandlordRightsReport["leases"] = [];
  const breaks: { month: number; sf: number; rent: number }[] = [];
  let totRent = 0, totSF = 0;
  for (const l of deal.rentRoll.leases ?? []) {
    totRent += contractRate(l, 0, ctx0) * 12;
    totSF += leaseSF(l);
  }
  for (const lease of withRights) {
    const rights = lease.landlordRights!;
    const annualRent = contractRate(lease, 0, ctx0) * 12;
    let earliest: string | null = null;
    let hasReloc = false;
    for (const r of rights) {
      rightCount++;
      if (r.type in byType) byType[r.type as keyof typeof byType]++;
      if (r.type === "relocation") hasReloc = true;
      if (!isTerminationRight(r.type)) continue;
      const from = r.earliestExerciseDate && r.earliestExerciseDate > start ? r.earliestExerciseDate : start;
      const effective = addDays(from, r.noticeDays ?? 0);
      if (effective < lease.expirationDate && (earliest === null || effective < earliest)) earliest = effective;
    }
    if (hasReloc) { relocLeases++; relocSF += leaseSF(lease); }
    if (earliest !== null) breaks.push({ month: Math.max(0, monthIndex(earliest, start)), sf: leaseSF(lease), rent: annualRent });
    rows.push({ leaseId: lease.leaseId, tenant: lease.tenant.name, leasedSF: leaseSF(lease), annualRent: round0(annualRent), rightCount: rights.length, earliestBreakDate: earliest });
  }

  // weighted average lease to break: expiry-based remaining term, cut at the break for break leases
  const breakByLease = new Map(rows.map((r) => [r.leaseId, r.earliestBreakDate]));
  let remRent = 0, remSF = 0;
  for (const lease of deal.rentRoll.leases ?? []) {
    const end = breakByLease.get(lease.leaseId) ?? lease.expirationDate;
    const years = Math.max(0, monthIndex(end, start) + 1) / 12;
    remRent += years * contractRate(lease, 0, ctx0) * 12;
    remSF += years * leaseSF(lease);
  }

  const lastYear = breaks.reduce((y, b) => Math.max(y, Math.floor(b.month / 12) + 1), 0);
  const schedule: LandlordRightsReport["schedule"] = [];
  for (let y = 1; y <= lastYear; y++) {
    let sfSum = 0, rentSum = 0;
    for (const b of breaks) if (Math.floor(b.month / 12) + 1 <= y) { sfSum += b.sf; rentSum += b.rent; }
    schedule.push({
      analysisYear: y,
      cumulativeTerminableSF: round0(sfSum),
      cumulativeTerminableAnnualRent: round0(rentSum),
      percentOfLeasedSF: totSF > 0 ? round2((sfSum / totSF) * 100) : 0,
      percentOfInPlaceRent: totRent > 0 ? round2((rentSum / totRent) * 100) : 0,
    });
  }
  const termSF = breaks.reduce((s, b) => s + b.sf, 0);
  const termRent = breaks.reduce((s, b) => s + b.rent, 0);
  return {
    rightCount,
    leaseCount: withRights.length,
    rightsByType: byType,
    relocationLeaseCount: relocLeases,
    relocationSF: round0(relocSF),
    terminableLeaseCount: breaks.length,
    terminableSF: round0(termSF),
    terminableAnnualRent: round0(termRent),
    terminablePercentOfLeasedSF: totSF > 0 ? round2((termSF / totSF) * 100) : 0,
    terminablePercentOfInPlaceRent: totRent > 0 ? round2((termRent / totRent) * 100) : 0,
    weightedAverageLeaseToBreakYearsByRent: totRent > 0 ? round2(remRent / totRent) : null,
    weightedAverageLeaseToBreakYearsBySF: totSF > 0 ? round2(remSF / totSF) : null,
    schedule,
    leases: rows,
  };
}

// ------------------------------------------------------------- computeAll

/**
 * Seller closing credits (`creditedAtClosing`): amounts moved out of the hold cash flow and paid to
 * the buyer at closing. Reported only when at least one item is flagged. Whole dollars; `total` is the
 * rounded sum of the unrounded items. The hold cash flow, returns and valuation already exclude these
 * amounts, so the credit is not applied to them a second time.
 */
function closingCreditsOutput(items: ClosingCreditItem[]) {
  const sumKind = (k: ClosingCreditItem["kind"]) => items.filter((i) => i.kind === k).reduce((t, i) => t + i.amount, 0);
  return {
    total: round0(items.reduce((t, i) => t + i.amount, 0)),
    freeRent: round0(sumKind("freeRent")),
    tenantImprovements: round0(sumKind("tenantImprovements")),
    leasingCommissions: round0(sumKind("leasingCommissions")),
    items: items.map((i) => ({ leaseId: i.leaseId, kind: i.kind, amount: round0(i.amount) })),
  };
}

// Concluded value: the producer's stated figure, else the primary method's
// indicated value (dcf when unstated and computable), else direct cap.
function concludedOf(deal: OreFile, directCap: DirectCapResult | null, dcf: DcfResult | null): { value: number | null; source: string | null } {
  const stated = deal.valuation?.reconciliation?.concludedValue ?? null;
  if (stated != null) return { value: stated, source: "reconciliation (producer-stated)" };
  const pm = deal.valuation?.reconciliation?.primaryMethod;
  const pick = pm === "direct_cap" ? directCap : pm === "dcf" ? dcf : (dcf ?? directCap);
  if (!pick) return { value: null, source: null };
  return { value: pick.indicatedValue, source: `computed (${pick === dcf ? "dcf" : "direct_cap"}, engine)` };
}

export interface UnitMetrics {
  totalUnits: number;
  occupiedUnits: number;
  occupancyByUnitsPercent: number;
  inPlaceRentPerUnit: number | null;
  marketRentPerUnit: number | null;
  lossToLeasePercent: number;
  dcfValuePerUnit: number | null;
  directCapValuePerUnit: number | null;
  expenseRatioPercent: number | null;
}

export function computeAll(deal: OreFile) {
  const warnings = new Warnings();
  const start = deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate;
  const sf = areaBasisSF(deal.property.physical);
  const dcfIn = deal.valuation?.dcf;
  const H = dcfIn ? (dcfIn.holdPeriodMonths ?? dcfIn.holdPeriodYears! * 12) : 12;
  const unitMix = deal.rentRoll.unitMix ?? [];
  const hasUnitMix = unitMix.length > 0;
  if (dcfIn?.discountTiming === "annual") {
    warnings.add("annual_timing", "discountTiming \"annual\": cash flows aggregated by year and discounted annually, per the file.");
  }
  const coverageGap = PROPERTY_TYPE_GAPS[deal.property.propertyType];
  if (coverageGap) {
    if (hasUnitMix && UNIT_BASED_TYPES.has(deal.property.propertyType)) {
      // Unit-based properties using rentRoll.unitMix[] are modeled; no gap warning.
    } else if (hasUnitMix && deal.property.propertyType === "mixed_use") {
      warnings.add("property_type_coverage", `propertyType "mixed_use": conventions specific to non-unit components (percentage rent, load factors) are not modeled yet. Every lease and unit type in the file is computed as written.`);
    } else {
      warnings.add("property_type_coverage", `propertyType "${deal.property.propertyType}": ${coverageGap} Every lease in the file is computed as written.`);
    }
  }
  const horizon = Math.max(H + 36, 48);
  const model = buildModel(deal, horizon, warnings);

  // occupancy at asOf
  let occupiedSF = 0;
  for (const l of deal.rentRoll.leases ?? []) occupiedSF += leaseSF(l);
  let vacantSF = 0;
  for (const v of deal.rentRoll.vacantSuites ?? []) vacantSF += v.sf;
  let allUnitsHaveSF = true;
  for (const u of unitMix) {
    if (u.averageUnitSF != null) {
      occupiedSF += u.occupiedUnits * u.averageUnitSF;
      vacantSF += (u.unitCount - u.occupiedUnits) * u.averageUnitSF;
    } else {
      allUnitsHaveSF = false;
    }
  }
  if ((!hasUnitMix || allUnitsHaveSF) && Math.abs(occupiedSF + vacantSF - sf) > sf * 0.005) {
    warnings.add("sf_mismatch", `Leased SF (${occupiedSF}) + vacant SF (${vacantSF}) != ${deal.property.physical.netRentableAreaSF ? "net rentable area" : "building SF"} (${sf}).`);
  }

  // in-place rent at month 0
  const ctx0: EngineCtx = { deal, start, buildingSF: sf, horizon: 1, warnings, cpiAnnualPercent: null };
  let inPlaceMonthly = 0;
  for (const lease of deal.rentRoll.leases ?? []) inPlaceMonthly += contractRate(lease, 0, ctx0);
  let umTotalUnits = 0, umOccupiedUnits = 0, umInPlaceMonthly = 0, umMarketMonthly = 0, umGap0Raw = 0;
  for (const u of unitMix) {
    umTotalUnits += u.unitCount;
    umOccupiedUnits += u.occupiedUnits;
    umInPlaceMonthly += u.occupiedUnits * u.inPlaceRentPerUnitPerMonth;
    umMarketMonthly += u.unitCount * u.marketRentPerUnitPerMonth;
    umGap0Raw += u.unitCount * Math.max(0, u.marketRentPerUnitPerMonth - u.inPlaceRentPerUnitPerMonth);
  }
  inPlaceMonthly += umInPlaceMonthly;
  const waInPlace = occupiedSF > 0 ? inPlaceMonthly / occupiedSF : null;

  let blended: number | null;
  if (!hasUnitMix) {
    blended = blendedMarketMonthlyRent({ ...ctx0, horizon: 1 }, 0);
  } else {
    let leaseMkt0 = 0;
    const profiles = deal.marketAssumptions?.leasingProfiles ?? {};
    if (Object.keys(profiles).length > 0) {
      const spaces = marketSpaces(deal);
      for (const s of spaces) {
        const p = profileFor({ ...ctx0, horizon: 1 }, s.spaceType);
        if (p) leaseMkt0 += marketRate(p, s.sf, 0, { ...ctx0, horizon: 1 });
      }
    }
    blended = leaseMkt0 + umMarketMonthly;
  }
  const waMarket = blended != null ? blended / sf : null;
  const gapPct = waInPlace != null && waMarket ? round2(((waInPlace - waMarket) / waMarket) * 100) : null;

  const e0 = expensesAt({ ...ctx0, horizon: 1 }, 0);
  const directCap = computeDirectCap(deal, model, warnings);
  const dcf = computeDCF(deal, model, warnings);
  const { value: concludedValue, source: concludedSource } = concludedOf(deal, directCap, dcf);
  const debt = buildDebt(deal, model, H, warnings, () => concludedValue);
  const returns = computeReturns(deal, model, dcf, debt);
  const sensitivity = computeSensitivity(deal, model, warnings);


  const hasCapitalItems = (deal.expenses?.capitalItems?.length ?? 0) > 0;
  const leaseStatus = computeLeaseStatus(deal, ctx0);
  const landlordRights = computeLandlordRights(deal, start, ctx0);
  const stabNOI = stabilizedAnnualNOI(deal, 0, warnings);
  const annual = withYieldOnCost(deal, model, annualTable(model, H, hasCapitalItems), warnings);

  let unitMetrics: UnitMetrics | undefined;
  if (hasUnitMix) {
    const y1Egr = sum(model.egr, 0, 12);
    const y1Opex = sum(model.opexFixed, 0, 12) + sum(model.mgmtFee, 0, 12);
    unitMetrics = {
      totalUnits: umTotalUnits,
      occupiedUnits: umOccupiedUnits,
      occupancyByUnitsPercent: umTotalUnits > 0 ? round2((umOccupiedUnits / umTotalUnits) * 100) : 0,
      inPlaceRentPerUnit: umOccupiedUnits > 0 ? round2(umInPlaceMonthly / umOccupiedUnits) : null,
      marketRentPerUnit: umTotalUnits > 0 ? round2(umMarketMonthly / umTotalUnits) : null,
      lossToLeasePercent: umMarketMonthly > 0 ? round2((umGap0Raw / umMarketMonthly) * 100) : 0,
      dcfValuePerUnit: dcf && umTotalUnits > 0 ? round0(dcf.indicatedValue / umTotalUnits) : null,
      directCapValuePerUnit: directCap && umTotalUnits > 0 ? round0(directCap.indicatedValue / umTotalUnits) : null,
      expenseRatioPercent: y1Egr > 0 ? round2((y1Opex / y1Egr) * 100) : null,
    };
  }

  return {
    engineVersion: ENGINE_VERSION,
    property: {
      name: deal.property.name,
      cityState: `${deal.property.address.city}, ${deal.property.address.state}`,
      market: deal.property.location?.market ?? null,
      submarket: deal.property.location?.submarket ?? null,
      buildingSF: sf,
      yearBuilt: deal.property.physical.yearBuilt ?? null,
      clearHeightFt: (deal.property.physical.clearHeightFt as number | undefined) ?? null,
    },
    occupancy: {
      buildingSF: sf, occupiedSF, vacantSF,
      occupancyPercent: round2((occupiedSF / sf) * 100),
    },
    leaseMetrics: computeLeaseMetrics(deal, start, ctx0),
    // present only when some lease is not executed, so other files' output is unchanged
    ...(leaseStatus ? { leaseStatus } : {}),
    // present only when a lease declares landlordRights, so other files' output is unchanged
    ...(landlordRights ? { landlordRights } : {}),
    ...(unitMetrics ? { unitMetrics } : {}),
    rent: {
      inPlaceAnnualBaseRent: round0(inPlaceMonthly * 12),
      inPlaceWARentPerSFPerMonth: waInPlace != null ? round2(waInPlace) : null,
      marketRentPerSFPerMonth: waMarket != null ? round2(waMarket) : null,
      inPlaceVsMarketPercent: gapPct,
    },
    expenses: {
      aboveLineAnnualExclMgmt: round0(e0.aboveFixed * 12),
      belowTheLineAnnual: round0(e0.belowLine * 12),
      managementFeePercentOfEGR: e0.mgmtPct > 0 ? round2(e0.mgmtPct * 100) : null,
      ...(hasCapitalItems ? { capitalItemsTotal: round0(sum(model.capitalItems, 0, H)) } : {}),
    },
    noi: {
      year1NOI: round0(sum(model.noi, 0, 12)),
      stabilizedAtMarketNOI: stabNOI != null ? round0(stabNOI) : null,
    },
    noiBridgeYear1: annualTable(model, 12, hasCapitalItems)[0]!,
    cashFlows: { annual },
    ...(model.closingCredits.length ? { closingCredits: closingCreditsOutput(model.closingCredits) } : {}),
    directCap, dcf, debt: debt ? {
      loanAmount: debt.loanAmount, netProceeds: debt.netProceeds,
      year1DebtService: debt.year1DebtService, dscrYear1: debt.dscrYear1,
      ...(debt.sizing ? { sizing: debt.sizing } : {}),
    } : null,
    returns: {
      ...returns,
      yieldOnCost: { year1Percent: annual[0]?.yieldOnCostPercent ?? null, year1MarketPercent: annual[0]?.marketYieldOnCostPercent ?? null },
    },
    sensitivity,
    concluded: { value: concludedValue != null ? round0(concludedValue) : null, source: concludedSource },
    warnings: warnings.list,
  };
}

export type EngineOutput = ReturnType<typeof computeAll>;

// --------------------------------------------------------------- portfolio
//
// Aggregates multiple deal files into one roll-up. This is the format paying
// off at the portfolio level: ten deals from ten different producers aggregate
// cleanly because they are all the same format. Combined cash flows sum each
// deal's monthly model through its own hold; portfolio returns combine the
// deals that carry a purchase price and DCF (others are listed as excluded).

export interface PortfolioEntry {
  label: string;
  deal: OreFile;
}

export function computePortfolio(entries: PortfolioEntry[]) {
  const warnings = new Warnings();
  const per = entries.map((e) => ({ label: e.label, deal: e.deal, out: computeAll(e.deal) }));
  for (const p of per) {
    for (const w of p.out.warnings) {
      warnings.add(w.code, `[${p.label}] ${w.message}`, p.label + "|" + w.code + "|" + w.message);
    }
  }

  const starts = new Set(per.map((p) => p.deal.valuation?.analysisStartDate ?? p.deal.rentRoll.asOfDate));
  if (starts.size > 1) {
    warnings.add("start_dates_differ", "Deals have different analysis start dates; combined cash flows are aligned by analysis year index, not calendar year.");
  }

  // ---- totals
  let buildingSF = 0, occupiedSF = 0, vacantSF = 0, inPlaceAnnual = 0, y1NOI = 0;
  let stabSum = 0, stabCount = 0, priceSum = 0, priceCount = 0, concludedSum = 0, concludedCount = 0;
  let mktWeighted = 0, mktSF = 0;
  let waltRentNum = 0, waltRentDen = 0, waltSFNum = 0, waltSFDen = 0, rollRentNum = 0, rollSFNum = 0;
  for (const p of per) {
    buildingSF += p.out.occupancy.buildingSF;
    occupiedSF += p.out.occupancy.occupiedSF;
    vacantSF += p.out.occupancy.vacantSF;
    inPlaceAnnual += p.out.rent.inPlaceAnnualBaseRent;
    y1NOI += p.out.noi.year1NOI;
    const lm = p.out.leaseMetrics, rentI = p.out.rent.inPlaceAnnualBaseRent, sfI = p.out.occupancy.occupiedSF;
    if (lm.waltYearsByRent != null) { waltRentNum += lm.waltYearsByRent * rentI; waltRentDen += rentI; }
    if (lm.waltYearsBySF != null) { waltSFNum += lm.waltYearsBySF * sfI; waltSFDen += sfI; }
    rollRentNum += (lm.rollNext12ByRentPercent / 100) * rentI;
    rollSFNum += (lm.rollNext12BySFPercent / 100) * sfI;
    if (p.out.noi.stabilizedAtMarketNOI != null) { stabSum += p.out.noi.stabilizedAtMarketNOI; stabCount++; }
    if (p.deal.valuation?.purchasePrice != null) { priceSum += p.deal.valuation.purchasePrice; priceCount++; }
    if (p.out.concluded.value != null) { concludedSum += p.out.concluded.value; concludedCount++; }
    if (p.out.rent.marketRentPerSFPerMonth != null) {
      mktWeighted += p.out.rent.marketRentPerSFPerMonth * p.out.occupancy.buildingSF;
      mktSF += p.out.occupancy.buildingSF;
    }
  }
  const waInPlace = occupiedSF > 0 ? inPlaceAnnual / 12 / occupiedSF : null;
  const waMarket = mktSF > 0 ? mktWeighted / mktSF : null;
  const portfolioLeaseMetrics: LeaseMetrics = {
    waltYearsByRent: waltRentDen > 0 ? round2(waltRentNum / waltRentDen) : null,
    waltYearsBySF: waltSFDen > 0 ? round2(waltSFNum / waltSFDen) : null,
    rollNext12ByRentPercent: inPlaceAnnual > 0 ? round2((rollRentNum / inPlaceAnnual) * 100) : 0,
    rollNext12BySFPercent: occupiedSF > 0 ? round2((rollSFNum / occupiedSF) * 100) : 0,
  };

  // ---- combined monthly model (each deal contributes through its own hold)
  const dealHs = per.map((p) =>
    p.deal.valuation?.dcf ? (p.deal.valuation.dcf.holdPeriodMonths ?? p.deal.valuation.dcf.holdPeriodYears! * 12) : 12);
  const maxH = Math.max(...dealHs);
  const modelKeys = [
    "sched", "free", "pot", "occSF", "umDeduct", "recoveries", "otherIncome", "generalVacancyLoss", "creditLoss",
    "egr", "opexFixed", "mgmtFee", "noi", "belowLine", "capitalItems", "ti", "lc", "cashFlow", "contractVsMarket",
  ] as const;
  const combined = Object.fromEntries(modelKeys.map((k) => [k, new Array<number>(maxH).fill(0)])) as unknown as MonthlyModel;

  // ---- portfolio returns (deals with purchasePrice + computable DCF)
  const cfU = new Array<number>(maxH + 1).fill(0);
  const cfL = new Array<number>(maxH + 1).fill(0);
  let costSum = 0, equitySum = 0, anyDebt = false;
  const includedDeals: string[] = [];
  const excludedDeals: string[] = [];
  const irrConvs: string[] = [];

  per.forEach((p, i) => {
    const wLocal = new Warnings();
    const H = dealHs[i]!;
    const model = buildModel(p.deal, Math.max(H + 36, 48), wLocal);
    for (const k of modelKeys) {
      for (let m = 0; m < H; m++) combined[k][m]! += model[k][m]!;
    }
    const dcfRes = computeDCF(p.deal, model, wLocal);
    const price = p.deal.valuation?.purchasePrice;
    if (dcfRes && price != null) {
      const cost = price * (1 + (p.deal.valuation?.acquisitionCostsPercent ?? 0) / 100);
      costSum += cost;
      cfU[0]! -= cost;
      for (let m = 0; m < H; m++) cfU[m + 1]! += model.cashFlow[m]!;
      cfU[H]! += dcfRes.terminalNet;
      const debt = buildDebt(p.deal, model, H, wLocal,
        () => concludedOf(p.deal, computeDirectCap(p.deal, model, wLocal), dcfRes).value);
      const net = debt?.netProceeds ?? 0;
      if (debt) anyDebt = true;
      equitySum += cost - net;
      cfL[0]! -= cost - net;
      for (let m = 0; m < H; m++) cfL[m + 1]! += model.cashFlow[m]! - (debt ? debt.service[m]! : 0);
      cfL[H]! += dcfRes.terminalNet - (debt ? (debt.balance[H - 1] ?? 0) : 0);
      includedDeals.push(p.label);
      irrConvs.push(p.deal.valuation?.dcf?.irrConvention ?? "monthly_compounded");
    } else {
      excludedDeals.push(p.label);
    }
  });
  if (excludedDeals.length && includedDeals.length) {
    warnings.add("returns_partial", `Portfolio returns include ${includedDeals.length} of ${per.length} deals; excluded (no purchase price or DCF): ${excludedDeals.join(", ")}.`);
  }
  // The pooled IRR follows irrConvention only when every included deal declares the same one.
  const allAnnualIrr = irrConvs.length > 0 && irrConvs.every((c) => c === "annual_cash_flows");
  if (!allAnnualIrr && irrConvs.includes("annual_cash_flows")) {
    warnings.add("portfolio_irr_convention", "Included deals declare different irrConvention values; the portfolio IRR uses monthly_compounded.");
  }
  const portfolioIrrConv = allAnnualIrr ? "annual_cash_flows" : "monthly_compounded";
  const distU = cfU.slice(1).reduce((s, x) => s + x, 0);
  const distL = cfL.slice(1).reduce((s, x) => s + x, 0);
  const returns = includedDeals.length === 0 ? null : {
    unlevered: {
      irrPercent: irrAnnual(cfU, portfolioIrrConv),
      equityMultiple: costSum > 0 ? round2(distU / costSum) : null,
      totalProfit: round0(cfU.reduce((s, x) => s + x, 0)),
      initialInvestment: round0(costSum),
    },
    levered: anyDebt ? {
      irrPercent: irrAnnual(cfL, portfolioIrrConv),
      equityMultiple: equitySum > 0 ? round2(distL / equitySum) : null,
      totalProfit: round0(cfL.reduce((s, x) => s + x, 0)),
      initialEquity: round0(equitySum),
    } : null,
    includedDeals,
    excludedDeals,
  };

  // ---- lease expirations by calendar year (in-place leases) and top tenants
  const expir = new Map<number, { sf: number; rent: number }>();
  const tenants = new Map<string, { sf: number; annualRent: number; earliestExpiration: string; deals: Set<string> }>();
  for (const p of per) {
    const start = p.deal.valuation?.analysisStartDate ?? p.deal.rentRoll.asOfDate;
    for (const lease of p.deal.rentRoll.leases ?? []) {
      const expiryMonth = Math.max(0, monthIndex(lease.expirationDate, start));
      const ctx: EngineCtx = { deal: p.deal, start, buildingSF: areaBasisSF(p.deal.property.physical), horizon: expiryMonth + 1, warnings: new Warnings(), cpiAnnualPercent: null };
      const expiringRent = contractRate(lease, expiryMonth, ctx) * 12;
      const year = yearOf(lease.expirationDate);
      const e = expir.get(year) ?? { sf: 0, rent: 0 };
      const lsf = leaseSF(lease);
      e.sf += lsf;
      e.rent += expiringRent;
      expir.set(year, e);

      const inPlaceRent = contractRate(lease, 0, ctx) * 12;
      const t = tenants.get(lease.tenant.name) ?? { sf: 0, annualRent: 0, earliestExpiration: lease.expirationDate, deals: new Set<string>() };
      t.sf += lsf;
      t.annualRent += inPlaceRent;
      if (lease.expirationDate < t.earliestExpiration) t.earliestExpiration = lease.expirationDate;
      t.deals.add(p.label);
      tenants.set(lease.tenant.name, t);
    }
  }
  const leaseExpirations = [...expir.entries()].sort((a, b) => a[0] - b[0]).map(([year, e]) => ({
    year,
    sf: round0(e.sf),
    percentOfPortfolioSF: round2((e.sf / buildingSF) * 100),
    expiringAnnualRent: round0(e.rent),
  }));
  const topTenants = [...tenants.entries()]
    .sort((a, b) => b[1].annualRent - a[1].annualRent)
    .slice(0, 10)
    .map(([name, t]) => ({
      name,
      sf: round0(t.sf),
      annualRent: round0(t.annualRent),
      percentOfPortfolioRent: inPlaceAnnual > 0 ? round2((t.annualRent / inPlaceAnnual) * 100) : null,
      earliestExpiration: t.earliestExpiration,
      deals: [...t.deals].sort(),
    }));

  return {
    engineVersion: ENGINE_VERSION,
    dealCount: per.length,
    deals: per.map((p) => ({
      label: p.label,
      name: p.out.property.name,
      cityState: p.out.property.cityState,
      buildingSF: p.out.occupancy.buildingSF,
      occupancyPercent: p.out.occupancy.occupancyPercent,
      inPlaceWARentPerSFPerMonth: p.out.rent.inPlaceWARentPerSFPerMonth,
      inPlaceVsMarketPercent: p.out.rent.inPlaceVsMarketPercent,
      year1NOI: p.out.noi.year1NOI,
      concludedValue: p.out.concluded.value,
      valuePerSF: p.out.concluded.value != null ? round2(p.out.concluded.value / p.out.occupancy.buildingSF) : null,
      unleveredIRRPercent: p.out.returns.unlevered?.irrPercent ?? null,
    })),
    totals: {
      buildingSF: round0(buildingSF),
      occupiedSF: round0(occupiedSF),
      vacantSF: round0(vacantSF),
      occupancyPercent: buildingSF > 0 ? round2((occupiedSF / buildingSF) * 100) : null,
      inPlaceAnnualBaseRent: round0(inPlaceAnnual),
      inPlaceWARentPerSFPerMonth: waInPlace != null ? round2(waInPlace) : null,
      marketWARentPerSFPerMonth: waMarket != null ? round2(waMarket) : null,
      inPlaceVsMarketPercent: waInPlace != null && waMarket ? round2(((waInPlace - waMarket) / waMarket) * 100) : null,
      year1NOI: round0(y1NOI),
      stabilizedAtMarketNOI: stabCount === per.length ? round0(stabSum) : null,
      purchasePrice: priceCount === per.length ? round0(priceSum) : null,
      concludedValue: concludedCount === per.length ? round0(concludedSum) : null,
      concludedValuePerSF: concludedCount === per.length && buildingSF > 0 ? round2(concludedSum / buildingSF) : null,
    },
    leaseMetrics: portfolioLeaseMetrics,
    cashFlows: { annual: annualTable(combined, maxH, per.some((p) => (p.deal.expenses?.capitalItems?.length ?? 0) > 0)) },
    returns,
    leaseExpirations,
    topTenants,
    warnings: warnings.list,
  };
}

export type PortfolioOutput = ReturnType<typeof computePortfolio>;

// ------------------------------------------------------------------ lint
//
// Cross-field rules (references, unique ids, option fields) live here because
// JSON Schema cannot express them. Ids, severities, and JSON Pointers are the
// conformance contract in spec/validation.md, locked by engine/golden/invalid/.

const RENEWAL_ONLY_FIELDS = ["renewalTermMonths", "renewalCount", "rentBasis", "fixedRent", "percentOfMarket", "rentFloor"] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Whole-property dollars of a capital item; null when it is priced per unit and the unit count is absent. */
function capitalItemTotal(deal: OreFile, item: CapitalItem, buildingSF: number): number | null {
  const unit = item.amountUnit ?? "total";
  if (unit === "per_sf") return item.amount * buildingSF;
  if (unit === "per_unit") {
    // unitCount, else the unitMix total (inline: this function sits in the standalone lint section)
    let units: number | null | undefined = deal.property.physical.unitCount;
    if (units == null) {
      const um = deal.rentRoll?.unitMix;
      let n = 0;
      if (Array.isArray(um)) for (const u of um) if (typeof u?.unitCount === "number") n += u.unitCount;
      units = n > 0 ? n : null;
    }
    return units != null ? item.amount * units : null;
  }
  return item.amount;
}

/** 0-indexed analysis months a capital item covers; null when its timing cannot be read. */
function capitalItemMonths(item: CapitalItem, start: string | undefined): { first: number; last: number } | null {
  if (item.date != null) {
    if (!ISO_DATE.test(item.date) || typeof start !== "string" || !ISO_DATE.test(start)) return null;
    const [y, mo] = item.date.split("-").map(Number) as [number, number];
    const [sy, sm] = start.split("-").map(Number) as [number, number];
    const m = (y - sy) * 12 + (mo - sm);
    return { first: m, last: m };
  }
  if (typeof item.startMonth !== "number") return null;
  const end = typeof item.endMonth === "number" ? item.endMonth : item.startMonth;
  return { first: item.startMonth - 1, last: end - 1 };
}

function jsonPointer(segments: (string | number)[]): string {
  const enc = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");
  return "/" + segments.map((s) => enc(String(s))).join("/");
}

function lintIssue(severity: LintProblem["severity"], code: string, message: string, path?: string): LintProblem {
  const problem: LintProblem = { severity, code, message };
  if (path !== undefined) problem.path = path;
  return problem;
}

function leasingProfilesOf(deal: OreFile): Record<string, unknown> | null {
  const profiles = deal.marketAssumptions?.leasingProfiles;
  if (profiles == null || typeof profiles !== "object" || Array.isArray(profiles)) return null;
  return profiles as Record<string, unknown>;
}

// A lease that renews through the leasing profile is repriced at market x
// renewalRentPercentOfMarket with no floor. When that is below the rent the
// lease pays in its last month, the renewal branch gives rent back; a
// rentFloor on the renewal option (N2) states the clause that prevents it.
// Skipped when a stated-rent option (fixed / percent_of_market) already prices
// the renewal, when the profile never renews, and for a fee simple valuation
// (in-place leases are replaced by market terms there). The check prices
// market at the expiry month on the profile that the engine would pick.
function renewalBelowInPlaceIssue(d: OreFile, l: Lease, path: string): LintProblem | null {
  // Self-contained on purpose (the standalone validator bundles only this section):
  // the date, growth, market-rent and contract-rent arithmetic below restates the
  // engine's monthIndex, growthFactor, marketRate and contractRate for one lease.
  try {
    if (d.valuation?.interestAppraised === "fee_simple") return null;
    const profiles = d.marketAssumptions?.leasingProfiles;
    if (profiles == null || typeof profiles !== "object") return null;
    const keys = Object.keys(profiles);
    if (keys.length === 0) return null;
    const profile = (l.spaceType && profiles[l.spaceType]) || profiles[keys[0]!]!;
    if (!(((profile.renewalProbabilityPercent ?? 0) as number) > 0)) return null;
    const opt = (l.options ?? []).find((o) => o.type === "renewal") as { rentBasis?: string; rentFloor?: unknown } | undefined;
    if (opt && (opt.rentFloor === "last_payable_rent" || (typeof opt.rentFloor === "number" && opt.rentFloor >= 0))) return null;
    if (opt && (opt.rentBasis === "fixed" || opt.rentBasis === "percent_of_market")) return null;
    const start = String(d.valuation?.analysisStartDate ?? d.rentRoll.asOfDate);
    const schedule = l.baseRent?.schedule;
    if (!ISO_DATE.test(start) || !ISO_DATE.test(String(l.expirationDate))) return null;
    if (!Array.isArray(schedule) || schedule.length === 0) return null;
    if (!schedule.every((st) => ISO_DATE.test(String(st?.startDate)) && typeof st.amount === "number")) return null;
    if (typeof l.leasedSF !== "number" || !(l.leasedSF > 0)) return null;
    const mi = (date: string) => {
      const [y, m] = date.split("-").map(Number) as [number, number];
      const [sy, sm] = start.split("-").map(Number) as [number, number];
      return (y - sy) * 12 + (m - sm);
    };
    const toMonthly = (amount: number) => {
      switch (l.baseRent.unit) {
        case "per_sf_per_month": return amount * (l.leasedSF as number);
        case "per_sf_per_year": return (amount * (l.leasedSF as number)) / 12;
        case "total_per_month": return amount;
        default: return amount / 12;
      }
    };
    const expiry = mi(l.expirationDate) + 1;
    if (expiry < 1) return null; // expired before the analysis start: another rule's case
    // beyond the modelled horizon (hold + 36 months, at least 48) the renewal is never priced
    const dcf = d.valuation?.dcf;
    const holdMonths = dcf ? (dcf.holdPeriodMonths ?? (dcf.holdPeriodYears ?? 1) * 12) : 12;
    if (expiry >= Math.max(holdMonths + 36, 48)) return null;
    // market rent at the expiry month, grown on each anniversary of the analysis start
    const mr = profile.marketRent;
    if (mr == null || typeof mr.amount !== "number") return null;
    const curve = d.marketAssumptions?.growth?.marketRent;
    let growth = 1;
    for (let y = 1; y <= Math.floor(expiry / 12); y++) {
      let rate = 0;
      if (typeof curve === "number") rate = curve;
      else if (Array.isArray(curve) && curve.length > 0) {
        rate = curve[0]!.annualPercent;
        for (const st of curve) if (st.fromYear <= y) rate = st.annualPercent;
      }
      growth *= 1 + rate / 100;
    }
    const mAmount = mr.unit === "per_sf_per_month" ? mr.amount * (l.leasedSF as number) : (mr.amount * (l.leasedSF as number)) / 12;
    const renewalRent = ((profile.renewalRentPercentOfMarket ?? 100) / 100) * mAmount * growth;
    // contract rent in the final month: the last step that has started, then escalation from the last step
    const lastMonth = expiry - 1;
    let step = schedule[0]!;
    for (const st of schedule) if (mi(st.startDate) <= lastMonth) step = st;
    let lastRent = toMonthly(step.amount);
    const esc = l.escalation;
    const last = schedule[schedule.length - 1]!;
    const sinceLast = lastMonth - mi(last.startDate);
    if (esc && esc.type !== "none" && sinceLast >= 0) {
      const k = Math.floor(sinceLast / (esc.frequencyMonths ?? 12));
      if (esc.type === "fixed_amount") lastRent = toMonthly(last.amount) + toMonthly(esc.amount ?? 0) * k;
      else {
        let r = esc.rate ?? 0;
        if (esc.type === "cpi") {
          const cpi = d.marketAssumptions?.growth?.cpi;
          r = typeof cpi === "number" ? cpi : Array.isArray(cpi) && cpi.length > 0 ? cpi[0]!.annualPercent : 0;
          if (esc.cpiFloorPercent != null) r = Math.max(r, esc.cpiFloorPercent);
          if (esc.cpiCapPercent != null) r = Math.min(r, esc.cpiCapPercent);
        }
        lastRent = toMonthly(last.amount) * Math.pow(1 + r / 100, k);
      }
    }
    if (!(renewalRent < lastRent - 0.005)) return null;
    const pct = Math.round((renewalRent / lastRent - 1) * 1000) / 10;
    return lintIssue(
      "warning",
      "renewal_below_in_place",
      `Lease ${l.leaseId}: the leasing profile renews at $${Math.round(renewalRent)} per month, ${Math.abs(pct)}% below the $${Math.round(lastRent)} per month the lease pays in its last month, and the lease has no renewal option with a rentFloor. Add a renewal option with rentFloor "last_payable_rent" if the lease floors renewal rent at the expiring rent.`,
      path,
    );
  } catch {
    return null;
  }
}

function expenseIdsOf(deal: OreFile): Set<string> {
  const ids = new Set<string>();
  const items = deal.expenses?.items;
  if (!Array.isArray(items)) return ids;
  for (const item of items) {
    if (item && typeof item.expenseId === "string") ids.add(item.expenseId);
  }
  return ids;
}

export function lint(deal: unknown): LintProblem[] {
  const problems: LintProblem[] = [];
  if (typeof deal !== "object" || deal == null || Array.isArray(deal)) {
    return [lintIssue("error", "not_object", "File is not a JSON object.", "/")];
  }
  const d = deal as OreFile;
  // unit count a per-unit expense or capital item can use: unitCount if positive, else the unitMix total
  // (inline: the standalone validator bundles only this section)
  const unitsForPricing = (): number | null => {
    const phys = d.property?.physical?.unitCount;
    if (typeof phys === "number" && phys > 0) return phys;
    const um = d.rentRoll?.unitMix;
    let n = 0;
    if (Array.isArray(um)) for (const u of um) if (typeof u?.unitCount === "number") n += u.unitCount;
    return n > 0 ? n : null;
  };
  if (!d.formatVersion) problems.push(lintIssue("error", "missing", "formatVersion is required.", "/formatVersion"));
  else if (!/^0\.1\.\d+$/.test(d.formatVersion)) problems.push(lintIssue("error", "version", `formatVersion ${d.formatVersion} is not 0.1.x.`, "/formatVersion"));
  if (!d.property) problems.push(lintIssue("error", "missing", "property module is required.", "/property"));
  else if (!d.property.physical?.buildingSF) problems.push(lintIssue("error", "missing", "property.physical.buildingSF is required.", "/property/physical/buildingSF"));
  else {
    const ph = d.property.physical;
    if (typeof ph.grossAreaSF === "number" && typeof ph.netRentableAreaSF === "number" && ph.netRentableAreaSF > ph.grossAreaSF) {
      problems.push(lintIssue("warning", "area_order", `netRentableAreaSF (${ph.netRentableAreaSF}) exceeds grossAreaSF (${ph.grossAreaSF}); net rentable area is normally the smaller.`, "/property/physical/netRentableAreaSF"));
    }
  }

  const buildingIds = new Set<string>();
  const buildings = d.property?.buildings;
  if (Array.isArray(buildings)) {
    const seenBuildingIds = new Map<string, string>();
    buildings.forEach((b, i) => {
      if (b == null || typeof b !== "object" || typeof b.buildingId !== "string") return;
      const path = jsonPointer(["property", "buildings", i, "buildingId"]);
      const first = seenBuildingIds.get(b.buildingId);
      if (first !== undefined) {
        problems.push(lintIssue("error", "building_id_duplicate", `buildingId "${b.buildingId}" is duplicated (also at ${first}).`, path));
      } else {
        seenBuildingIds.set(b.buildingId, path);
        buildingIds.add(b.buildingId);
      }
    });
    const physSF = d.property?.physical?.buildingSF;
    if (
      buildings.length > 0 &&
      typeof physSF === "number" &&
      physSF > 0 &&
      buildings.every((b) => b != null && typeof b === "object" && typeof b.buildingSF === "number")
    ) {
      const sumSF = buildings.reduce((s, b) => s + b.buildingSF!, 0);
      if (Math.abs(sumSF - physSF) > physSF * 0.01) {
        problems.push(lintIssue(
          "warning",
          "building_sf_mismatch",
          `Sum of property.buildings[].buildingSF (${sumSF}) differs from property.physical.buildingSF (${physSF}) by more than 1%.`,
          "/property/buildings",
        ));
      }
    }
  }

  // recovery pools (N8, #130): unique ids, known buildings, and every reference resolves
  const poolIds = new Set<string>();
  if (Array.isArray(d.property?.recoveryPools)) {
    d.property.recoveryPools.forEach((p, i) => {
      if (p == null || typeof p !== "object" || typeof p.poolId !== "string") return;
      if (poolIds.has(p.poolId)) {
        problems.push(lintIssue("error", "pool_id_duplicate", `poolId "${p.poolId}" is duplicated.`, jsonPointer(["property", "recoveryPools", i, "poolId"])));
      }
      poolIds.add(p.poolId);
      (Array.isArray(p.buildings) ? p.buildings : []).forEach((b, j) => {
        if (!buildingIds.has(b)) {
          problems.push(lintIssue("error", "pool_building_unknown", `Pool "${p.poolId}" names buildingId "${b}", which does not match a property.buildings[].buildingId.`, jsonPointer(["property", "recoveryPools", i, "buildings", j])));
        }
      });
    });
  }
  (Array.isArray(d.expenses?.items) ? d.expenses.items : []).forEach((item, i) => {
    if (item != null && typeof item === "object" && typeof item.poolId === "string" && !poolIds.has(item.poolId)) {
      problems.push(lintIssue("error", "pool_id_unknown", `poolId "${item.poolId}" does not match a property.recoveryPools[].poolId.`, jsonPointer(["expenses", "items", i, "poolId"])));
    }
  });
  (Array.isArray(d.rentRoll?.leases) ? d.rentRoll.leases : []).forEach((l, i) => {
    const shares = l?.reimbursement?.shares;
    if (shares == null || typeof shares !== "object") return;
    for (const k of Object.keys(shares)) {
      if (!poolIds.has(k)) {
        problems.push(lintIssue("error", "pool_id_unknown", `reimbursement.shares names poolId "${k}", which does not match a property.recoveryPools[].poolId.`, jsonPointer(["rentRoll", "leases", i, "reimbursement", "shares", k])));
      }
    }
  });

  const profiles = leasingProfilesOf(d);
  const expenseIds = expenseIdsOf(d);
  const seenLeaseIds = new Map<string, string>();

  if (!d.rentRoll) problems.push(lintIssue("error", "missing", "rentRoll module is required.", "/rentRoll"));
  else {
    if (!d.rentRoll.asOfDate) problems.push(lintIssue("error", "missing", "rentRoll.asOfDate is required.", "/rentRoll/asOfDate"));
    const leases = Array.isArray(d.rentRoll.leases) ? d.rentRoll.leases : [];
    leases.forEach((l, i) => {
      if (l == null || typeof l !== "object") return;
      for (const f of ["leaseId", "tenant", "leasedSF", "commencementDate", "expirationDate", "baseRent", "reimbursement"] as const) {
        if (f === "leasedSF") {
          if (l.leasedSF == null && !(Array.isArray(l.premises) && l.premises.length > 0)) {
            problems.push(lintIssue("error", "missing", `leases[${i}] missing leasedSF.`, jsonPointer(["rentRoll", "leases", i, f])));
          }
          continue;
        }
        if (l[f] == null) problems.push(lintIssue("error", "missing", `leases[${i}] missing ${f}.`, jsonPointer(["rentRoll", "leases", i, f])));
      }
      if (typeof l.leaseId === "string") {
        const path = jsonPointer(["rentRoll", "leases", i, "leaseId"]);
        const first = seenLeaseIds.get(l.leaseId);
        if (first !== undefined) {
          problems.push(lintIssue("error", "lease_id_duplicate", `leaseId "${l.leaseId}" is duplicated (also at ${first}).`, path));
        } else {
          seenLeaseIds.set(l.leaseId, path);
        }
      }
      if (typeof l.buildingId === "string" && !buildingIds.has(l.buildingId)) {
        problems.push(lintIssue(
          "error",
          "building_id_unknown",
          `buildingId "${l.buildingId}" does not match a property.buildings[].buildingId.`,
          jsonPointer(["rentRoll", "leases", i, "buildingId"]),
        ));
      }
      if (Array.isArray(l.premises)) {
        l.premises.forEach((p, j) => {
          if (p == null || typeof p !== "object") return;
          if (typeof p.buildingId === "string" && !buildingIds.has(p.buildingId)) {
            problems.push(lintIssue(
              "error",
              "building_id_unknown",
              `buildingId "${p.buildingId}" does not match a property.buildings[].buildingId.`,
              jsonPointer(["rentRoll", "leases", i, "premises", j, "buildingId"]),
            ));
          }
          if (typeof p.spaceType === "string") {
            const issue = spaceTypeIssue(p.spaceType, profiles, jsonPointer(["rentRoll", "leases", i, "premises", j, "spaceType"]));
            if (issue) problems.push(issue);
          }
        });
        if (
          l.premises.length > 0 &&
          typeof l.leasedSF === "number" &&
          l.leasedSF > 0 &&
          l.premises.every((p) => p != null && typeof p === "object" && typeof p.leasedSF === "number")
        ) {
          const premSum = l.premises.reduce((s, p) => s + p.leasedSF, 0);
          if (Math.abs(premSum - l.leasedSF) > l.leasedSF * 0.005) {
            problems.push(lintIssue(
              "warning",
              "premises_sf_mismatch",
              `Sum of premises[].leasedSF (${premSum}) differs from lease.leasedSF (${l.leasedSF}) by more than 0.5%.`,
              jsonPointer(["rentRoll", "leases", i, "premises"]),
            ));
          }
        }
      }
      if (typeof l.spaceType === "string") {
        const issue = spaceTypeIssue(l.spaceType, profiles, jsonPointer(["rentRoll", "leases", i, "spaceType"]));
        if (issue) problems.push(issue);
      }
      if (typeof l.status === "string" && ["out_for_signature", "in_negotiation", "speculative"].includes(l.status)) {
        problems.push(lintIssue(
          "warning",
          "lease_not_executed",
          `Lease "${l.leaseId ?? i}" is ${l.status}, not executed. It is computed as written; confirm it before relying on its rent.`,
          jsonPointer(["rentRoll", "leases", i, "status"]),
        ));
      }
      const excluded = l.reimbursement?.excludedExpenses;
      if (Array.isArray(excluded)) {
        excluded.forEach((id, j) => {
          if (typeof id !== "string" || expenseIds.has(id)) return;
          problems.push(lintIssue(
            "error",
            "expense_ref_unknown",
            `excludedExpenses "${id}" does not match an expenses.items expenseId.`,
            jsonPointer(["rentRoll", "leases", i, "reimbursement", "excludedExpenses", j]),
          ));
        });
      }
      const baseIds = l.reimbursement?.baseYearExpenseIds;
      if (Array.isArray(baseIds)) {
        baseIds.forEach((id, j) => {
          if (typeof id !== "string" || expenseIds.has(id)) return;
          problems.push(lintIssue(
            "error",
            "expense_ref_unknown",
            `baseYearExpenseIds "${id}" does not match an expenses.items expenseId.`,
            jsonPointer(["rentRoll", "leases", i, "reimbursement", "baseYearExpenseIds", j]),
          ));
        });
      }
      const capExcluded = l.reimbursement?.expenseCap?.excludedExpenseIds;
      if (Array.isArray(capExcluded)) {
        capExcluded.forEach((id, j) => {
          if (typeof id !== "string" || expenseIds.has(id)) return;
          problems.push(lintIssue(
            "error",
            "expense_ref_unknown",
            `expenseCap.excludedExpenseIds "${id}" does not match an expenses.items expenseId.`,
            jsonPointer(["rentRoll", "leases", i, "reimbursement", "expenseCap", "excludedExpenseIds", j]),
          ));
        });
      }
      const options = l.options;
      if (Array.isArray(options)) {
        options.forEach((opt, j) => {
          if (opt == null || typeof opt !== "object") return;
          const base = ["rentRoll", "leases", i, "options", j] as const;
          if (opt.type !== "renewal") {
            for (const field of RENEWAL_ONLY_FIELDS) {
              if (opt[field] != null) {
                problems.push(lintIssue(
                  "error",
                  "option_field_mismatch",
                  `${field} is only valid on a renewal option (type is "${opt.type ?? "missing"}").`,
                  jsonPointer([...base, field]),
                ));
              }
            }
          } else {
            if (opt.rentBasis === "fixed" && opt.fixedRent == null) {
              problems.push(lintIssue(
                "error",
                "option_rent_incomplete",
                `rentBasis "fixed" requires fixedRent.`,
                jsonPointer([...base, "fixedRent"]),
              ));
            }
            if (opt.rentBasis === "percent_of_market" && opt.percentOfMarket == null) {
              problems.push(lintIssue(
                "error",
                "option_rent_incomplete",
                `rentBasis "percent_of_market" requires percentOfMarket.`,
                jsonPointer([...base, "percentOfMarket"]),
              ));
            }
          }
          if (typeof opt.noticeDaysMin === "number" && typeof opt.noticeDaysMax === "number" && opt.noticeDaysMin > opt.noticeDaysMax) {
            problems.push(lintIssue(
              "error",
              "option_notice_range_inverted",
              `noticeDaysMin (${opt.noticeDaysMin}) is greater than noticeDaysMax (${opt.noticeDaysMax}).`,
              jsonPointer([...base, "noticeDaysMin"]),
            ));
          }
          if (opt.type !== "termination" && opt.terminationFee != null) {
            problems.push(lintIssue(
              "error",
              "option_field_mismatch",
              `terminationFee is only valid on a termination option (type is "${opt.type ?? "missing"}").`,
              jsonPointer([...base, "terminationFee"]),
            ));
          }
        });
      }
      const rights = l.landlordRights;
      if (Array.isArray(rights) && typeof l.expirationDate === "string") {
        rights.forEach((right, j) => {
          const first = right?.earliestExerciseDate;
          if (typeof first !== "string" || !ISO_DATE.test(first) || first < l.expirationDate) return;
          problems.push(lintIssue(
            "warning",
            "landlord_right_after_expiry",
            `earliestExerciseDate ${first} is not before the lease expirationDate ${l.expirationDate}, so the right can never be exercised.`,
            jsonPointer(["rentRoll", "leases", i, "landlordRights", j, "earliestExerciseDate"]),
          ));
        });
      }
      {
        const issue = renewalBelowInPlaceIssue(d, l, jsonPointer(["rentRoll", "leases", i, "expirationDate"]));
        if (issue) problems.push(issue);
      }
      const rollover = l.rollover;
      if (rollover != null && typeof rollover === "object" && !Array.isArray(rollover)) {
        const rbase = ["rentRoll", "leases", i, "rollover"] as const;
        const range = (field: string, ok: (v: number) => boolean, rule: string) => {
          const v = (rollover as Record<string, unknown>)[field];
          if (typeof v === "number" && !(Number.isFinite(v) && ok(v))) {
            problems.push(lintIssue(
              "error",
              "rollover_value_range",
              `rollover.${field} is ${v}; it must be ${rule}.`,
              jsonPointer([...rbase, field]),
            ));
          }
        };
        range("renewalProbabilityPercent", (v) => v >= 0 && v <= 100, "between 0 and 100");
        range("downtimeMonths", (v) => v >= 0, "0 or more");
        range("renewalRentPercentOfMarket", (v) => v > 0, "greater than 0");
        if (rollover.vacate === true) {
          for (const field of ["renewalProbabilityPercent", "renewalRentPercentOfMarket"] as const) {
            const v = rollover[field];
            if (typeof v === "number" && (field === "renewalRentPercentOfMarket" || v > 0)) {
              problems.push(lintIssue(
                "warning",
                "rollover_vacate_conflict",
                `rollover.${field} is ignored because rollover.vacate is true (a vacating tenant has no renewal branch).`,
                jsonPointer([...rbase, field]),
              ));
            }
          }
        }
      }
      // contractRate() takes the last step whose startDate has passed, in array
      // order, so an out-of-order schedule silently prices the wrong rent.
      const schedule = l.baseRent?.schedule;
      if (Array.isArray(schedule)) {
        let prev: string | null = null;
        schedule.forEach((step, j) => {
          const start = step?.startDate;
          if (typeof start !== "string" || !ISO_DATE.test(start)) return;
          if (prev !== null && start <= prev) {
            problems.push(lintIssue(
              "error",
              "rent_steps_unordered",
              `Rent step startDate ${start} is not after an earlier step's ${prev}; steps must be in strictly ascending startDate order.`,
              jsonPointer(["rentRoll", "leases", i, "baseRent", "schedule", j, "startDate"]),
            ));
          }
          if (prev === null || start > prev) prev = start;
        });
      }
    });
    const vacant = d.rentRoll.vacantSuites;
    if (Array.isArray(vacant)) {
      vacant.forEach((suite, i) => {
        if (suite == null || typeof suite !== "object") return;
        if (typeof suite.buildingId === "string" && !buildingIds.has(suite.buildingId)) {
          problems.push(lintIssue(
            "error",
            "building_id_unknown",
            `buildingId "${suite.buildingId}" does not match a property.buildings[].buildingId.`,
            jsonPointer(["rentRoll", "vacantSuites", i, "buildingId"]),
          ));
        }
        if (typeof suite.spaceType === "string") {
          const issue = spaceTypeIssue(suite.spaceType, profiles, jsonPointer(["rentRoll", "vacantSuites", i, "spaceType"]));
          if (issue) problems.push(issue);
        }
      });
    }
    const unitMix = d.rentRoll.unitMix;
    if (!Array.isArray(d.rentRoll.leases) && !Array.isArray(unitMix)) {
      problems.push(lintIssue("error", "missing", "rentRoll must include leases or unitMix.", "/rentRoll"));
    }
    if (Array.isArray(unitMix)) {
      const seenUnitTypeIds = new Map<string, string>();
      unitMix.forEach((u, i) => {
        if (u == null || typeof u !== "object") return;
        for (const f of ["unitTypeId", "name", "unitCount", "occupiedUnits", "inPlaceRentPerUnitPerMonth", "marketRentPerUnitPerMonth"] as const) {
          if (u[f] == null) problems.push(lintIssue("error", "missing", `unitMix[${i}] missing ${f}.`, jsonPointer(["rentRoll", "unitMix", i, f])));
        }
        if (typeof u.unitTypeId === "string") {
          const path = jsonPointer(["rentRoll", "unitMix", i, "unitTypeId"]);
          const first = seenUnitTypeIds.get(u.unitTypeId);
          if (first !== undefined) {
            problems.push(lintIssue("error", "unit_type_id_duplicate", `unitTypeId "${u.unitTypeId}" is duplicated (also at ${first}).`, path));
          } else {
            seenUnitTypeIds.set(u.unitTypeId, path);
          }
        }
        if (typeof u.occupiedUnits === "number" && typeof u.unitCount === "number" && u.occupiedUnits > u.unitCount) {
          problems.push(lintIssue(
            "error",
            "occupied_exceeds_unit_count",
            `occupiedUnits (${u.occupiedUnits}) exceeds unitCount (${u.unitCount}).`,
            jsonPointer(["rentRoll", "unitMix", i, "occupiedUnits"]),
          ));
        }
      });
    }
  }

  const items = d.expenses?.items;
  if (Array.isArray(items)) {
    const seenExpenseIds = new Map<string, string>();
    const effUnits = unitsForPricing();
    items.forEach((item, i) => {
      if (item == null || typeof item !== "object") return;
      if (typeof item.expenseId === "string") {
        const path = jsonPointer(["expenses", "items", i, "expenseId"]);
        const first = seenExpenseIds.get(item.expenseId);
        if (first !== undefined) {
          problems.push(lintIssue("error", "expense_id_duplicate", `expenseId "${item.expenseId}" is duplicated (also at ${first}).`, path));
        } else {
          seenExpenseIds.set(item.expenseId, path);
        }
      }
      if (item.amountUnit === "per_unit_per_year" && (effUnits == null || effUnits <= 0)) {
        problems.push(lintIssue(
          "error",
          "per_unit_without_unit_count",
          `amountUnit "per_unit_per_year" requires property.physical.unitCount or rentRoll.unitMix[].`,
          jsonPointer(["expenses", "items", i, "amountUnit"]),
        ));
      }
    });
  }

  const capitalItems = d.expenses?.capitalItems;
  if (Array.isArray(capitalItems)) {
    const seenCapexIds = new Map<string, string>();
    const startStr = d.valuation?.analysisStartDate ?? d.rentRoll?.asOfDate;
    const dcfObj = d.valuation?.dcf;
    const holdMonths = dcfObj
      ? (dcfObj.holdPeriodMonths ?? (dcfObj.holdPeriodYears != null ? dcfObj.holdPeriodYears * 12 : null))
      : null;
    capitalItems.forEach((item, i) => {
      if (item != null && typeof item === "object" && item.recoverable === true && item.amortizationYears == null) {
        problems.push(lintIssue(
          "warning",
          "capital_item_recoverable_unamortized",
          `Capital item "${item.itemId ?? i}" is marked recoverable but has no amortizationYears, so it is a below-NOI outlay that tenants never reimburse. Add amortizationYears or remove recoverable.`,
          jsonPointer(["expenses", "capitalItems", i, "recoverable"]),
        ));
      }
      if (item == null || typeof item !== "object") return;
      if (typeof item.itemId === "string") {
        const path = jsonPointer(["expenses", "capitalItems", i, "itemId"]);
        const first = seenCapexIds.get(item.itemId);
        if (first !== undefined) {
          problems.push(lintIssue("error", "capital_item_id_duplicate", `itemId "${item.itemId}" is duplicated (also at ${first}).`, path));
        } else {
          seenCapexIds.set(item.itemId, path);
        }
      }
      if (typeof item.startMonth === "number" && typeof item.endMonth === "number" && item.endMonth < item.startMonth) {
        problems.push(lintIssue(
          "error",
          "capital_item_month_range",
          `endMonth (${item.endMonth}) must be greater than or equal to startMonth (${item.startMonth}).`,
          jsonPointer(["expenses", "capitalItems", i, "endMonth"]),
        ));
      }
      if (item.amountUnit === "per_unit" && d.property?.physical?.unitCount == null && unitsForPricing() == null) {
        problems.push(lintIssue(
          "error",
          "capital_item_unit_count_missing",
          `Capital item "${item.itemId ?? i}" uses amountUnit "per_unit" but property.physical.unitCount is absent, so it cannot be priced.`,
          jsonPointer(["expenses", "capitalItems", i, "amountUnit"]),
        ));
      }
      const span = capitalItemMonths(item, startStr);
      if (!span) return;
      const itemPath = jsonPointer(["expenses", "capitalItems", i]);
      if (span.first < 0) {
        problems.push(lintIssue(
          "warning",
          "capital_item_before_start",
          `Capital item "${item.itemId ?? i}" starts before the analysis start (${startStr}); outlays before it are not in any cash flow.`,
          itemPath,
        ));
      }
      const endM = Math.max(span.first, span.last) + 1;
      if (holdMonths != null && endM > holdMonths) {
        problems.push(lintIssue(
          "warning",
          "capital_item_after_hold",
          `Capital item "${item.itemId ?? i}" extends past the ${holdMonths}-month hold period (month ${endM}); outlays after the hold are excluded from DCF cash flows.`,
          itemPath,
        ));
      } else if (!dcfObj && endM > 12) {
        problems.push(lintIssue(
          "warning",
          "capital_item_after_horizon",
          `Capital item "${item.itemId ?? i}" runs to month ${endM}, but without a DCF only 12 months are reported; later outlays are not in any output.`,
          itemPath,
        ));
      }
    });
  }

  problems.push(...rolloverProfileIssues(profiles));

  for (const [key, prof] of Object.entries(profiles ?? {})) {
    const ids = (prof as LeasingProfile | null)?.baseYearExpenseIds;
    if (!Array.isArray(ids)) continue;
    ids.forEach((id, j) => {
      if (typeof id !== "string" || expenseIds.has(id)) return;
      problems.push(lintIssue(
        "error",
        "expense_ref_unknown",
        `baseYearExpenseIds "${id}" does not match an expenses.items expenseId.`,
        jsonPointer(["marketAssumptions", "leasingProfiles", key, "baseYearExpenseIds", j]),
      ));
    });
  }

  const excludeExpenseIds = d.valuation?.directCap?.excludeExpenseIds;
  if (Array.isArray(excludeExpenseIds)) {
    excludeExpenseIds.forEach((id, i) => {
      if (typeof id !== "string" || expenseIds.has(id)) return;
      problems.push(lintIssue(
        "error",
        "expense_ref_unknown",
        `excludeExpenseIds "${id}" does not match an expenses.items expenseId.`,
        jsonPointer(["valuation", "directCap", "excludeExpenseIds", i]),
      ));
    });
  }
  const taxExpenseId = d.valuation?.taxReassessment?.expenseId;
  if (typeof taxExpenseId === "string" && !expenseIds.has(taxExpenseId)) {
    problems.push(lintIssue(
      "error",
      "expense_ref_unknown",
      `taxReassessment.expenseId "${taxExpenseId}" does not match an expenses.items expenseId.`,
      "/valuation/taxReassessment/expenseId",
    ));
  }

  problems.push(...otherIncomeIssues(d));
  // An amortizing DSCR test needs an amortization: its own, or the loan's.
  const sz = d.debt?.sizing;
  if (sz != null && typeof sz === "object" && sz.minDSCR != null && sz.dscrDebtService === "amortizing"
    && sz.dscrAmortizationMonths == null && d.debt?.amortizationMonths == null) {
    problems.push(lintIssue(
      "error",
      "sizing_amortization_missing",
      "debt.sizing.dscrDebtService is \"amortizing\" but neither dscrAmortizationMonths nor debt.amortizationMonths is stated.",
      "/debt/sizing/dscrAmortizationMonths",
    ));
  }

  problems.push(...enumIssues(d));
  problems.push(...unusedProfileIssues(d, profiles));

  if (!d.marketAssumptions) problems.push(lintIssue("warning", "advice", "No marketAssumptions: rollover, lease-up, and stabilized values cannot be modeled.", "/marketAssumptions"));
  if (!d.valuation) problems.push(lintIssue("warning", "advice", "No valuation module: engine reports operating metrics only.", "/valuation"));
  return problems;
}

// The enums the engine computes from. An unrecognised value here does not
// fail loudly in the arithmetic: it falls through a switch and prices NaN or
// a default. JSON Schema rejects it too, but a reader that runs lint() alone
// (the viewer) would otherwise see a quiet wrong number. Paths use "*" for
// array items and "{}" for the values of a keyed map. engine/golden/run-lint.mjs
// checks each list against the schema enum named in `schema`.
export const COMPUTED_ENUMS: readonly { path: readonly string[]; values: readonly string[]; schema: string }[] = [
  { path: ["property", "propertyType"], values: ["industrial", "office", "medical_office", "life_science", "retail", "multifamily", "student_housing", "senior_housing", "manufactured_housing", "self_storage", "data_center", "hospitality", "mixed_use", "land", "other"], schema: "property.schema.json#/properties/propertyType" },
  { path: ["rentRoll", "leases", "*", "baseRent", "unit"], values: ["per_sf_per_month", "per_sf_per_year", "total_per_month", "total_per_year"], schema: "rentRoll.schema.json#/$defs/baseRent/properties/unit" },
  { path: ["rentRoll", "leases", "*", "escalation", "type"], values: ["fixed_percent", "fixed_amount", "cpi", "none"], schema: "rentRoll.schema.json#/$defs/escalation/properties/type" },
  { path: ["rentRoll", "leases", "*", "reimbursement", "structure"], values: ["nnn", "nn", "mg", "gross"], schema: "rentRoll.schema.json#/$defs/reimbursement/properties/structure" },
  { path: ["rentRoll", "leases", "*", "reimbursement", "expenseCap", "basis"], values: ["non_cumulative", "cumulative", "cumulative_compounded"], schema: "rentRoll.schema.json#/$defs/reimbursement/properties/expenseCap/properties/basis" },
  { path: ["rentRoll", "leases", "*", "status"], values: ["executed", "out_for_signature", "in_negotiation", "speculative"], schema: "rentRoll.schema.json#/$defs/lease/properties/status" },
  { path: ["rentRoll", "leases", "*", "options", "*", "type"], values: ["renewal", "termination", "purchase", "expansion", "right_of_first_refusal", "right_of_first_offer"], schema: "rentRoll.schema.json#/$defs/leaseOption/properties/type" },
  { path: ["rentRoll", "leases", "*", "options", "*", "rentBasis"], values: ["market", "fixed", "percent_of_market"], schema: "rentRoll.schema.json#/$defs/leaseOption/properties/rentBasis" },
  { path: ["rentRoll", "leases", "*", "landlordRights", "*", "type"], values: ["termination_redevelopment", "termination_other", "relocation"], schema: "rentRoll.schema.json#/$defs/landlordRight/properties/type" },
  { path: ["rentRoll", "otherIncome", "items", "*", "category"], values: ["laundry", "parking", "storage", "fee", "pass_through", "tenant_insurance", "other"], schema: "rentRoll.schema.json#/$defs/otherIncomeItem/properties/category" },
  { path: ["rentRoll", "otherIncome", "items", "*", "amountUnit"], values: ["total_per_year", "total_per_month"], schema: "rentRoll.schema.json#/$defs/otherIncomeItem/properties/amountUnit" },
  { path: ["rentRoll", "unitMix", "*", "rentRestriction"], values: ["market", "affordable", "rent_controlled", "other"], schema: "rentRoll.schema.json#/$defs/unitType/properties/rentRestriction" },
  { path: ["expenses", "items", "*", "category"], values: ["real_estate_taxes", "insurance", "cam", "repairs_maintenance", "utilities", "management_fee", "administrative", "reserves", "janitorial", "payroll", "marketing", "turnover", "other"], schema: "expenses.schema.json#/$defs/expenseItem/properties/category" },
  { path: ["expenses", "items", "*", "amountUnit"], values: ["total_per_year", "per_sf_per_year", "per_unit_per_year", "percent_of_egr"], schema: "expenses.schema.json#/$defs/expenseItem/properties/amountUnit" },
  { path: ["expenses", "items", "*", "percentOf"], values: ["egr", "scheduled_rent", "scheduled_total"], schema: "expenses.schema.json#/$defs/expenseItem/properties/percentOf" },
  { path: ["expenses", "capitalItems", "*", "category"], values: ["roof", "hvac", "exterior", "interior_renovation", "structural", "sitework", "seismic", "tenant_base_building", "access_security", "other"], schema: "expenses.schema.json#/$defs/capitalItem/properties/category" },
  { path: ["expenses", "capitalItems", "*", "amountUnit"], values: ["total", "per_sf", "per_unit"], schema: "expenses.schema.json#/$defs/capitalItem/properties/amountUnit" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "marketRent", "unit"], values: ["per_sf_per_month", "per_sf_per_year"], schema: "marketAssumptions.schema.json#/$defs/leasingProfile/properties/marketRent/properties/unit" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "escalation", "type"], values: ["fixed_percent", "fixed_amount", "cpi", "none"], schema: "rentRoll.schema.json#/$defs/escalation/properties/type" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "reimbursementStructure"], values: ["nnn", "nn", "mg", "gross"], schema: "marketAssumptions.schema.json#/$defs/leasingProfile/properties/reimbursementStructure" },
  { path: ["valuation", "dcf", "discountTiming"], values: ["monthly", "annual"], schema: "valuation.schema.json#/$defs/dcf/properties/discountTiming" },
  { path: ["valuation", "dcf", "irrConvention"], values: ["monthly_compounded", "annual_cash_flows"], schema: "valuation.schema.json#/$defs/dcf/properties/irrConvention" },
  { path: ["marketAssumptions", "growthCompounding"], values: ["annual_anniversary", "monthly"], schema: "marketAssumptions.schema.json#/properties/growthCompounding" },
  { path: ["valuation", "dcf", "periodConvention"], values: ["end", "mid"], schema: "valuation.schema.json#/$defs/dcf/properties/periodConvention" },
  { path: ["valuation", "dcf", "terminalValue", "method"], values: ["direct_cap", "exit_price_psf", "fixed_value", "grown_purchase_price"], schema: "valuation.schema.json#/$defs/terminalValue/properties/method" },
  { path: ["valuation", "dcf", "terminalValue", "noiBasis"], values: ["forward_year", "trailing_year", "stabilized_at_market"], schema: "valuation.schema.json#/$defs/terminalValue/properties/noiBasis" },
  { path: ["valuation", "directCap", "noiBasis"], values: ["year1", "in_place", "stabilized_at_market", "trailing12", "custom"], schema: "valuation.schema.json#/$defs/directCap/properties/noiBasis" },
  { path: ["valuation", "directCap", "adjustments", "*", "type"], values: ["deduction", "addition"], schema: "valuation.schema.json#/$defs/directCap/properties/adjustments/items/properties/type" },
  { path: ["debt", "sizing", "noiBasis"], values: ["year1", "stabilized_at_market"], schema: "debt.schema.json#/$defs/sizing/properties/noiBasis" },
  { path: ["debt", "sizing", "valueBasis"], values: ["purchase_price", "concluded_value"], schema: "debt.schema.json#/$defs/sizing/properties/valueBasis" },
  { path: ["debt", "sizing", "dscrDebtService"], values: ["interest_only", "amortizing"], schema: "debt.schema.json#/$defs/sizing/properties/dscrDebtService" },
];

// camelCase or upper case to snake_case: perSFPerYear -> per_sf_per_year,
// NNN -> nnn, inPlace -> in_place. Used only to suggest a fix.
function snakeCase(v: string): string {
  return v.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toLowerCase();
}

function enumIssues(d: OreFile): LintProblem[] {
  const problems: LintProblem[] = [];
  for (const rule of COMPUTED_ENUMS) {
    const visit = (node: unknown, i: number, at: (string | number)[]) => {
      if (node == null || typeof node !== "object") return;
      const seg = rule.path[i]!;
      const last = i === rule.path.length - 1;
      if (seg === "*" || seg === "{}") {
        if (seg === "*" ? !Array.isArray(node) : Array.isArray(node)) return;
        const entries: [string | number, unknown][] = Array.isArray(node) ? node.map((v, k): [number, unknown] => [k, v]) : Object.entries(node);
        for (const [k, v] of entries) visit(v, i + 1, [...at, k]);
        return;
      }
      const value = (node as Record<string, unknown>)[seg];
      if (!last) { visit(value, i + 1, [...at, seg]); return; }
      if (value == null || (typeof value === "string" && rule.values.includes(value))) return;
      const suggestion = typeof value === "string" ? snakeCase(value) : null;
      const hint = suggestion && suggestion !== value && rule.values.includes(suggestion) ? ` Use "${suggestion}".` : "";
      problems.push(lintIssue(
        "error",
        "enum_value_unknown",
        `${seg} ${JSON.stringify(value)} is not a recognised value.${hint} Allowed: ${rule.values.join(", ")}.`,
        jsonPointer([...at, seg]),
      ));
    };
    visit(d, 0, []);
  }
  return problems;
}

// With no leasing profiles a spaceType prices nothing (the engine already warns
// no_market_profile / vacant_no_profile), so it is descriptive: warning, not error.
// A profile's rolloverProfile must name another profile that does not itself
// name one: the step from first-generation to general rollover terms is one
// step, so a reader never has to follow a chain (and a cycle cannot exist).
function otherIncomeIssues(d: OreFile): LintProblem[] {
  const out: LintProblem[] = [];
  const lines = d.rentRoll?.otherIncome?.items;
  if (!Array.isArray(lines)) return out;
  const start = d.valuation?.analysisStartDate ?? d.rentRoll.asOfDate;
  lines.forEach((line, i) => {
    if (line == null || typeof line !== "object") return;
    if (typeof line.amount === "number" && line.amount <= 0) {
      const at = jsonPointer(["rentRoll", "otherIncome", "items", i, "amount"]);
      if (line.amount < 0) {
        out.push(lintIssue("error", "other_income_amount",
          `otherIncome.items[${i}] amount ${line.amount} is negative. Income is stated as a positive amount; put a cost in expenses.`, at));
      } else {
        out.push(lintIssue("warning", "other_income_amount",
          `otherIncome.items[${i}] amount is zero, so the line adds nothing. Remove it or state the amount.`, at));
      }
    }
    if (typeof line.endsOn === "string" && ISO_DATE.test(line.endsOn) && typeof start === "string" && ISO_DATE.test(start) && line.endsOn.slice(0, 7) < start.slice(0, 7)) {
      out.push(lintIssue(
        "warning",
        "other_income_ended",
        `otherIncome.items[${i}] endsOn ${line.endsOn} is before the analysis start ${start}, so the line contributes nothing. Remove it or correct the date.`,
        jsonPointer(["rentRoll", "otherIncome", "items", i, "endsOn"]),
      ));
    }
  });
  return out;
}

function rolloverProfileIssues(profiles: Record<string, unknown> | null): LintProblem[] {
  const out: LintProblem[] = [];
  if (profiles == null) return out;
  for (const [key, prof] of Object.entries(profiles)) {
    const target = (prof as LeasingProfile | null)?.rolloverProfile;
    if (typeof target !== "string") continue;
    const path = jsonPointer(["marketAssumptions", "leasingProfiles", key, "rolloverProfile"]);
    if (!Object.hasOwn(profiles, target)) {
      out.push(lintIssue("error", "rollover_profile_unknown", `rolloverProfile "${target}" is not a key of marketAssumptions.leasingProfiles. Profiles in this file: ${Object.keys(profiles).join(", ")}.`, path));
      continue;
    }
    const onward = (profiles[target] as LeasingProfile | null)?.rolloverProfile;
    if (typeof onward === "string") {
      out.push(lintIssue("error", "rollover_profile_chain", `rolloverProfile "${target}" itself names a rolloverProfile ("${onward}"). The rollover profile must be one that applies to every later rollover; remove rolloverProfile from "${target}".`, path));
    }
  }
  return out;
}

// A leasing profile that no space prices from and no profile rolls into
// changes no number. Usually that is a mistake: the field test that led to
// rolloverProfile had a general rollover profile sitting unused while the
// lease-up profile priced every expiry.
function unusedProfileIssues(d: OreFile, profiles: Record<string, unknown> | null): LintProblem[] {
  if (profiles == null) return [];
  const keys = Object.keys(profiles);
  if (keys.length < 2) return [];
  const used = new Set<string>();
  const spaces = [
    ...(Array.isArray(d.rentRoll?.leases) ? d.rentRoll.leases : []),
    ...(Array.isArray(d.rentRoll?.vacantSuites) ? d.rentRoll.vacantSuites : []),
  ];
  for (const sp of spaces) {
    if (sp == null || typeof sp !== "object") continue;
    const st = (sp as { spaceType?: unknown }).spaceType;
    const prems = (sp as { premises?: unknown }).premises;
    let matchedPremises = false;
    if (Array.isArray(prems)) {
      for (const p of prems) {
        if (p != null && typeof p === "object" && typeof (p as { spaceType?: unknown }).spaceType === "string") {
          const pst = (p as { spaceType: string }).spaceType;
          if (Object.hasOwn(profiles, pst)) used.add(pst);
          matchedPremises = true;
        }
      }
    }
    if (typeof st === "string") {
      if (Object.hasOwn(profiles, st)) used.add(st);
    } else if (!matchedPremises) {
      used.add(keys[0]!); // no spaceType: the first profile
    }
  }
  for (const k of [...used]) {
    const target = (profiles[k] as LeasingProfile | null)?.rolloverProfile;
    if (typeof target === "string") used.add(target);
  }
  return keys.filter((k) => !used.has(k)).map((k) => lintIssue(
    "warning",
    "leasing_profile_unused",
    `Leasing profile "${k}" is not used: no lease or vacant suite has spaceType "${k}", and no profile in use names it as its rolloverProfile.`,
    jsonPointer(["marketAssumptions", "leasingProfiles", k]),
  ));
}

function spaceTypeIssue(spaceType: string, profiles: Record<string, unknown> | null, path: string): LintProblem | null {
  if (profiles == null) {
    return lintIssue("warning", "space_type_without_profiles", `Space type "${spaceType}" cannot be matched: the file has no marketAssumptions.leasingProfiles, so it is descriptive only.`, path);
  }
  if (Object.hasOwn(profiles, spaceType)) return null;
  return lintIssue("error", "space_type_unknown", `Space type "${spaceType}" is not a key of marketAssumptions.leasingProfiles. Profiles in this file: ${Object.keys(profiles).join(", ") || "(none)"}.`, path);
}
