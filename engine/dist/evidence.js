const object = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const list = (v) => Array.isArray(v) ? v.filter(object) : [];
const reason = (code, path, message) => ({ code, path, message });
const status = (reasons) => ({ ready: reasons.length === 0, reasons });
/** Readiness gates apply only to files that use the evidence or observation fields. */
export function usesEvidence(input) {
    if (!object(input))
        return false;
    return input.dataMode != null || input.evidence != null || input.rentRoll?.unitObservations != null;
}
/** True when a pointer names the input at `prefix`, something inside it, or something containing it. */
const touches = (path, prefix) => path === prefix || path.startsWith(prefix + "/") || prefix.startsWith(path + "/");
export function atPointer(root, pointer) {
    if (!/^(?:\/(?:[^~\/]|~[01])*)+$/.test(pointer))
        return { found: false };
    let node = root;
    for (const raw of pointer.slice(1).split("/")) {
        const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
        if (node == null || typeof node !== "object" || !Object.prototype.hasOwnProperty.call(node, key))
            return { found: false };
        node = node[key];
    }
    return { found: true, value: node };
}
function canonical(v) {
    if (Array.isArray(v))
        return v.map(canonical);
    if (object(v))
        return Object.fromEntries(Object.keys(v).filter(k => !k.startsWith("x-")).sort().map(k => [k, canonical(v[k])]));
    return v;
}
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export function evidenceIssues(input) {
    if (!object(input))
        return [];
    const out = [];
    const issue = (code, path, message) => out.push({ severity: "error", code, path, message });
    const d = input, observations = list(d.rentRoll?.unitObservations);
    if (d.dataMode != null && !["observations", "underwriting", "scenario"].includes(d.dataMode))
        issue("data_mode_unknown", "/dataMode", "Unknown dataMode.");
    if ((d.dataMode != null || d.evidence != null || d.rentRoll?.unitObservations != null) && !/^0\.1\.[1-9][0-9]*$/.test(d.formatVersion ?? ""))
        issue("evidence_version", "/formatVersion", "Evidence and observation fields require formatVersion 0.1.1 or later 0.1.x.");
    if (d.dataMode === "observations") {
        if (!object(d.evidence))
            issue("missing", "/evidence", "Observation mode requires an evidence module.");
        if (!observations.length)
            issue("missing", "/rentRoll/unitObservations", "Observation mode requires unit observations.");
        for (const key of ["expenses", "marketAssumptions", "valuation", "debt"])
            if (d[key] != null)
                issue("observation_calculation_input", "/" + key, "Source-only observations cannot include forward calculation modules.");
        for (const key of ["leases", "vacantSuites"])
            if (d.rentRoll?.[key] != null)
                issue("observation_calculation_input", "/rentRoll/" + key, "Use unitObservations instead of calculation inventory in observation mode.");
    }
    const sources = list(d.evidence?.sources), assertions = list(d.evidence?.assertions);
    if (d.evidence != null && (!object(d.evidence) || !Array.isArray(d.evidence.sources) || !Array.isArray(d.evidence.assertions)))
        issue("evidence_structure", "/evidence", "Evidence requires sources and assertions arrays.");
    function unique(items, field, base, code) {
        const seen = new Set();
        items.forEach((x, i) => {
            if (typeof x[field] !== "string" || !x[field])
                issue("missing", `${base}/${i}/${field}`, `${field} is required.`);
            else if (seen.has(x[field]))
                issue(code, `${base}/${i}/${field}`, `${field} must be unique.`);
            else
                seen.add(x[field]);
        });
    }
    unique(sources, "sourceId", "/evidence/sources", "source_id_duplicate");
    unique(assertions, "assertionId", "/evidence/assertions", "assertion_id_duplicate");
    unique(observations, "observationId", "/rentRoll/unitObservations", "observation_id_duplicate");
    const sourceIds = new Set(sources.map(s => s.sourceId)), assertionIds = new Set(assertions.map(a => a.assertionId));
    sources.forEach((s, i) => { if (s.sha256 != null && (typeof s.sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(s.sha256)))
        issue("source_sha_invalid", `/evidence/sources/${i}/sha256`, "SHA-256 must be 64 hexadecimal characters."); });
    assertions.forEach((a, i) => {
        const base = `/evidence/assertions/${i}`;
        if (typeof a.path !== "string" || !/^(?:\/(?:[^~\/]|~[01])*)+$/.test(a.path))
            issue("assertion_pointer_invalid", base + "/path", "Use an RFC 6901 JSON Pointer.");
        if (!["reported", "verified", "assumed", "unknown", "contradicted"].includes(a.state))
            issue("assertion_state_unknown", base + "/state", "Unknown assertion state.");
        for (const [j, id] of (Array.isArray(a.sourceIds) ? a.sourceIds : []).entries())
            if (!sourceIds.has(id))
                issue("source_ref_unknown", `${base}/sourceIds/${j}`, "Source ID is not declared.");
        if (["reported", "verified", "contradicted"].includes(a.state) && a.value === undefined)
            issue("assertion_value_missing", base + "/value", "This assertion state requires a value.");
        if (["reported", "verified"].includes(a.state) && (!Array.isArray(a.sourceIds) || !a.sourceIds.length || typeof a.locator !== "string" || !a.locator))
            issue("assertion_source_missing", base, "Reported/verified assertions require source IDs and a locator.");
        if (a.state === "unknown" && a.value != null)
            issue("unknown_value", base + "/value", "An unknown assertion has a null value.");
        if ((a.periodStart == null) !== (a.periodEnd == null) || (a.periodStart != null && a.periodEnd < a.periodStart))
            issue("evidence_period_invalid", base, "Provide an ordered, complete economic period.");
        if (typeof a.path === "string" && ["reported", "verified", "assumed"].includes(a.state)) {
            const target = atPointer(d, a.path);
            if (!target.found)
                issue("assertion_target_missing", base + "/path", "Assertion target does not exist.");
            else if (a.value !== undefined && !equal(target.value, a.value))
                issue("assertion_value_mismatch", base + "/value", "Assertion value differs from the target; record a contradiction explicitly.");
        }
    });
    const seenUnitDates = new Set();
    observations.forEach((u, i) => {
        const base = `/rentRoll/unitObservations/${i}`;
        if (!u.unitId || !u.observedOn)
            issue("observation_incomplete", base, "Observation requires unitId and observedOn.");
        if (!["occupied", "vacant", "unknown"].includes(u.physicalStatus))
            issue("physical_status_unknown", base + "/physicalStatus", "Use occupied, vacant or unknown.");
        const key = JSON.stringify([u.unitId, u.observedOn]);
        if (seenUnitDates.has(key))
            issue("unit_observation_duplicate", base, "A unit can have only one physical observation per date.");
        seenUnitDates.add(key);
        for (const [j, id] of (Array.isArray(u.assertionIds) ? u.assertionIds : []).entries())
            if (!assertionIds.has(id))
                issue("assertion_ref_unknown", `${base}/assertionIds/${j}`, "Assertion ID is not declared.");
    });
    // Warnings, not errors: either the source or the model may be right. Only the
    // latest observation of a unit speaks for it.
    const latest = new Map();
    observations.forEach((u, i) => {
        const prior = latest.get(u.unitId);
        if (prior === undefined || String(u.observedOn) > String(observations[prior].observedOn))
            latest.set(u.unitId, i);
    });
    const leases = list(d.rentRoll?.leases), vacantSuites = list(d.rentRoll?.vacantSuites);
    // A row's `status` decides how the engine treats it: only `occupied` (the default) pays rent. A lease row
    // marked `vacant` is leased up like a vacant suite, and the other statuses are non-revenue units.
    const rowStatus = (r, fallback) => (typeof r.status === "string" ? r.status : fallback);
    for (const [unitId, i] of latest) {
        const u = observations[i];
        const inTerm = leases.filter(l => l.suite === unitId && rowStatus(l, "occupied") === "occupied" && !(l.commencementDate > u.observedOn) && !(l.expirationDate < u.observedOn));
        const modeledVacant = leases.some(l => l.suite === unitId && rowStatus(l, "occupied") === "vacant")
            || vacantSuites.some(v => v.suite === unitId && rowStatus(v, "vacant") === "vacant");
        const warn = (code, message) => out.push({ severity: "warning", code, path: `/rentRoll/unitObservations/${i}/physicalStatus`, message });
        if (u.physicalStatus === "vacant" && inTerm.some(l => list(l.baseRent?.schedule).some(s => s.amount > 0)))
            warn("observed_vacant_modeled_leased", `Unit ${unitId} was observed vacant on ${u.observedOn} but is modeled as a rent-paying lease. Calculated figures include its rent.`);
        // vacantSuites speaks as of the roll date, so an earlier sighting is ordinary turnover.
        if (u.physicalStatus === "occupied" && !inTerm.length && !(u.observedOn < d.rentRoll.asOfDate) && modeledVacant)
            warn("observed_occupied_modeled_vacant", `Unit ${unitId} was observed occupied on ${u.observedOn} but is modeled as a vacant suite. Calculated figures treat it as vacant.`);
    }
    return out;
}
export function evaluateReadiness(input, errors) {
    const d = object(input) ? input : {}, rr = object(d.rentRoll) ? d.rentRoll : {};
    const mode = ["observations", "scenario"].includes(d.dataMode) ? d.dataMode : "underwriting";
    const observations = list(rr.unitObservations), assertions = list(d.evidence?.assertions);
    const current = observations.filter(u => u.observedOn === rr.asOfDate);
    const count = (s) => current.filter(u => u.physicalStatus === s).length;
    const expectedUnits = d.property?.physical?.unitCount;
    const completeInventory = Number.isInteger(expectedUnits) && expectedUnits > 0 && current.length === expectedUnits && new Set(current.map(u => u.unitId)).size === expectedUnits;
    const physicalReasons = [];
    if (!completeInventory)
        physicalReasons.push(reason("physical_inventory_incomplete", "/rentRoll/unitObservations", "Physical observations do not cover the stated unit inventory on the roll date."));
    if (count("unknown"))
        physicalReasons.push(reason("physical_status_unresolved", "/rentRoll/unitObservations", "Some physical statuses are unknown; they are not vacant."));
    const rentReasons = errors.map(e => reason(e.code, e.path ?? "/", e.message));
    if (mode === "observations")
        rentReasons.push(reason("observations_only", "/dataMode", "Source observations are not a calculation-ready rent schedule."));
    else {
        if (!(typeof d.property?.physical?.buildingSF === "number" && Number.isFinite(d.property.physical.buildingSF) && d.property.physical.buildingSF > 0))
            rentReasons.push(reason("building_area_missing", "/property/physical/buildingSF", "A positive building area is required by this calculation model."));
        if (!Array.isArray(rr.leases))
            rentReasons.push(reason("rent_schedule_missing", "/rentRoll/leases", "A complete calculated lease inventory is required."));
        const leases = list(rr.leases), vacant = list(rr.vacantSuites);
        // Only the latest observation of each unit speaks for it.
        const latest = new Map();
        for (const u of observations)
            if (!latest.has(u.unitId) || String(u.observedOn) > String(latest.get(u.unitId).observedOn))
                latest.set(u.unitId, u);
        for (const u of latest.values()) {
            const li = leases.findIndex(l => l.suite === u.unitId), vi = vacant.findIndex(v => v.suite === u.unitId);
            const nativePath = li >= 0 ? `/rentRoll/leases/${li}` : vi >= 0 ? `/rentRoll/vacantSuites/${vi}` : null;
            if (!nativePath)
                rentReasons.push(reason("unit_not_modeled", "/rentRoll/unitObservations", `Observed unit ${u.unitId} has no explicit calculation inventory entry.`));
            if (u.physicalStatus === "unknown") {
                const assumed = mode === "scenario" && nativePath != null && assertions.some(a => a.state === "assumed" && [nativePath, nativePath.startsWith("/rentRoll/leases/") ? "/rentRoll/leases" : "/rentRoll/vacantSuites", "/rentRoll"].includes(a.path));
                if (!assumed)
                    rentReasons.push(reason("unit_status_unresolved", "/rentRoll/unitObservations", `Unknown unit ${u.unitId} requires an explicit assumed inventory assertion in scenario mode.`));
            }
        }
    }
    const uncertain = assertions.filter(a => ["unknown", "contradicted"].includes(a.state) && typeof a.path === "string");
    const unresolved = (prefixes, message) => uncertain
        .filter(a => prefixes.some(p => touches(a.path, p)))
        .map(a => reason("calculation_assertion_unresolved", a.path, message));
    rentReasons.push(...unresolved(["/property/physical/buildingSF", "/rentRoll/leases", "/rentRoll/vacantSuites"], "A rent input is unknown or contradicted."));
    const noiReasons = [...rentReasons];
    if (!Array.isArray(d.expenses?.items) || d.expenses.items.length === 0)
        noiReasons.push(reason("expenses_missing", "/expenses", "NOI needs an explicit operating-expense schedule; absence is not zero."));
    noiReasons.push(...unresolved(["/expenses", "/marketAssumptions"], "An operating input is unknown or contradicted."));
    const valuationReasons = [...noiReasons];
    if (!object(d.valuation))
        valuationReasons.push(reason("valuation_missing", "/valuation", "No valuation inputs supplied."));
    valuationReasons.push(...unresolved(["/valuation"], "A valuation input is unknown or contradicted."));
    const returnReasons = [...valuationReasons];
    if (!(d.valuation?.purchasePrice > 0) || !object(d.valuation?.dcf))
        returnReasons.push(reason("return_inputs_missing", "/valuation", "Returns require an explicit purchase price and DCF inputs."));
    const debtReasons = [...noiReasons];
    if (!object(d.debt))
        debtReasons.push(reason("debt_missing", "/debt", "No financing inputs supplied."));
    debtReasons.push(...unresolved(["/debt"], "A financing input is unknown or contradicted."));
    return { mode, approval: "not_assessed", outputs: { rentSchedule: status(rentReasons), physicalOccupancy: status([...errors.map(e => reason(e.code, e.path ?? "/", e.message)), ...physicalReasons]), noi: status(noiReasons), debt: status(debtReasons), valuation: status(valuationReasons), returns: status(returnReasons) }, physicalObservations: { asOfDate: rr.asOfDate ?? null, occupied: count("occupied"), vacant: count("vacant"), unknown: count("unknown"), observed: current.length, completeInventory } };
}
