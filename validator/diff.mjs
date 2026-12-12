// ORE semantic & value-weighted diff engine.
// Pure ESM, zero external dependencies. Compares two .ore deal objects by
// stable domain identity keys (instead of array index) and optionally
// attributes NOI, valuation, and return deltas to each changed logical group
// via ceteris-paribus runs of the reference engine.

import { computeAll } from "../engine/dist/index.js";

const DEFAULT_MAX_IMPACT_GROUPS = 25;

/** Version tag carried by every diffDeals() result. */
export const DIFF_SCHEMA = "ore.diff/1";

/** Code-point string order: independent of locale, so output is byte-stable. */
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
      if (!isPlainObject(item)) return null;
      const type = item.type ?? null;
      const notice = item.exerciseNoticeDate ?? null;
      if (type != null && notice != null) return `${type}:${notice}`;
      if (type != null) return String(type);
      if (notice != null) return String(notice);
      return null;
    };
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
  if (path === "provenance.sourceDocuments") {
    return (item) => item?.name ?? null;
  }
  return null;
}

/**
 * Index an array into an ordered Map<key, item> using keyFn.
 * Duplicate keys are disambiguated with `#2`, `#3`, ... so no item is dropped.
 */
function indexArrayByKey(arr, keyFn) {
  const map = new Map();
  const counts = new Map();
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    const raw = keyFn(item);
    const baseKey = raw != null && String(raw) !== "" ? String(raw) : `@${i}`;
    const count = (counts.get(baseKey) ?? 0) + 1;
    counts.set(baseKey, count);
    const key = count === 1 ? baseKey : `${baseKey}#${count}`;
    map.set(key, item);
  }
  return map;
}

// ---------- logical grouping ----------

/**
 * Map a semantic diff path to its logical rollup group.
 * Examples:
 *   rentRoll.leases[L-101].leasedSF            -> lease:L-101
 *   rentRoll.vacantSuites[400].sf              -> vacantSuite:400
 *   expenses.items[E-TAX].amount               -> expense:E-TAX
 *   marketAssumptions.leasingProfiles.wh...    -> leasingProfile:wh
 *   marketAssumptions.growth.expenses          -> marketAssumptions
 *   valuation.dcf.discountRatePercent          -> valuation
 *   debt.interestRatePercent                   -> debt
 *   property.physical.buildingSF               -> property
 */
export function groupForPath(path) {
  const leaseMatch = /^rentRoll\.leases\[([^\]]+)\]/.exec(path);
  if (leaseMatch) return `lease:${leaseMatch[1]}`;

  const vacantMatch = /^rentRoll\.vacantSuites\[([^\]]+)\]/.exec(path);
  if (vacantMatch) return `vacantSuite:${vacantMatch[1]}`;

  const expenseMatch = /^expenses\.items\[([^\]]+)\]/.exec(path);
  if (expenseMatch) return `expense:${expenseMatch[1]}`;

  const profileMatch = /^marketAssumptions\.leasingProfiles\.([^.[]+)/.exec(path);
  if (profileMatch) return `leasingProfile:${profileMatch[1]}`;

  const top = path.split(/[.[]/, 1)[0];
  return top || "root";
}

// ---------- recursive semantic diff ----------

function diffValues(base, target, path, out) {
  if (Object.is(base, target)) return;

  // Arrays
  if (Array.isArray(base) && Array.isArray(target)) {
    const keyFn = keyExtractorForPath(path);
    if (keyFn) {
      const baseMap = indexArrayByKey(base, keyFn);
      const targetMap = indexArrayByKey(target, keyFn);
      const allKeys = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort(cmp);
      for (const key of allKeys) {
        const elemPath = `${path}[${key}]`;
        const inBase = baseMap.has(key);
        const inTarget = targetMap.has(key);
        if (inBase && !inTarget) {
          out.push({
            path: elemPath,
            kind: "removed",
            before: canon(baseMap.get(key)),
            after: null,
            group: groupForPath(elemPath),
          });
        } else if (!inBase && inTarget) {
          out.push({
            path: elemPath,
            kind: "added",
            before: null,
            after: canon(targetMap.get(key)),
            group: groupForPath(elemPath),
          });
        } else {
          diffValues(baseMap.get(key), targetMap.get(key), elemPath, out);
        }
      }
      return;
    }

    // Positional comparison for unkeyed arrays (e.g. primitive lists)
    const maxLen = Math.max(base.length, target.length);
    for (let i = 0; i < maxLen; i++) {
      const elemPath = `${path}[${i}]`;
      if (i >= base.length) {
        out.push({
          path: elemPath,
          kind: "added",
          before: null,
          after: canon(target[i]),
          group: groupForPath(elemPath),
        });
      } else if (i >= target.length) {
        out.push({
          path: elemPath,
          kind: "removed",
          before: canon(base[i]),
          after: null,
          group: groupForPath(elemPath),
        });
      } else {
        diffValues(base[i], target[i], elemPath, out);
      }
    }
    return;
  }

  // Plain objects
  if (isPlainObject(base) && isPlainObject(target)) {
    const keys = [...new Set([...Object.keys(base), ...Object.keys(target)])].sort(cmp);
    for (const k of keys) {
      const childPath = path ? `${path}.${k}` : k;
      const inBase = Object.prototype.hasOwnProperty.call(base, k) && base[k] !== undefined;
      const inTarget = Object.prototype.hasOwnProperty.call(target, k) && target[k] !== undefined;
      if (inBase && !inTarget) {
        out.push({
          path: childPath,
          kind: "removed",
          before: canon(base[k], k === "leasingProfiles"),
          after: null,
          group: groupForPath(childPath),
        });
      } else if (!inBase && inTarget) {
        out.push({
          path: childPath,
          kind: "added",
          before: null,
          after: canon(target[k], k === "leasingProfiles"),
          group: groupForPath(childPath),
        });
      } else {
        diffValues(base[k], target[k], childPath, out);
      }
    }
    return;
  }

  // Primitives or mismatched types
  out.push({
    path,
    kind: "changed",
    before: canon(base),
    after: canon(target),
    group: groupForPath(path),
  });
}

// ---------- ceteris-paribus group patching ----------

function patchKeyedArrayItem(baseArr, targetArr, keyFn, targetKey) {
  const baseIndexed = indexArrayByKey(baseArr, keyFn);
  const targetIndexed = indexArrayByKey(targetArr, keyFn);
  const inTarget = targetIndexed.has(targetKey);
  const next = [];
  let replaced = false;

  for (const [k, item] of baseIndexed.entries()) {
    if (k === targetKey) {
      if (inTarget) {
        next.push(structuredClone(targetIndexed.get(targetKey)));
        replaced = true;
      }
      // else: removed from target -> omit
    } else {
      next.push(item);
    }
  }
  if (inTarget && !replaced) {
    next.push(structuredClone(targetIndexed.get(targetKey)));
  }
  return next;
}

function syncNonReservedKeys(dstObj, srcObj, reservedKeys) {
  const reserved = new Set(reservedKeys);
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
      clone.marketAssumptions.leasingProfiles[key] = structuredClone(targetProfiles[key]);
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
  return {
    year1NOI: engineOut.noi?.year1NOI ?? null,
    dcfValue: engineOut.dcf?.indicatedValue ?? null,
    directCapValue: engineOut.directCap?.indicatedValue ?? null,
    unleveredIRR: engineOut.returns?.unlevered?.irrPercent ?? null,
    leveredIRR: engineOut.returns?.levered?.irrPercent ?? null,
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

function impactMagnitude(imp) {
  return Math.abs(imp.deltaDcfValue ?? imp.deltaDirectCapValue ?? imp.deltaYear1NOI ?? 0);
}

function computeImpact(base, target, changes, maxImpactGroups) {
  const baseMetrics = extractMetrics(computeAll(base));
  const targetMetrics = extractMetrics(computeAll(target));
  const totalDelta = diffMetrics(baseMetrics, targetMetrics);

  // Collect unique changed groups in deterministic order
  const groupCounts = new Map();
  for (const c of changes) {
    groupCounts.set(c.group, (groupCounts.get(c.group) ?? 0) + 1);
  }
  const allGroups = [...groupCounts.keys()];
  const evaluatedGroups = allGroups.slice(0, maxImpactGroups);
  const omittedGroups = allGroups.slice(maxImpactGroups);

  const groups = [];
  for (const group of evaluatedGroups) {
    const patched = applyGroupPatch(base, target, group);
    let deltas;
    try {
      const patchedMetrics = extractMetrics(computeAll(patched));
      deltas = diffMetrics(baseMetrics, patchedMetrics);
    } catch {
      deltas = {
        deltaYear1NOI: null,
        deltaDcfValue: null,
        deltaDirectCapValue: null,
        deltaUnleveredIRR: null,
        deltaLeveredIRR: null,
      };
    }
    groups.push({
      group,
      changeCount: groupCounts.get(group),
      ...deltas,
    });
  }

  groups.sort((a, b) => {
    const diff = impactMagnitude(b) - impactMagnitude(a);
    return diff !== 0 ? diff : cmp(a.group, b.group);
  });

  // Interaction residual = totalDelta - sum(group deltas), so the bridge reconciles exactly.
  const deltaKeys = [
    "deltaYear1NOI",
    "deltaDcfValue",
    "deltaDirectCapValue",
    "deltaUnleveredIRR",
    "deltaLeveredIRR",
  ];
  const interactionResidual = {};
  for (const k of deltaKeys) {
    if (totalDelta[k] == null) {
      interactionResidual[k] = null;
      continue;
    }
    let sum = 0;
    let allFinite = true;
    for (const g of groups) {
      if (g[k] == null) {
        allFinite = false;
        break;
      }
      sum += g[k];
    }
    interactionResidual[k] = allFinite ? round2(totalDelta[k] - sum) : null;
  }

  return {
    base: baseMetrics,
    target: targetMetrics,
    totalDelta,
    groups,
    interactionResidual,
    omittedGroups,
  };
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
        "The leasing profiles are written in a different order. A space type with no profile of its own is priced by the first profile, so the order can change the results even though no value changed.",
      before: ka,
      after: kb,
    },
  ];
}

// ---------- public API ----------

/**
 * Compute semantic diff between two ORE deal objects.
 *
 * @param {object} base
 * @param {object} target
 * @param {{ impact?: boolean, maxImpactGroups?: number }} [options]
 */
export function diffDeals(base, target, options = {}) {
  const { impact: withImpact = false, maxImpactGroups = DEFAULT_MAX_IMPACT_GROUPS } = options;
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
    impact = computeImpact(base, target, changes, maxImpactGroups);
    const groupRank = new Map();
    const groupMag = new Map();
    impact.groups.forEach((g, idx) => {
      groupRank.set(g.group, idx);
      groupMag.set(g.group, impactMagnitude(g));
    });
    changes.sort((a, b) => {
      const ma = groupMag.get(a.group) ?? -1;
      const mb = groupMag.get(b.group) ?? -1;
      if (mb !== ma) return mb - ma;
      const ra = groupRank.get(a.group) ?? Number.MAX_SAFE_INTEGER;
      const rb = groupRank.get(b.group) ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return cmp(a.path, b.path);
    });
  }

  const warnings = profileOrderWarnings(base, target);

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
  if (result.changes.length === 0) {
    lines.push("No value changes.");
    lines.push(...warnLines);
    return lines.join("\n");
  }

  const s = result.summary;
  lines.push(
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

    lines.push("");
    lines.push("Value-Weighted Impact Attribution:");
    const attrRows = imp.groups.map((g) => [
      g.group,
      String(g.changeCount),
      fmtSignedMoney(g.deltaYear1NOI),
      fmtSignedMoney(g.deltaDcfValue),
      fmtSignedMoney(g.deltaDirectCapValue),
      fmtSignedBpsOrPct(g.deltaUnleveredIRR),
    ]);
    attrRows.push([
      "interaction residual",
      "—",
      fmtSignedMoney(imp.interactionResidual.deltaYear1NOI),
      fmtSignedMoney(imp.interactionResidual.deltaDcfValue),
      fmtSignedMoney(imp.interactionResidual.deltaDirectCapValue),
      fmtSignedBpsOrPct(imp.interactionResidual.deltaUnleveredIRR),
    ]);
    attrRows.push([
      "TOTAL DELTA",
      String(s.totalChanges),
      fmtSignedMoney(imp.totalDelta.deltaYear1NOI),
      fmtSignedMoney(imp.totalDelta.deltaDcfValue),
      fmtSignedMoney(imp.totalDelta.deltaDirectCapValue),
      fmtSignedBpsOrPct(imp.totalDelta.deltaUnleveredIRR),
    ]);
    lines.push(renderTable(
      ["Group", "Changes", "Δ Year 1 NOI", "Δ DCF Value", "Δ Direct Cap", "Δ Unlev IRR"],
      attrRows,
      ["left", "right", "right", "right", "right", "right"],
    ));
    if (imp.omittedGroups.length > 0) {
      lines.push(`Note: ${imp.omittedGroups.length} additional group(s) folded into interaction residual (${imp.omittedGroups.join(", ")}).`);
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
      const valDelta = g ? (g.deltaDcfValue ?? g.deltaDirectCapValue) : null;
      return [
        c.kind,
        c.group,
        c.path,
        changeStr,
        g ? fmtSignedMoney(g.deltaYear1NOI) : "—",
        valDelta != null ? fmtSignedMoney(valDelta) : "—",
      ];
    });
    lines.push(renderTable(
      ["Kind", "Group", "Path", "Before -> After", "Group Δ NOI", "Group Δ Value"],
      rows,
      ["left", "left", "left", "left", "right", "right"],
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
