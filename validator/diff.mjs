// ORE semantic & value-weighted diff engine.
// Pure ESM, zero external dependencies. Compares two .ore deal objects by
// stable domain identity keys (instead of array index) and optionally
// attributes NOI, valuation, and return deltas to each changed logical group
// via ceteris-paribus runs of the reference engine.

import { computeAll } from "../engine/dist/index.js";

/** Version tag carried by every diffDeals() result. */
export const DIFF_SCHEMA = "ore.diff/1";

/** Plain string order (UTF-16 code units): independent of locale, so output is byte-stable. */
function cmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deep copy with object keys sorted, so embedded before/after values do not
 * depend on the order a file happened to write its keys. The one exception is
 * a `leasingProfiles` object (when keepOrder is set for the value itself, or
 * met as a member): the engine falls back to its first profile, so its key
 * order carries meaning and is kept.
 */
function canon(v, keepOrder = false) {
  if (Array.isArray(v)) return v.map((x) => canon(x));
  if (isPlainObject(v)) {
    const keys = keepOrder ? Object.keys(v) : Object.keys(v).sort(cmp);
    const out = {};
    for (const k of keys) {
      // defineProperty, not assignment: out["__proto__"] = x would set the prototype and drop the member.
      if (v[k] !== undefined) {
        Object.defineProperty(out, k, { value: canon(v[k], k === "leasingProfiles"), enumerable: true, writable: true, configurable: true });
      }
    }
    return out;
  }
  return structuredClone(v);
}

// ---------- identity key extraction for domain arrays ----------

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * Return a stable identity key extractor for known ORE domain arrays,
 * or null if the array should be compared by positional index.
 */
function keyExtractorForPath(path) {
  if (path === "rentRoll.leases") {
    return (item) => item?.leaseId ?? item?.suite ?? null;
  }
  if (path === "rentRoll.vacantSuites") {
    return (item) => item?.suite ?? null;
  }
  if (path === "expenses.items") {
    return (item) => item?.expenseId ?? item?.itemId ?? item?.name ?? null;
  }
  if (path === "property.parcels") {
    return (item) => item?.apn ?? null;
  }
  if (path.endsWith(".baseRent.schedule") || path.endsWith(".rentSteps")) {
    return (item) => item?.startDate ?? null;
  }
  if (path.endsWith(".freeRent")) {
    return (item) => item?.startDate ?? null;
  }
  if (path.endsWith(".options")) {
    return (item) => {
      if (!isPlainObject(item) || item.type == null) return null;
      return [item.type, item.noticeMonths, item.earliestExerciseDate].filter((v) => v != null).join(":");
    };
  }
  // Lists of names with no meaningful order: compared as sets.
  if (path.endsWith(".reimbursement.excludedExpenses") || path === "valuation.directCap.excludeExpenseIds" || path === "valuation.methods") {
    return (item) => (typeof item === "string" ? item : null);
  }
  if (path.startsWith("marketAssumptions.growth.")) {
    return (item) => (isPlainObject(item) && item.fromYear != null ? String(item.fromYear) : null);
  }
  if (path === "valuation.directCap.adjustments") {
    return (item) => item?.name ?? null;
  }
  if (path === "valuation.salesComparison.comparables") {
    return (item) => item?.name ?? null;
  }
  if (path.endsWith(".adjustments") && path.startsWith("valuation.salesComparison.comparables")) {
    return (item) => item?.factor ?? null;
  }
  if (path === "provenance.contacts" || path === "valuation.costApproach.landValue.comparables") {
    return (item) => item?.name ?? null;
  }
  if (path === "provenance.sourceDocuments") {
    return (item) => item?.name ?? null;
  }
  return null;
}

/** Identity of an array item: its domain key, or its whole content when it has none. */
function baseKeyOf(item, keyFn) {
  const raw = keyFn(item);
  return raw != null && String(raw) !== "" ? String(raw) : JSON.stringify(canon(item));
}

/**
 * Index an array into a Map<key, item> using keyFn. Items sharing a key are
 * numbered `#2`, `#3`, ... in content order, so their order in the file does not
 * matter. A number that is already a real key (in either file: `reserved`) is
 * skipped, so no item is dropped or mistaken for another.
 */
function indexArrayByKey(arr, keyFn, reserved) {
  const byKey = new Map();
  for (const item of arr) {
    const k = baseKeyOf(item, keyFn);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(item);
  }
  const map = new Map();
  for (const [k, items] of byKey) {
    if (items.length > 1) {
      items.sort((a, b) => cmp(JSON.stringify(canon(a)), JSON.stringify(canon(b))));
    }
    let n = 1;
    items.forEach((item, i) => {
      let key = k;
      if (i > 0) {
        do key = `${k}#${++n}`;
        while (reserved.has(key));
      }
      map.set(key, item);
    });
  }
  return map;
}

/** Index both sides of a keyed array against the same set of real keys. */
function indexPair(baseArr, targetArr, keyFn) {
  const reserved = new Set([...baseArr, ...targetArr].map((item) => baseKeyOf(item, keyFn)));
  return [indexArrayByKey(baseArr, keyFn, reserved), indexArrayByKey(targetArr, keyFn, reserved)];
}

// ---------- logical grouping ----------

// Each change belongs to a group: lease:<id>, vacantSuite:<key>, expense:<id>,
// leasingProfile:<name>, or else the top-level module. The group is decided while
// walking the objects, never re-read from the path string, so ids and profile
// names may contain any character.
const ELEMENT_GROUPS = {
  "rentRoll.leases": "lease",
  "rentRoll.vacantSuites": "vacantSuite",
  "expenses.items": "expense",
};

const NO_SUITE_GROUP = "vacantSuite:(no suite id)";
const hasSuite = (item) => item?.suite != null && String(item.suite) !== "";

// ---------- recursive semantic diff ----------

function diffValues(base, target, path, out, group = null) {
  if (Object.is(base, target)) return;
  const record = (at, kind, before, after, g) => out.push({ path: at, kind, before, after, group: g ?? "root" });

  // Arrays
  if (Array.isArray(base) && Array.isArray(target)) {
    const keyFn = keyExtractorForPath(path);
    if (keyFn) {
      const [baseMap, targetMap] = indexPair(base, target, keyFn);
      const allKeys = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort(cmp);
      for (const key of allKeys) {
        const elemPath = `${path}[${key}]`;
        let elemGroup = Object.hasOwn(ELEMENT_GROUPS, path) ? `${ELEMENT_GROUPS[path]}:${key}` : group;
        if (path === "rentRoll.vacantSuites" && !hasSuite(baseMap.get(key) ?? targetMap.get(key))) elemGroup = NO_SUITE_GROUP;
        const inBase = baseMap.has(key);
        const inTarget = targetMap.has(key);
        if (inBase && !inTarget) {
          record(elemPath, "removed", canon(baseMap.get(key)), null, elemGroup);
        } else if (!inBase && inTarget) {
          record(elemPath, "added", null, canon(targetMap.get(key)), elemGroup);
        } else {
          diffValues(baseMap.get(key), targetMap.get(key), elemPath, out, elemGroup);
        }
      }
      return;
    }

    // Positional comparison for other arrays
    const maxLen = Math.max(base.length, target.length);
    for (let i = 0; i < maxLen; i++) {
      const elemPath = `${path}[${i}]`;
      if (i >= base.length) {
        record(elemPath, "added", null, canon(target[i]), group);
      } else if (i >= target.length) {
        record(elemPath, "removed", canon(base[i]), null, group);
      } else {
        diffValues(base[i], target[i], elemPath, out, group);
      }
    }
    return;
  }

  // Plain objects
  if (isPlainObject(base) && isPlainObject(target)) {
    const keys = [...new Set([...Object.keys(base), ...Object.keys(target)])].sort(cmp);
    for (const k of keys) {
      const childPath = path ? `${path}.${k}` : k;
      const childGroup = path === "marketAssumptions.leasingProfiles" ? `leasingProfile:${k}` : (group ?? k);
      const inBase = Object.prototype.hasOwnProperty.call(base, k) && base[k] !== undefined;
      const inTarget = Object.prototype.hasOwnProperty.call(target, k) && target[k] !== undefined;
      if (inBase && !inTarget) {
        record(childPath, "removed", canon(base[k], k === "leasingProfiles"), null, childGroup);
      } else if (!inBase && inTarget) {
        record(childPath, "added", null, canon(target[k], k === "leasingProfiles"), childGroup);
      } else {
        diffValues(base[k], target[k], childPath, out, childGroup);
      }
    }
    return;
  }

  // Primitives or mismatched types
  record(path, "changed", canon(base), canon(target), group);
}

// ---------- ceteris-paribus group patching ----------

function patchKeyedArrayItem(baseArr, targetArr, keyFn, targetKey) {
  const [baseIndexed, targetIndexed] = indexPair(baseArr, targetArr, keyFn);
  const match = baseIndexed.get(targetKey);
  // Keep the base file's array order; the index is grouped by key, not by position.
  const next = [];
  for (const item of baseArr) {
    if (match !== undefined && item === match) {
      if (targetIndexed.has(targetKey)) next.push(structuredClone(targetIndexed.get(targetKey)));
      // else: removed from target -> omit
    } else {
      next.push(item);
    }
  }
  if (targetIndexed.has(targetKey) && !baseIndexed.has(targetKey)) {
    const order = [...targetIndexed.keys()];
    const following = order.slice(order.indexOf(targetKey) + 1).find((k) => baseIndexed.has(k));
    const at = following === undefined ? next.length : next.indexOf(baseIndexed.get(following));
    next.splice(at, 0, structuredClone(targetIndexed.get(targetKey)));
  }
  return next;
}

/**
 * Copy `srcObj` onto `dstObj`, except the collections that have groups of their
 * own. A collection present on one side only has no such groups (the whole of it
 * is one change), so it is copied here.
 */
function syncNonReservedKeys(dstObj, srcObj, reservedKeys) {
  const reserved = new Set(reservedKeys.filter((k) => Object.hasOwn(dstObj, k) && Object.hasOwn(srcObj, k)));
  for (const k of Object.keys(dstObj)) {
    if (!reserved.has(k) && !Object.prototype.hasOwnProperty.call(srcObj, k)) {
      delete dstObj[k];
    }
  }
  for (const k of Object.keys(srcObj)) {
    if (!reserved.has(k)) {
      dstObj[k] = structuredClone(srcObj[k]);
    }
  }
}

/**
 * Apply ONLY the changes belonging to `group` from `target` onto a deep clone of `base`.
 */
export function applyGroupPatch(base, target, group) {
  const clone = structuredClone(base);

  if (group.startsWith("lease:")) {
    const id = group.slice("lease:".length);
    const keyFn = keyExtractorForPath("rentRoll.leases");
    if (!clone.rentRoll) clone.rentRoll = { leases: [] };
    clone.rentRoll.leases = patchKeyedArrayItem(
      clone.rentRoll.leases ?? [],
      target.rentRoll?.leases ?? [],
      keyFn,
      id,
    );
    return clone;
  }

  if (group === NO_SUITE_GROUP) {
    if (!clone.rentRoll) clone.rentRoll = { leases: [], vacantSuites: [] };
    const rows = clone.rentRoll.vacantSuites ?? [];
    const first = rows.findIndex((r) => !hasSuite(r));
    const next = rows.filter(hasSuite);
    next.splice(first < 0 ? next.length : first, 0, ...structuredClone((target.rentRoll?.vacantSuites ?? []).filter((r) => !hasSuite(r))));
    clone.rentRoll.vacantSuites = next;
    return clone;
  }

  if (group.startsWith("vacantSuite:")) {
    const id = group.slice("vacantSuite:".length);
    const keyFn = keyExtractorForPath("rentRoll.vacantSuites");
    if (!clone.rentRoll) clone.rentRoll = { leases: [], vacantSuites: [] };
    clone.rentRoll.vacantSuites = patchKeyedArrayItem(
      clone.rentRoll.vacantSuites ?? [],
      target.rentRoll?.vacantSuites ?? [],
      keyFn,
      id,
    );
    return clone;
  }

  if (group === "rentRoll") {
    if (!target.rentRoll) {
      delete clone.rentRoll;
    } else {
      if (!clone.rentRoll) clone.rentRoll = {};
      syncNonReservedKeys(clone.rentRoll, target.rentRoll, ["leases", "vacantSuites"]);
    }
    return clone;
  }

  if (group.startsWith("expense:")) {
    const id = group.slice("expense:".length);
    const keyFn = keyExtractorForPath("expenses.items");
    if (!clone.expenses) clone.expenses = { items: [] };
    clone.expenses.items = patchKeyedArrayItem(
      clone.expenses.items ?? [],
      target.expenses?.items ?? [],
      keyFn,
      id,
    );
    return clone;
  }

  if (group === "expenses") {
    if (!target.expenses) {
      delete clone.expenses;
    } else if (!clone.expenses) {
      clone.expenses = structuredClone(target.expenses);
    } else {
      syncNonReservedKeys(clone.expenses, target.expenses, ["items"]);
    }
    return clone;
  }

  if (group.startsWith("leasingProfile:")) {
    const key = group.slice("leasingProfile:".length);
    const targetProfiles = target.marketAssumptions?.leasingProfiles ?? {};
    if (Object.prototype.hasOwnProperty.call(targetProfiles, key)) {
      if (!clone.marketAssumptions) clone.marketAssumptions = {};
      if (!clone.marketAssumptions.leasingProfiles) clone.marketAssumptions.leasingProfiles = {};
      const profiles = clone.marketAssumptions.leasingProfiles;
      const value = structuredClone(targetProfiles[key]);
      const order = Object.keys(targetProfiles);
      const following = order.slice(order.indexOf(key) + 1).find((k) => Object.hasOwn(profiles, k));
      if (Object.hasOwn(profiles, key) || following === undefined) {
        profiles[key] = value;
      } else {
        const entries = Object.entries(profiles);
        entries.splice(entries.findIndex(([k]) => k === following), 0, [key, value]);
        clone.marketAssumptions.leasingProfiles = Object.fromEntries(entries);
      }
    } else if (clone.marketAssumptions?.leasingProfiles) {
      delete clone.marketAssumptions.leasingProfiles[key];
    }
    return clone;
  }

  if (group === "marketAssumptions") {
    if (!target.marketAssumptions) {
      delete clone.marketAssumptions;
    } else if (!clone.marketAssumptions) {
      clone.marketAssumptions = structuredClone(target.marketAssumptions);
    } else {
      syncNonReservedKeys(clone.marketAssumptions, target.marketAssumptions, ["leasingProfiles"]);
    }
    return clone;
  }

  // Top-level module or field (valuation, debt, property, provenance, etc.)
  if (Object.prototype.hasOwnProperty.call(target, group)) {
    clone[group] = structuredClone(target[group]);
  } else {
    delete clone[group];
  }
  return clone;
}

// ---------- impact attribution ----------

const round2 = (x) => Math.round(x * 100) / 100;

function extractMetrics(engineOut) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  return {
    year1NOI: num(engineOut.noi?.year1NOI),
    dcfValue: num(engineOut.dcf?.indicatedValue),
    directCapValue: num(engineOut.directCap?.indicatedValue),
    unleveredIRR: num(engineOut.returns?.unlevered?.irrPercent),
    leveredIRR: num(engineOut.returns?.levered?.irrPercent),
  };
}

function diffMetrics(baseM, targetM) {
  const d = (a, b) => (a != null && b != null ? round2(b - a) : null);
  return {
    deltaYear1NOI: d(baseM.year1NOI, targetM.year1NOI),
    deltaDcfValue: d(baseM.dcfValue, targetM.dcfValue),
    deltaDirectCapValue: d(baseM.directCapValue, targetM.directCapValue),
    deltaUnleveredIRR: d(baseM.unleveredIRR, targetM.unleveredIRR),
    deltaLeveredIRR: d(baseM.leveredIRR, targetM.leveredIRR),
  };
}

const RANKED_METRICS = [
  ["year1NOI", "year 1 NOI"],
  ["dcfValue", "DCF value"],
  ["directCapValue", "direct cap value"],
];

/** Why a group's effect cannot be measured against the base, or null. */
function unrankedReason(baseM, patchedM) {
  const lost = RANKED_METRICS.filter(([k]) => (baseM[k] == null) !== (patchedM[k] == null)).map(([, label]) => label);
  return lost.length ? `${lost.join(" and ")} can be computed on one side only` : null;
}

/** Rank size: the larger value change; year 1 NOI only when there is no value method. */
function impactMagnitude(imp) {
  const values = [imp.deltaDcfValue, imp.deltaDirectCapValue].filter((v) => v != null);
  if (values.length) return Math.max(...values.map(Math.abs));
  return Math.abs(imp.deltaYear1NOI ?? 0);
}

function computeImpact(base, target, changes) {
  const baseMetrics = extractMetrics(computeAll(base));
  const targetMetrics = extractMetrics(computeAll(target));
  const totalDelta = diffMetrics(baseMetrics, targetMetrics);

  const groupCounts = new Map();
  for (const c of changes) {
    groupCounts.set(c.group, (groupCounts.get(c.group) ?? 0) + 1);
  }

  // Every changed group is evaluated: a cap would have to drop some before their size is known.
  const groups = [];
  for (const [group, changeCount] of groupCounts) {
    let deltas;
    let unranked;
    try {
      const patchedMetrics = extractMetrics(computeAll(applyGroupPatch(base, target, group)));
      deltas = diffMetrics(baseMetrics, patchedMetrics);
      unranked = unrankedReason(baseMetrics, patchedMetrics);
    } catch {
      deltas = diffMetrics({}, {});
      unranked = "the engine cannot run the base with only this change applied";
    }
    groups.push({ group, changeCount, ...deltas, unranked });
  }

  // Unranked groups come first, so an unmeasured change is never read as a small one.
  groups.sort((a, b) => {
    const diff =
      Number(b.unranked != null) - Number(a.unranked != null) ||
      (a.unranked == null ? impactMagnitude(b) - impactMagnitude(a) : 0);
    return diff !== 0 ? diff : cmp(a.group, b.group);
  });

  // Interaction residual = totalDelta - sum(group deltas), so the bridge reconciles exactly.
  const interactionResidual = {};
  for (const k of Object.keys(totalDelta)) {
    const known = totalDelta[k] != null && groups.every((g) => g[k] != null);
    interactionResidual[k] = known ? round2(totalDelta[k] - groups.reduce((s, g) => s + g[k], 0)) : null;
  }

  return { base: baseMetrics, target: targetMetrics, totalDelta, groups, interactionResidual };
}

// ---------- warnings ----------

/**
 * The engine falls back to the FIRST leasing profile when a space type has no
 * profile of its own, so the key order of marketAssumptions.leasingProfiles can
 * change results while every value stays equal. Report that instead of calling
 * two such files identical.
 */
function profileOrderWarnings(base, target) {
  const a = base?.marketAssumptions?.leasingProfiles;
  const b = target?.marketAssumptions?.leasingProfiles;
  if (!isPlainObject(a) || !isPlainObject(b)) return [];
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length < 2 && kb.length < 2) return [];
  const inB = new Set(kb);
  const inA = new Set(ka);
  const commonA = ka.filter((k) => inB.has(k));
  const commonB = kb.filter((k) => inA.has(k));
  const sameRelativeOrder = commonA.length === commonB.length && commonA.every((k, i) => k === commonB[i]);
  if (ka[0] === kb[0] && sameRelativeOrder) return [];
  return [
    {
      code: "leasing_profile_order_changed",
      path: "marketAssumptions.leasingProfiles",
      message:
        "The leasing profiles are written in a different order. A space type with no profile of its own is priced by the first profile, so the order alone can change the results.",
      before: ka,
      after: kb,
    },
  ];
}

// The engine reads these lists in the order they are written. Rows are matched by
// identity, so a change of order alone yields no change record: warn instead.
function arrayOrderWarnings(base, target) {
  const warnings = [];
  // `selected` picks the items whose relative order the engine depends on.
  const check = (a, b, path, selected = () => true) => {
    if (!Array.isArray(a) || !Array.isArray(b)) return;
    const keyFn = keyExtractorForPath(path);
    const ids = (arr) => arr.filter(selected).map((x) => baseKeyOf(x, keyFn));
    const content = (arr) => arr.filter(selected).map((x) => JSON.stringify(canon(x)));
    // Compare the relative order of what both sides have, by identity and by content.
    const moved = [ids, content].some((read) => {
      const x = read(a);
      const y = read(b);
      const inX = new Set(x);
      const inY = new Set(y);
      const cx = x.filter((v) => inY.has(v));
      const cy = y.filter((v) => inX.has(v));
      return cx.length === cy.length && cx.some((v, i) => v !== cy[i]);
    });
    if (moved) {
      warnings.push({
        code: "array_order_changed",
        path,
        message: `The order of ${path} changed. The engine reads this list in order, so the order can change the results. A change of order alone is not ranked as a change of its own; it shows only in the total.`,
        before: ids(a),
        after: ids(b),
      });
    }
  };

  const keyFn = keyExtractorForPath("rentRoll.leases");
  const [baseLeases, targetLeases] = indexPair(base?.rentRoll?.leases ?? [], target?.rentRoll?.leases ?? [], keyFn);
  for (const id of [...baseLeases.keys()].sort(cmp)) {
    if (!targetLeases.has(id)) continue;
    const a = baseLeases.get(id);
    const b = targetLeases.get(id);
    check(a?.baseRent?.schedule, b?.baseRent?.schedule, `rentRoll.leases[${id}].baseRent.schedule`);
    check(a?.options, b?.options, `rentRoll.leases[${id}].options`, (o) => o?.type === "renewal");
  }
  for (const curve of ["cpi", "expenses", "marketRent"]) {
    check(base?.marketAssumptions?.growth?.[curve], target?.marketAssumptions?.growth?.[curve], `marketAssumptions.growth.${curve}`);
  }
  // Tax reassessment with no expenseId takes the first real estate tax item.
  const takesFirst = (d) => d?.valuation?.taxReassessment && !d.valuation.taxReassessment.expenseId;
  if (takesFirst(base) || takesFirst(target)) {
    check(base?.expenses?.items, target?.expenses?.items, "expenses.items", (x) => x?.category === "real_estate_taxes");
  }
  return warnings;
}

// ---------- public API ----------

/**
 * Compute semantic diff between two ORE deal objects.
 *
 * @param {object} base
 * @param {object} target
 * @param {{ impact?: boolean }} [options]
 */
export function diffDeals(base, target, options = {}) {
  const { impact: withImpact = false } = options;
  const changes = [];
  diffValues(base, target, "", changes);

  let added = 0;
  let removed = 0;
  let changed = 0;
  const groupSet = new Set();
  for (const c of changes) {
    groupSet.add(c.group);
    if (c.kind === "added") added++;
    else if (c.kind === "removed") removed++;
    else changed++;
  }

  let impact = null;
  if (withImpact) {
    impact = computeImpact(base, target, changes);
    const groupRank = new Map(impact.groups.map((g, i) => [g.group, i]));
    changes.sort((a, b) => groupRank.get(a.group) - groupRank.get(b.group) || cmp(a.path, b.path));
  }

  const warnings = [...profileOrderWarnings(base, target), ...arrayOrderWarnings(base, target)];

  return {
    schema: DIFF_SCHEMA,
    identical: changes.length === 0 && warnings.length === 0,
    summary: {
      totalChanges: changes.length,
      added,
      removed,
      changed,
      groupsChanged: groupSet.size,
    },
    changes,
    warnings,
    impact,
  };
}

// ---------- terminal formatting ----------

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function fmtMoney(v) {
  return v == null ? "—" : usd0.format(v);
}

function fmtSignedMoney(v) {
  if (v == null) return "—";
  if (v === 0) return "$0";
  return (v > 0 ? "+" : "-") + usd0.format(Math.abs(v));
}

function fmtSignedBpsOrPct(v) {
  if (v == null) return "—";
  if (v === 0) return "0.00%";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
}

function fmtPct(v) {
  return v == null ? "—" : `${v.toFixed(2)}%`;
}

function fmtValue(v) {
  if (v === null) return "null";
  if (v === undefined) return "—";
  if (typeof v === "string") return v.length > 36 ? JSON.stringify(v.slice(0, 33) + "...") : JSON.stringify(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `[${v.length} item${v.length === 1 ? "" : "s"}]`;
  if (isPlainObject(v)) {
    const id = v.leaseId ?? v.expenseId ?? v.itemId ?? v.suite ?? v.apn ?? v.name;
    return id ? `{${id}}` : `{${Object.keys(v).length} keys}`;
  }
  return String(v);
}

function renderTable(headers, rows, alignments = []) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length)),
  );
  const pad = (text, w, align) => (align === "right" ? text.padStart(w) : text.padEnd(w));
  const line = (cells) => cells.map((c, i) => pad(String(c ?? ""), widths[i], alignments[i])).join("  ");
  const sep = widths.map((w) => "-".repeat(w)).join("  ");
  return [line(headers), sep, ...rows.map(line)].join("\n");
}

/**
 * Render a diffDeals() result as a clean human-readable terminal report.
 */
export function formatDiffText(result, baseLabel, targetLabel) {
  const lines = [];
  lines.push(`Diff: ${baseLabel} -> ${targetLabel}`);

  const warnings = result.warnings ?? [];
  const warnLines = warnings.map((w) => `Warning (${w.code}): ${w.message}`);

  if (result.identical) {
    lines.push("No semantic differences found.");
    return lines.join("\n");
  }
  const s = result.summary;
  if (result.changes.length === 0) lines.push("No field changes.");
  else lines.push(
    `Summary: ${s.totalChanges} change${s.totalChanges === 1 ? "" : "s"} across ${s.groupsChanged} group${s.groupsChanged === 1 ? "" : "s"} ` +
    `(${s.added} added, ${s.removed} removed, ${s.changed} changed)`,
  );

  lines.push(...warnLines);

  // Impact attribution bridge (when --impact is enabled)
  if (result.impact) {
    const imp = result.impact;
    lines.push("");
    lines.push("Headline Metrics:");
    const headlineRows = [
      ["Year 1 NOI", fmtMoney(imp.base.year1NOI), fmtMoney(imp.target.year1NOI), fmtSignedMoney(imp.totalDelta.deltaYear1NOI)],
      ["DCF Value", fmtMoney(imp.base.dcfValue), fmtMoney(imp.target.dcfValue), fmtSignedMoney(imp.totalDelta.deltaDcfValue)],
      ["Direct Cap Value", fmtMoney(imp.base.directCapValue), fmtMoney(imp.target.directCapValue), fmtSignedMoney(imp.totalDelta.deltaDirectCapValue)],
      ["Unlevered IRR", fmtPct(imp.base.unleveredIRR), fmtPct(imp.target.unleveredIRR), fmtSignedBpsOrPct(imp.totalDelta.deltaUnleveredIRR)],
      ["Levered IRR", fmtPct(imp.base.leveredIRR), fmtPct(imp.target.leveredIRR), fmtSignedBpsOrPct(imp.totalDelta.deltaLeveredIRR)],
    ];
    lines.push(renderTable(
      ["Metric", "Base", "Target", "Delta"],
      headlineRows,
      ["left", "right", "right", "right"],
    ));

  }
  // Nothing to attribute or list, but the headline totals above can still have moved.
  if (result.changes.length === 0) return lines.join("\n");

  if (result.impact) {
    const imp = result.impact;
    lines.push("");
    lines.push("Value-Weighted Impact Attribution:");
    const attrRows = imp.groups.map((g) => [
      g.group,
      String(g.changeCount),
      fmtSignedMoney(g.deltaYear1NOI),
      fmtSignedMoney(g.deltaDcfValue),
      fmtSignedMoney(g.deltaDirectCapValue),
      fmtSignedBpsOrPct(g.deltaUnleveredIRR),
      fmtSignedBpsOrPct(g.deltaLeveredIRR),
    ]);
    attrRows.push([
      "interaction residual",
      "—",
      fmtSignedMoney(imp.interactionResidual.deltaYear1NOI),
      fmtSignedMoney(imp.interactionResidual.deltaDcfValue),
      fmtSignedMoney(imp.interactionResidual.deltaDirectCapValue),
      fmtSignedBpsOrPct(imp.interactionResidual.deltaUnleveredIRR),
      fmtSignedBpsOrPct(imp.interactionResidual.deltaLeveredIRR),
    ]);
    attrRows.push([
      "TOTAL DELTA",
      String(s.totalChanges),
      fmtSignedMoney(imp.totalDelta.deltaYear1NOI),
      fmtSignedMoney(imp.totalDelta.deltaDcfValue),
      fmtSignedMoney(imp.totalDelta.deltaDirectCapValue),
      fmtSignedBpsOrPct(imp.totalDelta.deltaUnleveredIRR),
      fmtSignedBpsOrPct(imp.totalDelta.deltaLeveredIRR),
    ]);
    lines.push(renderTable(
      ["Group", "Changes", "Δ Year 1 NOI", "Δ DCF Value", "Δ Direct Cap", "Δ Unlev IRR", "Δ Lev IRR"],
      attrRows,
      ["left", "right", "right", "right", "right", "right", "right"],
    ));
    for (const g of imp.groups) {
      if (g.unranked) lines.push(`Not ranked: ${g.group} (${g.unranked}). It is listed first; its effect is not known to be small.`);
    }
  }

  // Semantic changes table
  lines.push("");
  lines.push("Changes:");
  const groupImpact = new Map();
  if (result.impact) {
    for (const g of result.impact.groups) groupImpact.set(g.group, g);
  }

  if (result.impact) {
    const rows = result.changes.map((c) => {
      const g = groupImpact.get(c.group);
      const changeStr =
        c.kind === "added"
          ? `+ ${fmtValue(c.after)}`
          : c.kind === "removed"
            ? `- ${fmtValue(c.before)}`
            : `${fmtValue(c.before)} -> ${fmtValue(c.after)}`;
      return [
        c.kind,
        c.group,
        c.path,
        changeStr,
        g ? fmtSignedMoney(g.deltaYear1NOI) : "—",
        g ? fmtSignedMoney(g.deltaDcfValue) : "—",
        g ? fmtSignedMoney(g.deltaDirectCapValue) : "—",
      ];
    });
    lines.push(renderTable(
      ["Kind", "Group", "Path", "Before -> After", "Group Δ NOI", "Group Δ DCF", "Group Δ Direct Cap"],
      rows,
      ["left", "left", "left", "left", "right", "right", "right"],
    ));
  } else {
    const rows = result.changes.map((c) => {
      const changeStr =
        c.kind === "added"
          ? `+ ${fmtValue(c.after)}`
          : c.kind === "removed"
            ? `- ${fmtValue(c.before)}`
            : `${fmtValue(c.before)} -> ${fmtValue(c.after)}`;
      return [c.kind, c.group, c.path, changeStr];
    });
    lines.push(renderTable(
      ["Kind", "Group", "Path", "Before -> After"],
      rows,
      ["left", "left", "left", "left"],
    ));
  }

  return lines.join("\n");
}
