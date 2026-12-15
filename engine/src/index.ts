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
  DirectCap, Dcf, Debt, RentUnit, ExpenseItem, UnitType, OtherIncome,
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

/** Compound growth factor from analysis start to month m (annual compounding on anniversaries). */
function growthFactor(curve: GrowthCurve | undefined, m: number): number {
  if (curve == null) return 1;
  let f = 1;
  for (let y = 1; y <= Math.floor(m / 12); y++) f *= 1 + rateForYear(curve, y) / 100;
  return f;
}

const round0 = (x: number) => Math.round(x);
const round2 = (x: number) => Math.round(x * 100) / 100;

function sum(a: number[], from: number, to: number): number {
  let s = 0;
  for (let i = Math.max(0, from); i < Math.min(a.length, to); i++) s += a[i]!;
  return s;
}

// What the engine does not yet model for each property type beyond industrial.
// A type with no entry is fully covered. The format carries all of these; this
// table is how a file is told, in its own warnings, what was left out.
const UNIT_BASED_TYPES = new Set(["multifamily", "student_housing", "senior_housing", "manufactured_housing", "self_storage"]);
const UNIT_BASED_GAP = "units are computed one lease at a time here; loss to lease, concessions and per-unit metrics need rentRoll.unitMix[].";
const OFFICE_GAP = "load factors (rentable vs usable area), and expense gross-up to occupancy are not modeled yet.";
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

// ----------------------------------------------------------- unit mix rules

/** Affordable and rent-controlled unit types keep their in-place rent; they never burn off to market. */
function isRestricted(u: UnitType): boolean {
  return u.rentRestriction === "affordable" || u.rentRestriction === "rent_controlled";
}

/** A restricted type with no occupied units, or no in-place rent, has no rent to hold. */
function hasNoHeldRent(u: UnitType): boolean {
  return isRestricted(u) && !(u.occupiedUnits > 0 && u.inPlaceRentPerUnitPerMonth > 0);
}

/** Monthly amount by which a unit type sits below market at analysis start. Zero when there is no rent to hold. */
function belowMarketRent(u: UnitType): number {
  return hasNoHeldRent(u) || u.leaseUp ? 0 : u.unitCount * Math.max(0, u.marketRentPerUnitPerMonth - u.inPlaceRentPerUnitPerMonth);
}

/** Units reached by month x at a fixed pace from start month k, capped: min(cap, perMonth * max(0, x - k + 1)). */
function rampUnits(x: number, k: number, perMonth: number, cap: number): number {
  return Math.min(cap, perMonth * Math.max(0, x - k + 1));
}

interface UnitProgram { loss: number; prem: number; cost: number }

/**
 * Stated lease-up and renovation schedules for month m, in dollars. g is the market rent growth factor.
 * loss: rent not collected (unleased units and lease-up free months; renovated units while offline).
 * prem: rent premium on renovated units back in service. cost: renovation spend started this month (not grown).
 * Only what the file states: no absorption or renovation pace is ever assumed.
 */
function unitProgramAt(unitMix: UnitType[], start: string, m: number, g: number): UnitProgram {
  const out: UnitProgram = { loss: 0, prem: 0, cost: 0 };
  for (const u of unitMix) {
    const rent = u.marketRentPerUnitPerMonth * g;
    const lu = u.leaseUp;
    if (lu) {
      const k = monthIndex(lu.startDate, start);
      const target = (u.unitCount * (lu.stabilizedOccupancyPercent ?? 100)) / 100;
      out.loss += rent * (target - rampUnits(m - (lu.concessionMonths ?? 0), k, lu.unitsPerMonth, target));
    }
    const rn = u.renovation;
    if (rn) {
      const k = monthIndex(rn.startDate, start);
      const total = Math.min(rn.totalUnits, u.unitCount); // never renovate units the type does not have
      const started = rampUnits(m, k, rn.unitsPerMonth, total);
      const returned = rampUnits(m - rn.downtimeMonths, k, rn.unitsPerMonth, total);
      out.loss += rent * (started - returned);
      out.prem += rent * ((rn.rentPremiumPercent ?? 0) / 100) * returned;
      out.cost += (started - rampUnits(m - 1, k, rn.unitsPerMonth, total)) * (rn.costPerUnit ?? 0);
    }
  }
  return out;
}

/** Monthly rent at analysis start by which restricted units sit below market. */
function restrictedRentGap(unitMix: UnitType[]): number {
  let gap = 0;
  for (const u of unitMix) if (isRestricted(u)) gap += belowMarketRent(u);
  return gap;
}

// ----------------------------------------------------------- space streams
//
// Each space (a lease's premises or a vacant suite) produces monthly arrays:
//   sched   — expected base rent, unabated, for occupied (expected) months
//   free    — expected abated rent (free rent value)
//   pot     — potential base rent if fully occupied (vacancy base)
//   occSF   — expected occupied SF
//   recovNNN— expected SF recovering pro-rata (NNN/NN structures)
//   recovMG — direct recovery dollars (MG base-year / expense-stop leases)
//   ti, lc  — leasing costs (split)

interface Streams {
  sched: number[]; free: number[]; pot: number[]; occSF: number[];
  recovNNN: number[]; recovMG: number[]; ti: number[]; lc: number[];
}

function emptyStreams(h: number): Streams {
  const z = () => new Array<number>(h).fill(0);
  return { sched: z(), free: z(), pot: z(), occSF: z(), recovNNN: z(), recovMG: z(), ti: z(), lc: z() };
}

function addInto(dst: Streams, src: Streams, weight: number, h: number) {
  for (const k of Object.keys(dst) as (keyof Streams)[]) {
    for (let m = 0; m < h; m++) dst[k][m]! += weight * src[k][m]!;
  }
}

interface EngineCtx {
  deal: OreFile;
  start: string;
  buildingSF: number;
  horizon: number;
  warnings: Warnings;
  cpiAnnualPercent: number | null;
  taxOverride?: { expenseId: string; baseAnnual: number };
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
  const sf = deal.property.physical.buildingSF;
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

function marketRate(profile: LeasingProfile, sf: number, m: number, ctx: EngineCtx): number {
  const base = monthlyTotal(profile.marketRent.amount, profile.marketRent.unit, sf);
  return base * growthFactor(ctx.deal.marketAssumptions?.growth.marketRent, m);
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
  const spaces: { sf: number; spaceType?: string }[] = [
    ...(ctx.deal.rentRoll.leases ?? []).map((l) => ({ sf: l.leasedSF, spaceType: l.spaceType })),
    ...(ctx.deal.rentRoll.vacantSuites ?? []).map((v) => ({ sf: v.sf, spaceType: v.spaceType })),
  ];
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
function rolloverStreams(t: number, sf: number, profile: LeasingProfile, ctx: EngineCtx, memo: RolloverMemo): Streams {
  let byMonth = memo.get(profile);
  if (!byMonth) memo.set(profile, (byMonth = new Map()));
  const cached = byMonth.get(t);
  if (cached) return cached;
  const h = ctx.horizon;
  const out = emptyStreams(h);
  byMonth.set(t, out); // set before recursing (cycles impossible: t strictly increases)
  if (t >= h) return out;
  const next = rolloverProfileOf(ctx, profile);

  const p = (profile.renewalProbabilityPercent ?? 0) / 100;
  const T = profile.termMonths;
  const D = profile.downtimeMonths ?? 0;
  const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";
  if ((profile.reimbursementStructure ?? "nnn") === "mg") {
    ctx.warnings.add("market_mg_simplified", "MG leasing profile: first-calendar-year base year means near-zero recoveries early in each market lease; engine models zero recoveries for market MG leases.");
  }

  // renewal branch (weight p)
  if (p > 0) {
    const br = emptyStreams(h);
    const rate0 = ((profile.renewalRentPercentOfMarket ?? 100) / 100) * marketRate(profile, sf, t, ctx);
    const Fr = profile.renewal?.freeRentMonths ?? 0;
    leaseSegment(br, t, T, rate0, Fr, nnn, sf, profile.escalation, ctx);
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
      leaseSegment(bn, s, T, rate0, Fn, nnn, sf, profile.escalation, ctx);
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
 * Only options with a *stated* rent (fixed / percent_of_market) differ from the
 * generic market rollover; a "market" option is the generic case and stays on the
 * profile path. The renewal rent is capped at market — a rational tenant will not
 * renew above market, so an out-of-the-money option is ignored, and an in-the-money
 * (below-market) option correctly lowers the renewal-branch rent.
 */
interface RenewalOverride { leaseId: string; rate0: number; termMonths: number; isFixed: boolean; belowMarket: boolean; }

function resolveRenewalOption(lease: Lease, profile: LeasingProfile, expiry: number, ctx: EngineCtx): RenewalOverride | null {
  const opt = (lease.options ?? []).find((o) => o.type === "renewal") as
    | { type: string; rentBasis?: string; fixedRent?: number; percentOfMarket?: number; renewalTermMonths?: number; renewalCount?: number }
    | undefined;
  if (!opt) return null;
  const basis = opt.rentBasis ?? "market";
  if (basis === "market") return null;
  const market = marketRate(profile, lease.leasedSF, expiry, ctx);
  let optRent: number;
  if (basis === "fixed") {
    if (opt.fixedRent == null) return null;
    optRent = monthlyTotal(opt.fixedRent, lease.baseRent.unit, lease.leasedSF);
  } else if (basis === "percent_of_market") {
    if (opt.percentOfMarket == null) return null;
    optRent = (opt.percentOfMarket / 100) * market;
  } else {
    return null;
  }
  if ((opt.renewalCount ?? 1) > 1) {
    ctx.warnings.add("renewal_option_multiple", `Lease ${lease.leaseId}: renewal option has renewalCount > 1; the engine applies the option terms to the first renewal only, then reverts to market.`, "ropt-mult:" + lease.leaseId);
  }
  return {
    leaseId: lease.leaseId,
    rate0: Math.min(optRent, market),
    termMonths: opt.renewalTermMonths ?? profile.termMonths,
    isFixed: basis === "fixed",
    belowMarket: optRent < market - 1e-6,
  };
}

/**
 * Rollover at a lease's own expiry when it holds a stated-rent renewal option.
 * Same two-branch blend as rolloverStreams, but the renewal branch uses the
 * contractual option rent and term. Not memoized — the option is one-shot at this
 * expiry; subsequent rollovers recurse into the generic (memoized) market path.
 */
function rolloverWithRenewalOption(t: number, sf: number, profile: LeasingProfile, ctx: EngineCtx, memo: RolloverMemo, ov: RenewalOverride): Streams {
  const h = ctx.horizon;
  const out = emptyStreams(h);
  if (t >= h) return out;
  const next = rolloverProfileOf(ctx, profile);
  const p = (profile.renewalProbabilityPercent ?? 0) / 100;
  const T = profile.termMonths;
  const D = profile.downtimeMonths ?? 0;
  const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";

  // renewal branch (weight p): tenant exercises the option — its rent and term
  if (p > 0) {
    const br = emptyStreams(h);
    const esc = ov.isFixed ? undefined : profile.escalation; // a fixed option holds flat over its term
    const Fr = profile.renewal?.freeRentMonths ?? 0;
    leaseSegment(br, t, ov.termMonths, ov.rate0, Fr, nnn, sf, esc, ctx);
    br.ti[t]! += (profile.renewal?.tiPerSF ?? 0) * sf;
    br.lc[t]! += ((profile.renewal?.lcPercentOfRent ?? 0) / 100) * termRentTotal(ov.rate0, esc, ov.termMonths, ctx);
    addInto(br, rolloverStreams(t + ov.termMonths, sf, next, ctx, memo), 1, h);
    addInto(out, br, p, h);
  }
  // new-tenant branch (weight 1-p): tenant declines — market re-let (unchanged)
  if (p < 1) {
    const bn = emptyStreams(h);
    for (let m = t; m < Math.min(t + D, h); m++) bn.pot[m]! += marketRate(profile, sf, m, ctx);
    const s = t + D;
    const rate0 = marketRate(profile, sf, Math.min(s, h - 1), ctx);
    const Fn = profile.newTenant?.freeRentMonths ?? 0;
    leaseSegment(bn, s, T, rate0, Fn, nnn, sf, profile.escalation, ctx);
    if (s < h) {
      bn.ti[s]! += (profile.newTenant?.tiPerSF ?? 0) * sf;
      bn.lc[s]! += ((profile.newTenant?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, T, ctx);
    }
    addInto(bn, rolloverStreams(s + T, sf, next, ctx, memo), 1, h);
    addInto(out, bn, 1 - p, h);
  }
  if (ov.belowMarket && p < 1) {
    ctx.warnings.add("renewal_option_below_market", `Lease ${ov.leaseId}: renewal option is below projected market at expiry; the renewal branch is modeled at the option rent, but renewal probability is the market profile's ${Math.round(p * 100)}% — a rational tenant is likelier to exercise an in-the-money option, so raise renewalProbabilityPercent to reflect it.`, "ropt-bm:" + ov.leaseId);
  }
  return out;
}

/** One occupied lease segment: rent with escalations, free rent at start, occupancy, NNN recovery share. */
function leaseSegment(dst: Streams, start: number, term: number, rate0: number, freeMonths: number, nnn: boolean, sf: number, esc: Escalation | undefined, ctx: EngineCtx) {
  for (let m = Math.max(0, start); m < Math.min(start + term, ctx.horizon); m++) {
    const t = m - start;
    let rate = rate0 * escalationFactor(esc, t, ctx);
    if (esc?.type === "fixed_amount") rate = rate0; // per-SF fixed-amount steps for market leases not modeled; warn once
    dst.pot[m]! += rate;
    dst.occSF[m]! += sf;
    if (nnn) dst.recovNNN[m]! += sf;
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
  let rate = monthlyTotal(step.amount, lease.baseRent.unit, lease.leasedSF);
  const esc = lease.escalation;
  const last = sched[sched.length - 1]!;
  const lastStart = monthIndex(last.startDate, ctx.start);
  if (esc && esc.type !== "none" && lastStart <= m) {
    const base = monthlyTotal(last.amount, lease.baseRent.unit, lease.leasedSF);
    const monthsSince = m - lastStart;
    if (esc.type === "fixed_amount") {
      const k = Math.floor(monthsSince / (esc.frequencyMonths ?? 12));
      rate = base + monthlyTotal(esc.amount ?? 0, lease.baseRent.unit, lease.leasedSF) * k;
    } else {
      rate = base * escalationFactor(esc, monthsSince, ctx);
    }
  }
  return rate;
}

function abatement(lease: Lease, m: number, ctx: EngineCtx): { rentFactor: number; abatesReimb: boolean } {
  let factor = 1;
  let abatesReimb = false;
  for (const fr of lease.freeRent ?? []) {
    if (monthIndex(fr.startDate, ctx.start) <= m && m <= monthIndex(fr.endDate, ctx.start)) {
      const pct = (fr.percentAbated ?? 100) / 100;
      factor *= 1 - pct;
      if (fr.abatesReimbursements) abatesReimb = true;
    }
  }
  return { rentFactor: factor, abatesReimb };
}

// --------------------------------------------------------------- expenses

interface ExpenseMonth {
  aboveFixed: number;          // above-the-line non-mgmt expenses (all)
  recoverableFixed: number;    // recoverable subset (non-mgmt)
  recoverableControllable: number; // recoverable subset that is controllable (cap-eligible)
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
// rentRoll.otherIncome[]: income that is not lease rent (laundry, parking,
// storage, fees, pass-throughs). Each line is an annual or monthly amount that
// grows once a year on the analysis anniversary, like expenses, and stops after
// the month containing endsOn. It adds no SF and never rolls over. A line that
// is subject to general vacancy (the default) joins the base the general
// vacancy percent is applied to; a line that is not skips that deduction. Credit
// loss applies to both kinds. A percent fee is charged on other income on the base
// it names (egr: after allowances; scheduled_total: before them; scheduled_rent:
// never), but tenants do not reimburse a fee on it, so a recoverable fee is solved
// on lease revenue alone.

// A per-unit line is the amount times a unit count: every unit (property
// unitCount, else the unit mix total), or the occupied units of the unit mix,
// or one unit type of either; takeRatePercent is the share that pays.
function otherIncomeBase(deal: OreFile, line: OtherIncome): number {
  const u = line.amountUnit;
  const perMonth = u.endsWith("_per_month");
  if (u === "total_per_month" || u === "total_per_year") return perMonth ? line.amount : line.amount / 12;
  const mix = deal.rentRoll.unitMix ?? [];
  const types = line.unitTypeId != null ? mix.filter((t) => t.unitTypeId === line.unitTypeId) : mix;
  let count: number;
  if (u.startsWith("per_occupied")) count = types.reduce((a, t) => a + t.occupiedUnits, 0);
  else if (line.unitTypeId != null) count = types.reduce((a, t) => a + t.unitCount, 0);
  else count = effectiveUnitCount(deal) ?? 0;
  const v = line.amount * count * (line.takeRatePercent ?? 100) / 100;
  return perMonth ? v : v / 12;
}

function otherIncomeAt(deal: OreFile, start: string, m: number): { subject: number; exempt: number } {
  const out = { subject: 0, exempt: 0 };
  for (const line of deal.rentRoll.otherIncome ?? []) {
    if (line.endsOn != null && m > monthIndex(line.endsOn, start)) continue;
    const base = otherIncomeBase(deal, line);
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

function expensesAt(ctx: EngineCtx, m: number, excludeIds?: string[]): ExpenseMonth {
  const out: ExpenseMonth = { aboveFixed: 0, recoverableFixed: 0, recoverableControllable: 0, belowLine: 0, mgmtPct: 0, pct: { egr: 0, rent: 0, total: 0 }, pctRec: { egr: 0, rent: 0, total: 0 } };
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
    const monthly = (annual / 12) * growthFactor(curve, m);
    if (item.belowTheLine) out.belowLine += monthly;
    else {
      out.aboveFixed += monthly;
      if (item.recoverable) {
        out.recoverableFixed += monthly;
        if (isControllable(item)) out.recoverableControllable += monthly;
      }
    }
  }
  return out;
}

/** Recoverable fixed expenses for a single lease's recovery base (handles per-lease exclusions). */
function leaseRecovBase(ctx: EngineCtx, m: number, lease: Lease): number {
  return expensesAt(ctx, m, lease.reimbursement.excludedExpenses).recoverableFixed;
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
  const base = cap.baseYearControllableAmount ?? expensesAt(ctx, 0, excl).recoverableControllable * 12;
  const actual = (y: number) => expensesAt(ctx, (y - 1) * 12, excl).recoverableControllable * 12;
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
  belowLine: number[]; ti: number[]; lc: number[]; cashFlow: number[];
  contractVsMarket: number[];
}

export function buildModel(deal: OreFile, horizon: number, warnings: Warnings): MonthlyModel {
  const start = deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate;
  const reassess = resolveTaxReassessment(deal);
  const ctx: EngineCtx = {
    deal, start,
    buildingSF: deal.property.physical.buildingSF,
    horizon,
    warnings,
    cpiAnnualPercent: deal.marketAssumptions?.growth.cpi != null
      ? rateForYear(deal.marketAssumptions.growth.cpi, 1) : null,
    taxOverride: reassess?.reassessAcq ? { expenseId: reassess.expenseId, baseAnnual: reassess.baseAnnual } : undefined,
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
  const contractVsMarket = new Array<number>(horizon).fill(0);

  // --- in-place leases (or market terms throughout, if fee simple)
  for (const lease of deal.rentRoll.leases ?? []) {
    const profile = profileFor(ctx, lease.spaceType);
    const memo: RolloverMemo = new Map();
    if (feeSimple) {
      if (profile) addInto(total, rolloverStreams(0, lease.leasedSF, profile, ctx, memo), 1, horizon);
      continue;
    }
    const expiry = monthIndex(lease.expirationDate, ctx.start) + 1; // active through expiration month
    const c0 = Math.max(0, monthIndex(lease.commencementDate, ctx.start)); // signed-not-yet-commenced: nothing before commencement
    const share = (lease.reimbursement.proRataSharePercent ?? (lease.leasedSF / ctx.buildingSF) * 100) / 100;
    const structure = lease.reimbursement.structure;

    // MG / expense-stop base
    let mgBaseMonthly: number | null = null;
    if (structure === "mg") {
      const r = lease.reimbursement;
      if (r.expenseStopPerSF != null) {
        mgBaseMonthly = (r.expenseStopPerSF * lease.leasedSF) / 12 / share; // stop stated per tenant SF; convert to building-level base
        warnings.add("mg_stop_applied", `Lease ${lease.leaseId}: expense-stop recovery computed (share of recoverable expenses above $${r.expenseStopPerSF}/SF/yr).`, "stop:" + lease.leaseId);
      } else if (r.baseYearExpenseAmount != null) {
        // exact base-year expenses provided — no deflation estimate, no warning
        mgBaseMonthly = r.baseYearExpenseAmount / 12;
      } else if (r.baseYear != null) {
        const yearsBack = yearOf(ctx.start) - r.baseYear;
        const g = rateForYear(deal.marketAssumptions?.growth.expenses ?? 0, 1);
        const recovNow = expensesAt(ctx, 0, r.excludedExpenses).recoverableFixed;
        mgBaseMonthly = recovNow / Math.pow(1 + g / 100, Math.max(0, yearsBack));
        warnings.add("mg_base_year_estimated", `Lease ${lease.leaseId}: ${r.baseYear} base-year expenses estimated by deflating current recoverable expenses at ${g}%/yr; provide the actual base-year amount via reimbursement.baseYearExpenseAmount for precision.`, "mgest:" + lease.leaseId);
      } else {
        warnings.add("mg_no_base", `Lease ${lease.leaseId}: MG lease has neither baseYear nor expenseStopPerSF; zero recoveries modeled.`, "mgnb:" + lease.leaseId);
      }
    }
    // admin/management fee markup the lease lets the landlord add to recoveries
    const adminMarkup = 1 + (lease.reimbursement.adminFeePercent ?? 0) / 100;

    // controllable-expense cap: ceilings on the recoverable controllable expenses (NNN/NN)
    const cap = lease.reimbursement.expenseCap;
    const capCeil = cap && (structure === "nnn" || structure === "nn")
      ? capCeilingsAnnual(ctx, lease, Math.ceil(horizon / 12)) : null;
    if (cap && capCeil) {
      ctx.warnings.add("expense_cap_applied", `Lease ${lease.leaseId}: ${cap.capPercent}% ${cap.basis ?? "cumulative_compounded"} cap applied to recoverable controllable expenses (taxes/insurance/utilities uncapped).`, "cap:" + lease.leaseId);
    }

    for (let m = c0; m < Math.min(expiry, horizon); m++) {
      const rate = contractRate(lease, m, ctx);
      const ab = abatement(lease, m, ctx);
      total.pot[m]! += rate;
      total.occSF[m]! += lease.leasedSF;
      total.sched[m]! += rate * ab.rentFactor;
      total.free[m]! += rate * (1 - ab.rentFactor);
      const reimbursing = !(ab.abatesReimb && ab.rentFactor < 1);
      if ((structure === "nnn" || structure === "nn") && reimbursing) {
        // Base recovery: an exclusion list forces the direct-dollar path (the
        // aggregate SF-fraction path can't carry it); otherwise stay aggregate so
        // the recoverable-management-fee gross-up still reaches this lease.
        if (lease.reimbursement.excludedExpenses?.length) {
          mgRecov[m]! += share * leaseRecovBase(ctx, m, lease);
        } else {
          total.recovNNN[m]! += lease.leasedSF * (share / (lease.leasedSF / ctx.buildingSF)); // normalized SF honoring stated share
        }
        // Admin/management-fee markup on recoverable expenses — additional income
        // the landlord adds on top, taken as direct dollars over the base.
        if (adminMarkup !== 1) mgRecov[m]! += share * leaseRecovBase(ctx, m, lease) * (adminMarkup - 1);
        // Controllable-expense cap: subtract the capped-out controllable excess
        // (kept on the aggregate path above so the lease still recovers its mgmt fee).
        if (capCeil) {
          const ceilingMonthly = capCeil[Math.min(Math.floor(m / 12), capCeil.length - 1)]! / 12;
          const controllableMonthly = expensesAt(ctx, m, lease.reimbursement.excludedExpenses).recoverableControllable;
          const excess = Math.max(0, controllableMonthly - ceilingMonthly);
          if (excess > 0) mgRecov[m]! -= share * excess * adminMarkup;
        }
      }
      if (structure === "mg" && mgBaseMonthly != null && reimbursing) {
        const recovNow = leaseRecovBase(ctx, m, lease);
        mgRecov[m]! += Math.max(0, share * (recovNow - mgBaseMonthly * growthFactor(0, m))) * adminMarkup;
      }
      // Gross: tenant pays gross rent, landlord absorbs operating expenses — no
      // reimbursement (an intentional $0 recovery, not a missing case).
      if (profile) contractVsMarket[m]! += rate - marketRate(profile, lease.leasedSF, m, ctx);
    }

    // unfunded in-place TI/LC obligations
    const tiAmt = lease.tenantImprovements
      ? (lease.tenantImprovements.totalAmount ?? (lease.tenantImprovements.amountPerSF ?? 0) * lease.leasedSF) : 0;
    if (tiAmt > 0) {
      const fm = lease.tenantImprovements!.fundingDate ? Math.max(0, monthIndex(lease.tenantImprovements!.fundingDate, ctx.start)) : Math.max(1, c0);
      if (fm < horizon) total.ti[fm]! += tiAmt;
    }
    const lcObj = lease.leasingCommissions;
    if (lcObj) {
      let lcAmt = lcObj.totalAmount ?? (lcObj.amountPerSF != null ? lcObj.amountPerSF * lease.leasedSF : 0);
      if (lcObj.percentOfTotalRent != null) {
        let totRent = 0;
        for (let m = c0; m < expiry; m++) totRent += contractRate(lease, m, ctx);
        lcAmt = (lcObj.percentOfTotalRent / 100) * totRent;
      }
      const fm = lcObj.fundingDate ? Math.max(0, monthIndex(lcObj.fundingDate, ctx.start)) : Math.max(1, c0);
      if (lcAmt > 0 && fm < horizon) total.lc[fm]! += lcAmt;
    }

    // rollover after expiry — honor a stated-rent renewal option at this lease's expiry
    if (!feeSimple && expiry < horizon) {
      if (profile) {
        const ov = resolveRenewalOption(lease, profile, expiry, ctx);
        const streams = ov
          ? rolloverWithRenewalOption(expiry, lease.leasedSF, profile, ctx, memo, ov)
          : rolloverStreams(expiry, lease.leasedSF, profile, ctx, memo);
        addInto(total, streams, 1, horizon);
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
    for (let m = 0; m < Math.min(D, horizon); m++) bn.pot[m]! += marketRate(profile, suite.sf, m, ctx);
    const s = D;
    const rate0 = marketRate(profile, suite.sf, Math.min(s, horizon - 1), ctx);
    leaseSegment(bn, s, profile.termMonths, rate0, profile.newTenant?.freeRentMonths ?? 0, nnn, suite.sf, profile.escalation, ctx);
    if (s < horizon) {
      bn.ti[s]! += (profile.newTenant?.tiPerSF ?? 0) * suite.sf;
      bn.lc[s]! += ((profile.newTenant?.lcPercentOfRent ?? 0) / 100) * termRentTotal(rate0, profile.escalation, profile.termMonths, ctx);
    }
    addInto(bn, rolloverStreams(s + profile.termMonths, suite.sf, rolloverProfileOf(ctx, profile), ctx, memo), 1, horizon);
    addInto(total, bn, 1, horizon);
  }

  // --- unit mix stream (parallel to lease streams; additive for mixed-use)
  const umDeduct = new Array<number>(horizon).fill(0);
  const umPot = new Array<number>(horizon).fill(0);
  const umRent = new Array<number>(horizon).fill(0); // unit rent in the model before allowances: the general-vacancy base
  const umTurnCost = new Array<number>(horizon).fill(0);
  const unitMix = deal.rentRoll.unitMix ?? [];
  if (unitMix.length > 0) {
    let totalUnits = 0, umMarketRent0 = 0, umGap0 = 0, restrictedUnits = 0, unheldUnits = 0, occupiedUnits = 0, physUnits = 0;
    const restrictedGap0 = restrictedRentGap(unitMix);
    for (const u of unitMix) {
      totalUnits += u.unitCount;
      occupiedUnits += u.occupiedUnits;
      if (!u.leaseUp) physUnits += u.unitCount; // a type in lease-up is vacant by design: its schedule carries the loss
      umMarketRent0 += u.unitCount * u.marketRentPerUnitPerMonth;
      if (hasNoHeldRent(u)) unheldUnits += u.unitCount;
      else if (isRestricted(u)) restrictedUnits += u.unitCount;
      else if (!feeSimple) umGap0 += belowMarketRent(u);
    }
    if (restrictedUnits > 0) {
      warnings.add("unit_mix_rent_restricted", `${restrictedUnits} affordable or rent-controlled units are held at in-place rent (never above market), grown at the market rent growth rate; they do not burn off to market. Turnover, vacancy decontrol, legal rent caps and restriction expiry are not modeled.`);
    }
    if (unheldUnits > 0) {
      warnings.add("unit_mix_restricted_no_rent", `${unheldUnits} affordable or rent-controlled units belong to unit types with no occupied units or no in-place rent, so there is no rent to hold: they are priced at market rent. State the regulated rent in marketRentPerUnitPerMonth, or check the file.`);
    }
    for (const u of unitMix) {
      if (u.renovation && u.renovation.totalUnits > u.unitCount) {
        warnings.add("unit_mix_renovation_capped", `${u.unitTypeId}: renovation.totalUnits (${u.renovation.totalUnits}) is above the type's unitCount (${u.unitCount}); only ${u.unitCount} units are renovated and charged.`);
      }
    }
    const vacancy = unitVacancyUncovered(physUnits, occupiedUnits, deal.marketAssumptions?.generalVacancyPercent ?? 0);
    if (vacancy) warnings.add("unit_mix_vacancy_uncovered", vacancy);
    const uma = deal.marketAssumptions?.unitMixAssumptions;
    const burnOff = uma?.lossToLeaseBurnOffMonths ?? 12;
    const concessionsPct = (uma?.concessionsPercent ?? 0) / 100;
    const nonRevPct = (uma?.nonRevenueUnitsPercent ?? 0) / 100;
    const turnoverPct = (uma?.annualTurnoverPercent ?? 0) / 100;
    const turnCostPerUnit = uma?.turnCostPerUnit ?? 0;
    for (let m = 0; m < horizon; m++) {
      const g = growthFactor(deal.marketAssumptions?.growth.marketRent, m);
      const prog = unitProgramAt(unitMix, start, m, g);
      const gpr = umMarketRent0 * g + prog.prem;
      const ltl = burnOff > 0 && m < burnOff ? umGap0 * (1 - m / burnOff) : 0;
      // percentage allowances are never charged on rent a restricted unit cannot earn, nor on
      // rent already lost to lease-up or to units offline for renovation
      const held = gpr - restrictedGap0 * g;
      const base = held - prog.loss;
      const deduct = ltl + restrictedGap0 * g + prog.loss + base * (concessionsPct + nonRevPct);
      umPot[m] = gpr;
      umRent[m] = base - ltl;
      total.pot[m]! += gpr;
      total.sched[m]! += gpr - deduct;
      total.ti[m]! += prog.cost;
      umDeduct[m] = deduct;
      umTurnCost[m] = ((totalUnits * turnoverPct) / 12) * turnCostPerUnit * growthFactor(deal.marketAssumptions?.growth.expenses, m);
    }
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
    ti: total.ti, lc: total.lc, cashFlow: new Array(horizon).fill(0),
    contractVsMarket,
  };

  for (let m = 0; m < horizon; m++) {
    const e = expensesAt(ctx, m);
    const recovFrac = Math.min(1, total.recovNNN[m]! / ctx.buildingSF);
    // Percent fees are charged on a stated base, and a recoverable fee is itself recovered
    // from tenants, so recoveries (Rc) and the fee depend on each other. Closed form:
    //   R = scheduled rent, G = R + Rc (gross revenue before allowances),
    //   g, c = general-vacancy and credit-loss rates, ev = explicit vacancy (downtime + abated rent),
    //   gvLoss = g*(POT' + Rc) - ev  (active branch; else g*unit-mix rent),   cl = c*(G - gvLoss)
  //     POT' = lease potential rent + unit-mix rent in the model (after loss to lease and restricted rent)
    //   N (EGR after both allowances) = (1-c)*(G - gvLoss) = a + b*Rc, with
    //     active branch: K = g*POT' - ev, a = (1-c)*(R - K), b = (1-c)*(1-g)
    //     inactive (K = g*unit-mix rent): a = (1-c)*(R - K),  b = (1-c)
    //   Fee = pE*N + pR*R + pT*(R + Rc)        (pE: egr, pR: scheduled_rent, pT: scheduled_total)
    //   Recovered fee uses the recoverable subsets (pEr, pRr, pTr), scaled by the recovery
    //   fraction rf, on top of fixed recoveries Rfix:
    //     Rc = Rfix + rf*(pEr*(a + b*Rc) + pRr*R + pTr*(R + Rc))
    //     Rc * (1 - rf*(pEr*b + pTr)) = Rfix + rf*(pEr*a + (pRr + pTr)*R)
    //   The branch is taken when its own solution has gvLoss >= 0 (the max() is continuous).
    // A fee is never negative: the egr part is charged on max(0, N), since N can go below zero
    // when the general-vacancy allowance exceeds a month's revenue (e.g. a fully abated month).
    // The recovered fee then carries pEr*max(0, N), so Rc is the fixed point of max(f1, f2),
    // f1 with pEr and f2 without; both are increasing with slope < 1, so that fixed point is
    // the larger of their two fixed points.
    const rentCollected = total.sched[m]!;
    const fixedRecov = recovFrac * e.recoverableFixed + mgRecov[m]!;
    // explicit vacancy = lease downtime plus abated (free) rent: potential rent already not collected.
    // Netting is a lease-space rule. Unit-mix loss to lease, concessions and non-revenue units are
    // separate deductions, and the unit-mix rent in the model carries the full general-vacancy rate.
    const explicitVacancy = total.pot[m]! - total.sched[m]! - umDeduct[m]!;
    const umVac = gvPct * umRent[m]!;
    const solveRc = (K: number, w: number, pEr: number): number => {
      const a = (1 - clPct) * (rentCollected - K);
      const b = (1 - clPct) * w;
      const den = 1 - recovFrac * (pEr * b + e.pctRec.total);
      const num = fixedRecov + recovFrac * (pEr * a + (e.pctRec.rent + e.pctRec.total) * rentCollected);
      return num / (den <= 0 ? 1 : den);
    };
    const solveBranches = (pEr: number): number => {
      const rc = solveRc(gvPct * (total.pot[m]! - umPot[m]!) + umVac - explicitVacancy, 1 - gvPct, pEr);
      return gvPct * (total.pot[m]! - umPot[m]! + rc) - explicitVacancy < 0 ? solveRc(umVac, 1, pEr) : rc;
    };
    const recoveries = Math.max(solveBranches(e.pctRec.egr), solveBranches(0));
    // Other income (S subject to general vacancy, X exempt) sits outside the recovery solve above:
    // tenants do not reimburse a fee on it, so the recoverable fee is solved on lease revenue alone.
    // The fee itself is charged on the full revenue: pE on max(0, N), pT on R + Rc + S + X.
    const oi = otherIncomeAt(deal, start, m);
    const egr = rentCollected + recoveries + oi.subject + oi.exempt;
    // general vacancy: max(0, gv% * lease potential gross (and recoveries, and S) - lease vacancy already modeled), plus gv% of unit-mix rent
    const gvLoss = umVac + Math.max(0, gvPct * (total.pot[m]! - umPot[m]! + recoveries + oi.subject) - explicitVacancy);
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
    model.cashFlow[m] = noi - below - total.ti[m]! - total.lc[m]!;
  }
  return model;
}

// -------------------------------------------------------------- valuation

function stabilizedAnnualNOI(deal: OreFile, atMonth: number, warnings: Warnings): number | null {
  const unitMix = deal.rentRoll.unitMix ?? [];
  const profiles = deal.marketAssumptions?.leasingProfiles ?? {};
  const key = Object.keys(profiles)[0];
  if (unitMix.length === 0) {
    if (!key) return null;
    const reassess = resolveTaxReassessment(deal);
    const ctx: EngineCtx = {
      deal, start: deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate,
      buildingSF: deal.property.physical.buildingSF, horizon: atMonth + 1, warnings,
      cpiAnnualPercent: null,
      taxOverride: reassess?.reassessAcq ? { expenseId: reassess.expenseId, baseAnnual: reassess.baseAnnual } : undefined,
    };
    const profile = profiles[key]!;
    const rentM = blendedMarketMonthlyRent(ctx, atMonth) ?? marketRate(profile, ctx.buildingSF, atMonth, ctx);
    const e = expensesAt(ctx, atMonth);
    const nnn = (profile.reimbursementStructure ?? "nnn") === "nnn" || (profile.reimbursementStructure ?? "nnn") === "nn";
    const recovFrac = nnn ? 1 : 0;
    // Same fee bases as the monthly model. G = rent + recoveries before allowances; the allowance
    // here is the monthly model's: credit loss is taken on revenue after general vacancy, so
    // N = G*(1-g)*(1-c). There is no explicit vacancy to de-duplicate (the stabilized suite is fully
    // let at market, so potential = scheduled), hence the general-vacancy allowance is exactly g*G.
    // Fee = pE*N + pR*rent + pT*G, and the recoverable subset is recovered (when NNN):
    // G = rent + fixed + F_rec, with, writing k = (1-g)*(1-c),
    //   F_rec = (pEr*k + pTr)*G + pRr*rent
    //   G*(1 - (pEr*k + pTr)) = rent*(1 + pRr) + fixed
    // Other income is added after the recovery solve (tenants do not reimburse a fee on it): with
    // S subject to general vacancy and X exempt, N = (Gl + S)*(1-g)*(1-c) + X*(1-c) and the
    // total-base fee is charged on G = Gl + S + X, where Gl is the lease-only gross solved below.
    const gvPct = (deal.marketAssumptions?.generalVacancyPercent ?? 0) / 100;
    const clPct = (deal.marketAssumptions?.creditLossPercent ?? 0) / 100;
    const gv = 1 - (1 - gvPct) * (1 - clPct);
    const den = 1 - recovFrac * (e.pctRec.egr * (1 - gv) + e.pctRec.total);
    const egrLease = (rentM * (1 + recovFrac * e.pctRec.rent) + recovFrac * e.recoverableFixed) / (den <= 0 ? 1 : den);
    const oi = otherIncomeAt(deal, ctx.start, atMonth);
    const egr = egrLease + oi.subject + oi.exempt;
    const netRev = (egrLease + oi.subject) * (1 - gv) + oi.exempt * (1 - clPct);
    const fee = e.pct.egr * netRev + e.pct.rent * rentM + e.pct.total * egr;
    return (netRev - e.aboveFixed - fee) * 12;
  }

  // Unit-mix (or mixed-use) stabilized NOI at market: zero loss to lease,
  // market rent grown to atMonth, concessions/non-revenue applied to unit mix,
  // lease spaces priced at their own leasing profiles. Restricted units stay at in-place rent,
  // and the percentage allowances are taken on that held rent.
  const reassess = resolveTaxReassessment(deal);
  const ctx: EngineCtx = {
    deal, start: deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate,
    buildingSF: deal.property.physical.buildingSF, horizon: atMonth + 1, warnings,
    cpiAnnualPercent: null,
    taxOverride: reassess?.reassessAcq ? { expenseId: reassess.expenseId, baseAnnual: reassess.baseAnnual } : undefined,
  };
  let umMarketRent0 = 0;
  for (const u of unitMix) umMarketRent0 += u.unitCount * u.marketRentPerUnitPerMonth;
  // Stabilized: lease-up and offline time are over, so only the premium on renovated units back in service counts.
  const umGPR = umMarketRent0 * growthFactor(deal.marketAssumptions?.growth.marketRent, atMonth)
    + unitProgramAt(unitMix, ctx.start, atMonth, growthFactor(deal.marketAssumptions?.growth.marketRent, atMonth)).prem;
  const uma = deal.marketAssumptions?.unitMixAssumptions;
  const concessionsPct = (uma?.concessionsPercent ?? 0) / 100;
  const nonRevPct = (uma?.nonRevenueUnitsPercent ?? 0) / 100;
  const restrictedGap = restrictedRentGap(unitMix) * growthFactor(deal.marketAssumptions?.growth.marketRent, atMonth);
  const umHeldRent = umGPR - restrictedGap;
  const umNetRent = umHeldRent * (1 - concessionsPct - nonRevPct);

  let leaseMarketRent = 0;
  let leaseRecovSF = 0;
  if (key) {
    const spaces: { sf: number; spaceType?: string }[] = [
      ...(deal.rentRoll.leases ?? []).map((l) => ({ sf: l.leasedSF, spaceType: l.spaceType })),
      ...(deal.rentRoll.vacantSuites ?? []).map((v) => ({ sf: v.sf, spaceType: v.spaceType })),
    ];
    for (const s of spaces) {
      const p = profileFor(ctx, s.spaceType);
      if (!p) continue;
      leaseMarketRent += marketRate(p, s.sf, atMonth, ctx);
      const st = p.reimbursementStructure ?? "nnn";
      if (st === "nnn" || st === "nn") leaseRecovSF += s.sf;
    }
  }
  const e = expensesAt(ctx, atMonth);
  const gvPct = (deal.marketAssumptions?.generalVacancyPercent ?? 0) / 100;
  const clPct = (deal.marketAssumptions?.creditLossPercent ?? 0) / 100;
  const recovFrac = Math.min(1, leaseRecovSF / ctx.buildingSF);
  const rentM = leaseMarketRent + umNetRent;
  // Same fee bases as the monthly model, with one difference from the lease-only case above:
  // the potential gross (POT = lease market rent + unit-mix rent with restricted units held) is larger than
  // scheduled rent (R) by the unit-mix concessions and non-revenue allowance. There is no explicit
  // vacancy (downtime) at stabilization, so the general-vacancy allowance is g*(POT + Rc) and
  //   N = (1-c)*(R + Rc - g*(POT + Rc)) = a + b*Rc, a = (1-c)*(R - g*POT), b = (1-c)*(1-g).
  // Fee = pE*N + pR*R + pT*(R + Rc); the recoverable subset is recovered on top of fixed recoveries:
  //   Rc * (1 - rf*(pEr*b + pTr)) = rf*Rfix + rf*(pEr*a + (pRr + pTr)*R)
  const pot = leaseMarketRent + umHeldRent;
  const a = (1 - clPct) * (rentM - gvPct * pot);
  const b = (1 - clPct) * (1 - gvPct);
  const den = 1 - recovFrac * (e.pctRec.egr * b + e.pctRec.total);
  const recoveries = (recovFrac * e.recoverableFixed + recovFrac * (e.pctRec.egr * a + (e.pctRec.rent + e.pctRec.total) * rentM)) / (den <= 0 ? 1 : den);
  const egrNet = a + b * recoveries;
  // Other income is added after the recovery solve (tenants do not reimburse a fee on it): with S subject to
  // general vacancy and X exempt, N gains (1-c)*((1-g)*S + X) and the total-base fee is charged on R + Rc + S + X.
  const oi = otherIncomeAt(deal, ctx.start, atMonth);
  const netRev = egrNet + (1 - clPct) * ((1 - gvPct) * oi.subject + oi.exempt);
  const fee = e.pct.egr * netRev + e.pct.rent * rentM + e.pct.total * (rentM + recoveries + oi.subject + oi.exempt);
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
  const sf = deal.property.physical.buildingSF;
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
      lost += (model.pot[m]! - model.sched[m]! - model.free[m]! - model.umDeduct[m]!) * df(m);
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
      if (!on || Math.abs(amt) < 0.005) continue;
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
  const sf = deal.property.physical.buildingSF;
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
      let sellerTax = 0;
      for (let m = from; m < from + 12; m++) sellerTax += (effBase / 12) * growthFactor(curve, m);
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

export interface DebtSchedule {
  loanAmount: number; netProceeds: number; fundingMonth: number;
  service: number[]; balance: number[]; // by month index
  year1DebtService: number | null; dscrYear1: number | null;
}

export function buildDebt(deal: OreFile, model: MonthlyModel, H: number, warnings: Warnings): DebtSchedule | null {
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
  };
}

// --------------------------------------------------------------- returns

function irrAnnual(cashflows: number[]): number | null {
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

export interface ReturnsResult {
  unlevered: { irrPercent: number | null; npvAtDiscountRate: number | null; equityMultiple: number | null; totalProfit: number | null } | null;
  levered: { irrPercent: number | null; equityMultiple: number | null; initialEquity: number; totalProfit: number | null } | null;
}

export function computeReturns(deal: OreFile, model: MonthlyModel, dcfRes: DcfResult | null, debt: DebtSchedule | null): ReturnsResult {
  const v = deal.valuation;
  if (!v?.purchasePrice || !dcfRes) return { unlevered: null, levered: null };
  const H = dcfRes.holdMonths;
  const totalCost = v.purchasePrice * (1 + (v.acquisitionCostsPercent ?? 0) / 100);

  const cfU: number[] = [-totalCost];
  for (let m = 0; m < H; m++) cfU.push(model.cashFlow[m]!);
  cfU[H] = cfU[H]! + dcfRes.terminalNet;
  const distributionsU = cfU.slice(1).reduce((s, x) => s + x, 0);
  const unlevered = {
    irrPercent: irrAnnual(cfU),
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
      irrPercent: irrAnnual(cfL),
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
  const fixedGross = tv.method === "exit_price_psf" ? tv.exitPricePerSF! * deal.property.physical.buildingSF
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
  expenseRecoveries: number; otherIncome: number; generalVacancy: number; creditLoss: number;
  effectiveGrossRevenue: number; operatingExpenses: number; managementFee: number;
  noi: number; belowTheLine: number; tiCosts: number; lcCosts: number; cashFlow: number;
}

export function annualTable(model: MonthlyModel, H: number): AnnualRow[] {
  const rows: AnnualRow[] = [];
  for (let y = 0; y * 12 < H; y++) {
    const a = y * 12, b = Math.min(H, a + 12);
    rows.push({
      year: y + 1, months: b - a,
      scheduledBaseRent: round0(sum(model.sched, a, b)),
      freeRent: round0(-sum(model.free, a, b)),
      absorptionVacancy: round0(-(sum(model.pot, a, b) - sum(model.sched, a, b) - sum(model.free, a, b) - sum(model.umDeduct, a, b))),
      expenseRecoveries: round0(sum(model.recoveries, a, b)),
      otherIncome: round0(sum(model.otherIncome, a, b)),
      generalVacancy: round0(-sum(model.generalVacancyLoss, a, b)),
      creditLoss: round0(-sum(model.creditLoss, a, b)),
      effectiveGrossRevenue: round0(sum(model.egr, a, b)),
      operatingExpenses: round0(-sum(model.opexFixed, a, b)),
      managementFee: round0(-sum(model.mgmtFee, a, b)),
      noi: round0(sum(model.noi, a, b)),
      belowTheLine: round0(-sum(model.belowLine, a, b)),
      tiCosts: round0(-sum(model.ti, a, b)),
      lcCosts: round0(-sum(model.lc, a, b)),
      cashFlow: round0(sum(model.cashFlow, a, b)),
    });
  }
  return rows;
}

// Yield on cost per year: that year's NOI ÷ total cost to date, where cost =
// price × (1 + acquisition costs %) + TI + LC through the end of that year.
// Below-the-line items are recurring reserves (the format has no one-time
// capital yet), so they stay out. Market: stabilizedAnnualNOI at the year's
// first month (year 1 ties to direct cap's stabilized_at_market basis).
// A partial final year has no full-year actual NOI, so its actual yield is null.
export type AnnualRowWithYield = AnnualRow & { yieldOnCostPercent: number | null; marketYieldOnCostPercent: number | null };

export function withYieldOnCost(deal: OreFile, model: MonthlyModel, rows: AnnualRow[], warnings: Warnings): AnnualRowWithYield[] {
  const v = deal.valuation;
  return rows.map((row) => {
    if (!v?.purchasePrice) return { ...row, yieldOnCostPercent: null, marketYieldOnCostPercent: null };
    const a = (row.year - 1) * 12, b = a + row.months;
    const cost = v.purchasePrice * (1 + (v.acquisitionCostsPercent ?? 0) / 100) + sum(model.ti, 0, b) + sum(model.lc, 0, b);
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
    const sf = lease.leasedSF;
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

// ------------------------------------------------------------- computeAll

export interface UnitMetrics {
  totalUnits: number;
  occupiedUnits: number;
  occupancyByUnitsPercent: number;
  inPlaceRentPerUnit: number | null;
  marketRentPerUnit: number | null;
  lossToLeasePercent: number;
  dcfValuePerUnit: number | null;
  directCapValuePerUnit: number | null;
  purchasePricePerUnit: number | null;
  expenseRatioPercent: number | null;
}

export function computeAll(deal: OreFile) {
  const warnings = new Warnings();
  const start = deal.valuation?.analysisStartDate ?? deal.rentRoll.asOfDate;
  const sf = deal.property.physical.buildingSF;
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
  for (const l of deal.rentRoll.leases ?? []) occupiedSF += l.leasedSF;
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
  if (!allUnitsHaveSF) {
    warnings.add("unit_mix_sf_missing", "A unit type has no averageUnitSF: occupied and vacant SF exclude unit-mix space they cannot measure, and in-place rent per SF is not reported. For a unit-mix-only file, occupancyPercent is by unit count.");
  }
  if ((!hasUnitMix || allUnitsHaveSF) && Math.abs(occupiedSF + vacantSF - sf) > sf * 0.005) {
    warnings.add("sf_mismatch", `Leased SF (${occupiedSF}) + vacant SF (${vacantSF}) != building SF (${sf}).`);
  }

  // in-place rent at month 0
  const ctx0: EngineCtx = { deal, start, buildingSF: sf, horizon: 1, warnings, cpiAnnualPercent: null };
  let inPlaceMonthly = 0;
  for (const lease of deal.rentRoll.leases ?? []) inPlaceMonthly += contractRate(lease, 0, ctx0);
  let umTotalUnits = 0, umOccupiedUnits = 0, umInPlaceMonthly = 0, umMarketMonthly = 0, umGap0Raw = 0;
  for (const u of unitMix) {
    umTotalUnits += u.unitCount;
    umOccupiedUnits += u.occupiedUnits;
    umInPlaceMonthly += u.occupiedUnits * (u.inPlaceRentPerUnitPerMonth ?? 0);
    umMarketMonthly += u.unitCount * u.marketRentPerUnitPerMonth;
    umGap0Raw += belowMarketRent(u);
  }
  inPlaceMonthly += umInPlaceMonthly;
  const waInPlace = allUnitsHaveSF && occupiedSF > 0 ? inPlaceMonthly / occupiedSF : null;
  const unitsOnly = !allUnitsHaveSF && !(deal.rentRoll.leases?.length) && !(deal.rentRoll.vacantSuites?.length);

  let blended: number | null;
  if (!hasUnitMix) {
    blended = blendedMarketMonthlyRent({ ...ctx0, horizon: 1 }, 0);
  } else {
    let leaseMkt0 = 0;
    const profiles = deal.marketAssumptions?.leasingProfiles ?? {};
    if (Object.keys(profiles).length > 0) {
      const spaces: { sf: number; spaceType?: string }[] = [
        ...(deal.rentRoll.leases ?? []).map((l) => ({ sf: l.leasedSF, spaceType: l.spaceType })),
        ...(deal.rentRoll.vacantSuites ?? []).map((v) => ({ sf: v.sf, spaceType: v.spaceType })),
      ];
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
  const debt = buildDebt(deal, model, H, warnings);
  const returns = computeReturns(deal, model, dcf, debt);
  const sensitivity = computeSensitivity(deal, model, warnings);

  let concludedValue: number | null = deal.valuation?.reconciliation?.concludedValue ?? null;
  let concludedSource: string | null = concludedValue != null ? "reconciliation (producer-stated)" : null;
  if (concludedValue == null) {
    const pm = deal.valuation?.reconciliation?.primaryMethod;
    const pick = pm === "direct_cap" ? directCap : pm === "dcf" ? dcf : (dcf ?? directCap);
    if (pick) {
      concludedValue = pick.indicatedValue;
      concludedSource = `computed (${pick === dcf ? "dcf" : "direct_cap"}, engine)`;
    }
  }

  const stabNOI = stabilizedAnnualNOI(deal, 0, warnings);
  const annual = withYieldOnCost(deal, model, annualTable(model, H), warnings);

  let unitMetrics: UnitMetrics | undefined;
  if (hasUnitMix) {
    const price = deal.valuation?.purchasePrice;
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
      purchasePricePerUnit: price != null && umTotalUnits > 0 ? round0(price / umTotalUnits) : null,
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
      occupancyPercent: round2((unitsOnly ? umOccupiedUnits / umTotalUnits : occupiedSF / sf) * 100),
    },
    leaseMetrics: computeLeaseMetrics(deal, start, ctx0),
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
    },
    noi: {
      year1NOI: round0(sum(model.noi, 0, 12)),
      stabilizedAtMarketNOI: stabNOI != null ? round0(stabNOI) : null,
    },
    noiBridgeYear1: annualTable(model, 12)[0]!,
    cashFlows: { annual },
    directCap, dcf, debt: debt ? {
      loanAmount: debt.loanAmount, netProceeds: debt.netProceeds,
      year1DebtService: debt.year1DebtService, dscrYear1: debt.dscrYear1,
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
  // A unit type without averageUnitSF cannot be measured in SF, so SF occupancy would understate
  // the portfolio. One deal reports its own figure; several report none.
  const unmeasured = per.some((p) => (p.deal.rentRoll.unitMix ?? []).some((u) => u.averageUnitSF == null));
  const occupancyPercent = unmeasured
    ? (per.length === 1 ? per[0]!.out.occupancy.occupancyPercent : null)
    : (buildingSF > 0 ? round2((occupiedSF / buildingSF) * 100) : null);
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
    "egr", "opexFixed", "mgmtFee", "noi", "belowLine", "ti", "lc", "cashFlow", "contractVsMarket",
  ] as const;
  const combined = Object.fromEntries(modelKeys.map((k) => [k, new Array<number>(maxH).fill(0)])) as unknown as MonthlyModel;

  // ---- portfolio returns (deals with purchasePrice + computable DCF)
  const cfU = new Array<number>(maxH + 1).fill(0);
  const cfL = new Array<number>(maxH + 1).fill(0);
  let costSum = 0, equitySum = 0, anyDebt = false;
  const includedDeals: string[] = [];
  const excludedDeals: string[] = [];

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
      const debt = buildDebt(p.deal, model, H, wLocal);
      const net = debt?.netProceeds ?? 0;
      if (debt) anyDebt = true;
      equitySum += cost - net;
      cfL[0]! -= cost - net;
      for (let m = 0; m < H; m++) cfL[m + 1]! += model.cashFlow[m]! - (debt ? debt.service[m]! : 0);
      cfL[H]! += dcfRes.terminalNet - (debt ? (debt.balance[H - 1] ?? 0) : 0);
      includedDeals.push(p.label);
    } else {
      excludedDeals.push(p.label);
    }
  });
  if (excludedDeals.length && includedDeals.length) {
    warnings.add("returns_partial", `Portfolio returns include ${includedDeals.length} of ${per.length} deals; excluded (no purchase price or DCF): ${excludedDeals.join(", ")}.`);
  }
  const distU = cfU.slice(1).reduce((s, x) => s + x, 0);
  const distL = cfL.slice(1).reduce((s, x) => s + x, 0);
  const returns = includedDeals.length === 0 ? null : {
    unlevered: {
      irrPercent: irrAnnual(cfU),
      equityMultiple: costSum > 0 ? round2(distU / costSum) : null,
      totalProfit: round0(cfU.reduce((s, x) => s + x, 0)),
      initialInvestment: round0(costSum),
    },
    levered: anyDebt ? {
      irrPercent: irrAnnual(cfL),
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
      const ctx: EngineCtx = { deal: p.deal, start, buildingSF: p.deal.property.physical.buildingSF, horizon: expiryMonth + 1, warnings: new Warnings(), cpiAnnualPercent: null };
      const expiringRent = contractRate(lease, expiryMonth, ctx) * 12;
      const year = yearOf(lease.expirationDate);
      const e = expir.get(year) ?? { sf: 0, rent: 0 };
      e.sf += lease.leasedSF;
      e.rent += expiringRent;
      expir.set(year, e);

      const inPlaceRent = contractRate(lease, 0, ctx) * 12;
      const t = tenants.get(lease.tenant.name) ?? { sf: 0, annualRent: 0, earliestExpiration: lease.expirationDate, deals: new Set<string>() };
      t.sf += lease.leasedSF;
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
      occupancyPercent,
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
    cashFlows: { annual: annualTable(combined, maxH) },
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

const RENEWAL_ONLY_FIELDS = ["renewalTermMonths", "renewalCount", "rentBasis", "fixedRent", "percentOfMarket"] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function jsonPointer(segments: (string | number)[]): string {
  const enc = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");
  return "/" + segments.map((s) => enc(String(s))).join("/");
}

function lintIssue(severity: LintProblem["severity"], code: string, message: string, path?: string): LintProblem {
  const problem: LintProblem = { severity, code, message };
  if (path !== undefined) problem.path = path;
  return problem;
}

// Whole-mix rules: the two unit counts agree, the deductions leave some rent,
// and general vacancy covers the units vacant today.
function unitMixIssues(d: OreFile, unitMix: UnitType[]): LintProblem[] {
  const out: LintProblem[] = [];
  let units = 0, occupied = 0, physical = 0;
  for (const u of unitMix) {
    if (typeof u?.unitCount !== "number" || typeof u.occupiedUnits !== "number") return out;
    units += u.unitCount;
    occupied += u.occupiedUnits;
    if (!u.leaseUp) physical += u.unitCount; // a type in lease-up is vacant by design
  }
  const phys = d.property?.physical?.unitCount;
  if (typeof phys === "number" && phys !== units) {
    out.push(lintIssue("warning", "unit_count_mismatch", `property.physical.unitCount (${phys}) differs from the unit mix total (${units}). Per-unit expenses use unitCount; unit metrics use the unit mix.`, "/property/physical/unitCount"));
  }
  const uma = d.marketAssumptions?.unitMixAssumptions;
  const gv = d.marketAssumptions?.generalVacancyPercent ?? 0;
  const taken = (uma?.concessionsPercent ?? 0) + (uma?.nonRevenueUnitsPercent ?? 0) + gv;
  if (taken > 100) {
    out.push(lintIssue("error", "unit_mix_deductions_exceed_rent", `concessionsPercent + nonRevenueUnitsPercent + generalVacancyPercent is ${taken}% of gross potential rent; together they cannot exceed 100%.`, "/marketAssumptions/unitMixAssumptions"));
  }
  const vacancy = physical > 0 && occupied <= physical ? unitVacancyUncovered(physical, occupied, gv) : null;
  if (vacancy) out.push(lintIssue("warning", "unit_mix_vacancy_uncovered", vacancy, "/rentRoll/unitMix"));
  return out;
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

/** Message when general vacancy does not cover the units vacant at asOfDate; null when it does. */
function unitVacancyUncovered(totalUnits: number, occupiedUnits: number, gvPercent: number): string | null {
  const vacant = totalUnits - occupiedUnits;
  if (vacant <= 0) return null;
  const physical = (vacant / totalUnits) * 100;
  if (gvPercent >= physical - 1e-9) return null;
  return `${vacant} of ${totalUnits} units are vacant (physical vacancy ${Math.round(physical * 100) / 100}%), but marketAssumptions.generalVacancyPercent is ${Math.round(gvPercent * 100) / 100}%. Vacant units are not leased up in the model: they are assumed to earn rent, and only generalVacancyPercent deducts vacancy.`;
}

function leasingProfilesOf(deal: OreFile): Record<string, unknown> | null {
  const profiles = deal.marketAssumptions?.leasingProfiles;
  if (profiles == null || typeof profiles !== "object" || Array.isArray(profiles)) return null;
  return profiles as Record<string, unknown>;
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
  if (!d.formatVersion) problems.push(lintIssue("error", "missing", "formatVersion is required.", "/formatVersion"));
  else if (!/^0\.1\.\d+$/.test(d.formatVersion)) problems.push(lintIssue("error", "version", `formatVersion ${d.formatVersion} is not 0.1.x.`, "/formatVersion"));
  if (!d.property) problems.push(lintIssue("error", "missing", "property module is required.", "/property"));
  else if (!d.property.physical?.buildingSF) problems.push(lintIssue("error", "missing", "property.physical.buildingSF is required.", "/property/physical/buildingSF"));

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
      if (typeof l.spaceType === "string") {
        const issue = spaceTypeIssue(l.spaceType, profiles, jsonPointer(["rentRoll", "leases", i, "spaceType"]));
        if (issue) problems.push(issue);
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
        if (suite == null || typeof suite !== "object" || typeof suite.spaceType !== "string") return;
        const issue = spaceTypeIssue(suite.spaceType, profiles, jsonPointer(["rentRoll", "vacantSuites", i, "spaceType"]));
        if (issue) problems.push(issue);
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
        const at = (...p: (string | number)[]) => jsonPointer(["rentRoll", "unitMix", i, ...p]);
        const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(v);
        const count = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min;
        const lu = u.leaseUp, rn = u.renovation;
        const restricted = u.rentRestriction === "affordable" || u.rentRestriction === "rent_controlled";
        if (lu && rn) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] has both leaseUp and renovation; a unit type takes one schedule.`, at("renovation")));
        if ((lu || rn) && restricted) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] is rent restricted, so it cannot carry a lease-up or renovation schedule (restricted units are held at in-place rent).`, at(lu ? "leaseUp" : "renovation")));
        if (lu) {
          if (!isDate(lu.startDate)) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].leaseUp.startDate must be YYYY-MM or YYYY-MM-DD.`, at("leaseUp", "startDate")));
          if (!count(lu.unitsPerMonth, 1)) problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].leaseUp.unitsPerMonth must be a whole number of units, at least 1.`, at("leaseUp", "unitsPerMonth")));
          if (lu.concessionMonths != null && !count(lu.concessionMonths, 0)) problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].leaseUp.concessionMonths must be a whole number of months (0 or more).`, at("leaseUp", "concessionMonths")));
          const sp = lu.stabilizedOccupancyPercent;
          if (sp != null && !(typeof sp === "number" && sp > 0 && sp <= 100)) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].leaseUp.stabilizedOccupancyPercent must be above 0 and at most 100.`, at("leaseUp", "stabilizedOccupancyPercent")));
          if (typeof u.occupiedUnits === "number" && u.occupiedUnits > 0) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] is in lease-up, so occupiedUnits must be 0; units already occupied belong in another unit type.`, at("occupiedUnits")));
        }
        if (rn) {
          if (!isDate(rn.startDate)) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].renovation.startDate must be YYYY-MM or YYYY-MM-DD.`, at("renovation", "startDate")));
          if (!count(rn.unitsPerMonth, 1)) problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.unitsPerMonth must be a whole number of units, at least 1.`, at("renovation", "unitsPerMonth")));
          if (!count(rn.totalUnits, 1)) problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.totalUnits must be a whole number of units, at least 1.`, at("renovation", "totalUnits")));
          else if (typeof u.unitCount === "number" && rn.totalUnits > u.unitCount) problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].renovation.totalUnits (${rn.totalUnits}) exceeds unitCount (${u.unitCount}).`, at("renovation", "totalUnits")));
          if (!count(rn.downtimeMonths, 0)) problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.downtimeMonths must be a whole number of months (0 or more); a fraction is not modeled.`, at("renovation", "downtimeMonths")));
        }
      });
      problems.push(...unitMixIssues(d, unitMix));
    }
  }

  const items = d.expenses?.items;
  if (Array.isArray(items)) {
    const seenExpenseIds = new Map<string, string>();
    const effUnits = effectiveUnitCount(d);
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

  problems.push(...rolloverProfileIssues(profiles));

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
  { path: ["rentRoll", "leases", "*", "options", "*", "type"], values: ["renewal", "termination", "purchase", "expansion", "right_of_first_refusal", "right_of_first_offer"], schema: "rentRoll.schema.json#/$defs/leaseOption/properties/type" },
  { path: ["rentRoll", "leases", "*", "options", "*", "rentBasis"], values: ["market", "fixed", "percent_of_market"], schema: "rentRoll.schema.json#/$defs/leaseOption/properties/rentBasis" },
  { path: ["rentRoll", "unitMix", "*", "rentRestriction"], values: ["market", "affordable", "rent_controlled", "other"], schema: "rentRoll.schema.json#/$defs/unitType/properties/rentRestriction" },
  { path: ["rentRoll", "otherIncome", "*", "category"], values: ["laundry", "parking", "storage", "fee", "pass_through", "other"], schema: "rentRoll.schema.json#/$defs/otherIncome/properties/category" },
  { path: ["rentRoll", "otherIncome", "*", "amountUnit"], values: ["total_per_year", "total_per_month", "per_unit_per_year", "per_unit_per_month", "per_occupied_unit_per_year", "per_occupied_unit_per_month"], schema: "rentRoll.schema.json#/$defs/otherIncome/properties/amountUnit" },
  { path: ["expenses", "items", "*", "category"], values: ["real_estate_taxes", "insurance", "cam", "repairs_maintenance", "utilities", "payroll", "marketing", "turnover", "management_fee", "administrative", "reserves", "other"], schema: "expenses.schema.json#/$defs/expenseItem/properties/category" },
  { path: ["expenses", "items", "*", "amountUnit"], values: ["total_per_year", "per_sf_per_year", "per_unit_per_year", "percent_of_egr"], schema: "expenses.schema.json#/$defs/expenseItem/properties/amountUnit" },
  { path: ["expenses", "items", "*", "percentOf"], values: ["egr", "scheduled_rent", "scheduled_total"], schema: "expenses.schema.json#/$defs/expenseItem/properties/percentOf" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "marketRent", "unit"], values: ["per_sf_per_month", "per_sf_per_year"], schema: "marketAssumptions.schema.json#/$defs/leasingProfile/properties/marketRent/properties/unit" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "escalation", "type"], values: ["fixed_percent", "fixed_amount", "cpi", "none"], schema: "rentRoll.schema.json#/$defs/escalation/properties/type" },
  { path: ["marketAssumptions", "leasingProfiles", "{}", "reimbursementStructure"], values: ["nnn", "nn", "mg", "gross"], schema: "marketAssumptions.schema.json#/$defs/leasingProfile/properties/reimbursementStructure" },
  { path: ["valuation", "dcf", "discountTiming"], values: ["monthly", "annual"], schema: "valuation.schema.json#/$defs/dcf/properties/discountTiming" },
  { path: ["valuation", "dcf", "periodConvention"], values: ["end", "mid"], schema: "valuation.schema.json#/$defs/dcf/properties/periodConvention" },
  { path: ["valuation", "dcf", "terminalValue", "method"], values: ["direct_cap", "exit_price_psf", "fixed_value", "grown_purchase_price"], schema: "valuation.schema.json#/$defs/terminalValue/properties/method" },
  { path: ["valuation", "dcf", "terminalValue", "noiBasis"], values: ["forward_year", "trailing_year", "stabilized_at_market"], schema: "valuation.schema.json#/$defs/terminalValue/properties/noiBasis" },
  { path: ["valuation", "directCap", "noiBasis"], values: ["year1", "in_place", "stabilized_at_market", "trailing12", "custom"], schema: "valuation.schema.json#/$defs/directCap/properties/noiBasis" },
  { path: ["valuation", "directCap", "adjustments", "*", "type"], values: ["deduction", "addition"], schema: "valuation.schema.json#/$defs/directCap/properties/adjustments/items/properties/type" },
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
  const lines = d.rentRoll?.otherIncome;
  if (!Array.isArray(lines)) return out;
  const start = d.valuation?.analysisStartDate ?? d.rentRoll.asOfDate;
  lines.forEach((line, i) => {
    if (line == null || typeof line !== "object") return;
    if (typeof line.amount === "number" && line.amount <= 0) {
      out.push(lintIssue(
        line.amount < 0 ? "error" : "warning",
        "other_income_amount",
        line.amount < 0
          ? `otherIncome[${i}] amount ${line.amount} is negative. Income is stated as a positive amount; put a cost in expenses.`
          : `otherIncome[${i}] amount is zero, so the line adds nothing. Remove it or state the amount.`,
        jsonPointer(["rentRoll", "otherIncome", i, "amount"]),
      ));
    }
    if (typeof line.endsOn === "string" && ISO_DATE.test(line.endsOn) && typeof start === "string" && ISO_DATE.test(start) && line.endsOn.slice(0, 7) < start.slice(0, 7)) {
      out.push(lintIssue(
        "warning",
        "other_income_ended",
        `otherIncome[${i}] endsOn ${line.endsOn} is before the analysis start ${start}, so the line contributes nothing. Remove it or correct the date.`,
        jsonPointer(["rentRoll", "otherIncome", i, "endsOn"]),
      ));
    }
    const unit = typeof line.amountUnit === "string" ? line.amountUnit : "";
    const perUnit = unit.startsWith("per_unit_") || unit.startsWith("per_occupied_unit_");
    const mix = Array.isArray(d.rentRoll.unitMix) ? d.rentRoll.unitMix : [];
    const at = (f: string) => jsonPointer(["rentRoll", "otherIncome", i, f]);
    if (!perUnit && (line.unitTypeId != null || line.takeRatePercent != null)) {
      out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] sets ${line.unitTypeId != null ? "unitTypeId" : "takeRatePercent"} with amountUnit "${unit}". They apply to a per-unit amountUnit only; use per_unit_per_month or drop the field.`, at(line.unitTypeId != null ? "unitTypeId" : "takeRatePercent")));
    }
    if (typeof line.takeRatePercent === "number" && (line.takeRatePercent < 0 || line.takeRatePercent > 100)) {
      out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] takeRatePercent ${line.takeRatePercent} is outside 0 to 100. State the share of units that pay as a percent.`, at("takeRatePercent")));
    }
    if (perUnit) {
      if (typeof line.unitTypeId === "string" && !mix.some((t) => t?.unitTypeId === line.unitTypeId)) {
        out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] unitTypeId "${line.unitTypeId}" matches no rentRoll.unitMix[] unit type.`, at("unitTypeId")));
      } else if (unit.startsWith("per_occupied_unit_") && mix.length === 0) {
        out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] is per occupied unit but the file has no rentRoll.unitMix[], so there is no occupied unit count. Add the unit mix or state a total.`, at("amountUnit")));
      } else if (unit.startsWith("per_unit_") && line.unitTypeId == null && effectiveUnitCount(d) == null) {
        out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] is per unit but the file has no unit count. Set property.physical.unitCount or add rentRoll.unitMix[], or state a total.`, at("amountUnit")));
      }
      if (unit.startsWith("per_occupied_unit_") && line.subjectToGeneralVacancy !== false) {
        out.push(lintIssue("warning", "other_income_occupied_vacancy", `otherIncome[${i}] counts occupied units only, and general vacancy also applies to it, so vacancy is taken twice. Set subjectToGeneralVacancy to false, or state the line per unit.`, at("subjectToGeneralVacancy")));
      }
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
    if (typeof st === "string") {
      if (Object.hasOwn(profiles, st)) used.add(st);
    } else used.add(keys[0]!); // no spaceType: the first profile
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
