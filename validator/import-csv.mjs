// ORE CSV importer: a unit rent roll, an expense list and a small deal-level
// JSON become a multifamily `.ore` file, one lease per unit (the convention of
// examples/small-multifamily.ore). Pure functions, no dependencies, no engine
// change. The CLI wraps this as `ore import-csv`; see validator/IMPORT-CSV.md
// for the column reference.
//
// Rule that runs through the whole file: unknown is never zero. A required
// input that is blank is an error that names the row; the importer never
// fills it with 0 or a guess. The only values it supplies itself are the
// documented DEFAULTS below, and each one it applies is recorded in
// provenance.notes.

// ---------- CSV ----------

// RFC 4180 subset: comma separated, double-quote quoting, "" escapes a quote,
// CRLF or LF, optional BOM. Returns an array of rows (arrays of strings).
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false, i = 0;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  for (; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += c;
  }
  if (inQuotes) throw new ImportError("CSV ends inside a quoted field.");
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

export class ImportError extends Error {}

// Header -> rows of {column: trimmed string}. Header names are matched
// case-insensitively with spaces and hyphens read as underscores.
function readTable(text, label, known) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new ImportError(`${label}: needs a header row and at least one data row.`);
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const unknown = header.filter((h) => !known.includes(h));
  if (unknown.length) throw new ImportError(`${label}: unknown column(s) ${unknown.join(", ")}. Known columns: ${known.join(", ")}.`);
  const dup = header.find((h, i) => header.indexOf(h) !== i);
  if (dup) throw new ImportError(`${label}: column ${dup} appears twice.`);
  return rows.slice(1).map((r, i) => {
    const o = { _line: i + 2 };
    header.forEach((h, j) => { o[h] = (r[j] ?? "").trim(); });
    return o;
  });
}

// ---------- scalar parsing ----------

function money(s, where) {
  if (s == null || s === "") return null;
  const t = s.replace(/[$,\s]/g, "");
  const neg = /^\(.*\)$/.test(t);
  const n = Number(neg ? t.slice(1, -1) : t);
  if (!Number.isFinite(n)) throw new ImportError(`${where}: "${s}" is not a number.`);
  return neg ? -n : n;
}

function dateOf(s, where) {
  if (s == null || s === "") return null;
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return check(+m[1], +m[2], +m[3], s, where);
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) return check(+m[3], +m[1], +m[2], s, where);
  throw new ImportError(`${where}: "${s}" is not a date. Use YYYY-MM-DD (or M/D/YYYY).`);
}
function check(y, mo, d, raw, where) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) throw new ImportError(`${where}: "${raw}" is not a real date.`);
  return iso(dt);
}
const iso = (dt) => dt.toISOString().slice(0, 10);
function addMonths(isoDate, n) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const t = m - 1 + n, yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(yy, mm, Math.min(d, last))));
}

const addDays = (isoDate, n) => iso(new Date(Date.parse(isoDate + "T00:00:00Z") + n * 86400000));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

// ---------- expense categories ----------

// Source label (slugged) -> ORE category. Anything not listed folds into
// `other`, and the label survives in the item's name.
export const EXPENSE_CATEGORY_MAP = {
  real_estate_taxes: "real_estate_taxes", property_tax: "real_estate_taxes", property_taxes: "real_estate_taxes",
  taxes: "real_estate_taxes", tax: "real_estate_taxes", re_taxes: "real_estate_taxes", real_estate_tax: "real_estate_taxes",
  insurance: "insurance",
  utilities: "utilities", utility: "utilities", water_sewer: "utilities", electric: "utilities", gas: "utilities",
  repairs_maintenance: "repairs_maintenance", repairs_and_maintenance: "repairs_maintenance", repairs: "repairs_maintenance",
  maintenance: "repairs_maintenance", turnover: "repairs_maintenance", turn: "repairs_maintenance", make_ready: "repairs_maintenance",
  management_fee: "management_fee", management: "management_fee", mgmt: "management_fee", property_management: "management_fee",
  administrative: "administrative", admin: "administrative", general_administrative: "administrative", g_a: "administrative",
  cam: "cam", contract_services: "cam", contract: "cam", landscaping: "cam", grounds: "cam", janitorial: "cam",
  trash: "cam", snow_removal: "cam", security: "cam", pest_control: "cam",
  reserves: "reserves", replacement_reserves: "reserves", capital_reserves: "reserves", capex_reserve: "reserves",
  other: "other",
};
const CONTROLLABLE_BY_DEFAULT = new Set(["repairs_maintenance", "cam", "administrative"]);

export function mapExpenseCategory(label) {
  return EXPENSE_CATEGORY_MAP[slug(label)] ?? "other";
}

// ---------- defaults ----------

// Applied only when the deal JSON leaves the field out; each applied default
// is written to provenance.notes.
export const DEFAULTS = {
  leaseTermMonths: 12,
  downtimeMonths: 1,
  renewalProbabilityPercent: 55,
  propertySubtype: undefined,
};

const RENT_ROLL_COLUMNS = ["unit", "unit_type", "beds", "baths", "sf", "current_rent", "market_rent", "lease_start", "lease_end", "status", "notes"];
const EXPENSE_COLUMNS = ["category", "name", "annual_amount", "unit", "notes"];

const OCCUPIED = new Set(["occupied", "notice", "month_to_month", "mtm", "current"]);
const MONTH_TO_MONTH_STATUS = new Set(["month_to_month", "mtm"]);
const VACANT = new Set(["vacant", "vacant_unrented", "vacant_rented", "available"]);

const BED_KEYS = ["studio", "one_bed", "two_bed", "three_bed", "four_bed", "five_bed"];

// ---------- main ----------

// opts: { rentRollCsv, expensesCsv, deal (object), now? (Date, for tests) }
// Returns { ore, report }. report carries counts, the list of applied defaults,
// and the unit ids whose lease dates were assumed.
export function importCsv({ rentRollCsv, expensesCsv, deal, now = new Date() }) {
  const d = deal ?? {};
  const need = (k, kind = "number") => {
    const v = d[k];
    if (v === undefined || v === null || v === "" || (kind === "number" && typeof v !== "number")) {
      throw new ImportError(`deal: "${k}" is required${kind === "number" ? " and must be a number" : ""}.`);
    }
    return v;
  };
  const name = need("name", "string");
  const street1 = need("street1", "string"), city = need("city", "string"), state = need("state", "string"), postalCode = need("postalCode", "string");
  const asOfDate = dateOf(String(need("asOfDate", "string")), "deal.asOfDate");
  const vacancy = need("generalVacancyPercent");
  const rentGrowth = need("marketRentGrowthPercent");
  const expGrowth = need("expenseGrowthPercent");
  const capRate = need("capRatePercent");
  const discount = need("discountRatePercent");
  const holdYears = need("holdPeriodYears");
  if (!Number.isInteger(holdYears) || holdYears < 1 || holdYears > 30) throw new ImportError("deal: holdPeriodYears must be a whole number from 1 to 30.");

  const defaultsApplied = [];
  const pick = (k) => {
    if (d[k] !== undefined && d[k] !== null) return d[k];
    defaultsApplied.push(`${k}=${DEFAULTS[k]}`);
    return DEFAULTS[k];
  };
  const termMonths = pick("leaseTermMonths");
  const downtimeMonths = pick("downtimeMonths");
  const renewalPct = pick("renewalProbabilityPercent");

  const leaseDatePolicy = d.leaseDatePolicy === undefined ? "assume_missing" : d.leaseDatePolicy;
  if (leaseDatePolicy !== "assume_missing" && leaseDatePolicy !== "require_stated") {
    throw new ImportError('deal: leaseDatePolicy must be "assume_missing" or "require_stated".');
  }
  const requireStatedDates = leaseDatePolicy === "require_stated";

  const report = {
    units: 0, leases: 0, vacantSuites: 0, nonRevenueUnits: 0,
    leaseStartBackfilled: 0, monthToMonthAssumed: 0, commencementAssumedUnits: [], monthToMonthUnits: [],
    dateContradictions: 0, dateContradictionUnits: [],
    expenseItems: 0, expensesFoldedIntoOther: 0, defaultsApplied, spaceTypes: 0,
  };

  // ---- rent roll ----
  const rr = readTable(rentRollCsv, "rent roll", RENT_ROLL_COLUMNS);
  const seen = new Set();
  const units = rr.map((r) => {
    const at = (c) => `rent roll line ${r._line} ${c}`;
    if (!r.unit) throw new ImportError(`rent roll line ${r._line}: unit is blank.`);
    if (seen.has(r.unit)) throw new ImportError(`rent roll line ${r._line}: unit "${r.unit}" appears twice.`);
    seen.add(r.unit);
    const sf = money(r.sf, at("sf"));
    if (sf != null && !(sf > 0)) throw new ImportError(`rent roll line ${r._line}: sf must be above zero.`);
    const beds = r.beds == null || r.beds === "" ? null : Number(r.beds);
    if (beds !== null && !Number.isFinite(beds)) throw new ImportError(at("beds") + ` "${r.beds}" is not a number.`);
    const type = r.unit_type ? slug(r.unit_type) : beds !== null ? (BED_KEYS[beds] ?? `${beds}_bed`) : "";
    if (!type) throw new ImportError(`rent roll line ${r._line}: give unit_type or beds so the unit can be priced at rollover.`);
    const rent = money(r.current_rent, at("current_rent"));
    const rawStatus = r.status ?? "";
    const st = slug(rawStatus);
    let kind = OCCUPIED.has(st) ? "occupied" : VACANT.has(st) ? "vacant" : st === "" ? null : "non_revenue";
    if (kind === null) throw new ImportError(`rent roll line ${r._line}: status is blank. Use occupied or vacant.`);
    let statusNote = null;
    if (kind === "non_revenue" && rent != null && rent > 0) {
      kind = "occupied";
      const label = r.status.trim();
      if (label && !(r.notes || "").toLowerCase().includes(label.toLowerCase())) {
        statusNote = `Source status: ${label}.`;
      }
    }
    return {
      line: r._line, unit: r.unit, type, sf, sfNote: null, statusNote, kind,
      rawStatus, isMonthToMonthStatus: MONTH_TO_MONTH_STATUS.has(st), rowNote: r.notes || null,
      rent, market: money(r.market_rent, at("market_rent")),
      start: dateOf(r.lease_start, at("lease_start")), end: dateOf(r.lease_end, at("lease_end")),
    };
  });
  report.units = units.length;

  // Unit area is required. Blank is an error unless the deal file opts in with
  // missingUnitSF: "type_average", which gives a blank unit the mean of the
  // stated areas of its own type in this file (never across types or files).
  const allowAvg = d.missingUnitSF === "type_average";
  if (d.missingUnitSF !== undefined && !allowAvg && d.missingUnitSF !== "refuse") throw new ImportError('deal: missingUnitSF must be "refuse" or "type_average".');
  for (const u of units.filter((x) => x.sf == null)) {
    const same = units.filter((x) => x.type === u.type && x.sf != null);
    if (!allowAvg || same.length === 0) throw new ImportError(`rent roll line ${u.line}: sf is blank. Unit area is required; the importer will not estimate it${allowAvg ? ` (no unit of type "${u.type}" states one)` : " unless the deal file sets missingUnitSF to type_average"}.`);
    u.sf = round(same.reduce((a, x) => a + x.sf, 0) / same.length, 1);
    u.sfNote = `sf blank in source; set to the average of the ${same.length} unit(s) of this type that state one.`;
    report.unitSFFromTypeAverage = (report.unitSFFromTypeAverage ?? 0) + 1;
  }

  // Profiles price a type from the market rent of its rentable units (occupied
  // or vacant). A type with no market rent at all cannot be priced.
  const types = [...new Set(units.filter((u) => u.kind !== "non_revenue").map((u) => u.type))];
  if (types.length === 0) throw new ImportError("rent roll: no occupied or vacant units.");
  const profiles = {};
  for (const t of types) {
    const us = units.filter((u) => u.type === t && u.kind !== "non_revenue" && u.market != null);
    if (us.length === 0) throw new ImportError(`rent roll: no unit of type "${t}" has market_rent, so rollover cannot be priced. The importer will not copy in-place rent in its place.`);
    const sumRent = us.reduce((a, u) => a + u.market, 0), sumSF = us.reduce((a, u) => a + u.sf, 0);
    const profile = {
      marketRent: { amount: round(sumRent / sumSF, 6), unit: "per_sf_per_month" },
      termMonths, escalation: { type: "none" }, reimbursementStructure: "gross",
      downtimeMonths, renewalProbabilityPercent: renewalPct,
    };
    if (typeof d.turnCostPerSF === "number") profile.newTenant = { tiPerSF: d.turnCostPerSF, lcPercentOfRent: 0, freeRentMonths: 0 };
    if (typeof d.renewalRentPercentOfMarket === "number") profile.renewalRentPercentOfMarket = d.renewalRentPercentOfMarket;
    profile.notes = `Market rent is the square-foot-weighted average of ${us.length} unit(s) of this type with a stated market rent; the format states market rent per square foot, so per-unit differences within the type are averaged.`;
    profiles[t] = profile;
  }
  report.spaceTypes = types.length;

  const leases = [], vacantSuites = [];
  for (const u of units) {
    if (u.kind === "non_revenue") { report.nonRevenueUnits++; continue; }
    if (u.kind === "vacant") {
      const vNote = [u.sfNote, u.rowNote].filter(Boolean).join(" ");
      vacantSuites.push({ suite: u.unit, sf: u.sf, spaceType: u.type, ...(vNote ? { notes: vNote } : {}) });
      continue;
    }
    if (u.rent == null) throw new ImportError(`rent roll line ${u.line}: occupied unit has no current_rent. Unknown is never zero; mark it vacant or supply the rent.`);
    if (u.rent < 0) throw new ImportError(`rent roll line ${u.line}: current_rent is negative.`);
    let start = u.start, end = u.end, note, assumedStart = false;
    if (requireStatedDates) {
      const issues = [];
      if (start == null) issues.push("lease_start is blank");
      if (end == null) issues.push("lease_end is blank");
      else if (end <= asOfDate) issues.push(`lease_end (${end}) is on or before asOfDate (${asOfDate})`);
      if (start != null && end != null && start >= end) issues.push("lease_start is not before lease_end");
      if (issues.length) {
        throw new ImportError(`rent roll line ${u.line}: ${issues.join(" and ")} (leaseDatePolicy is "require_stated").`);
      }
    } else if (end != null && end > asOfDate) {
      if (start != null && start >= end) throw new ImportError(`rent roll line ${u.line}: lease_start is not before lease_end.`);
      if (start == null) {
        // an occupied unit has commenced by the as-of date, however far out its end is
        const termStart = addMonths(end, -termMonths);
        const capped = termStart > asOfDate;
        start = capped ? asOfDate : termStart;
        assumedStart = true;
        const how = capped ? "set to asOfDate, because the unit is occupied then" : `set ${termMonths} months before the stated lease_end`;
        note = `Assumed commencementDate (${start}): lease_start is blank in the source; ${how} (importer assumption, not a stated contract date).`;
      }
    } else {
      // no lease end, or one on or before the as-of date: month to month
      const origStart = start;
      assumedStart = origStart == null || origStart > asOfDate;
      if (assumedStart) start = asOfDate;
      end = addMonths(asOfDate, 1);
      report.monthToMonthUnits.push(u.unit);
      // both dates stated, the start after an end that has already passed: the value is unchanged, the contradiction is counted
      if (u.start != null && u.end != null && u.start > u.end) report.dateContradictionUnits.push(u.unit);
      const statusTag = u.isMonthToMonthStatus ? ` (source status "${u.rawStatus}")` : "";
      const reason = u.end == null
        ? "lease_end is blank in the source"
        : `the stated lease_end (${u.end}) is on or before asOfDate (${asOfDate})`;
      const startPart = !assumedStart ? ""
        : origStart == null
          ? ` Assumed commencementDate (${start}): lease_start is blank in the source; set to asOfDate.`
          : ` Assumed commencementDate (${start}): the stated lease_start (${origStart}) is after asOfDate; set to asOfDate.`;
      note = `Assumed month to month: ${reason}${statusTag}. Assumed expirationDate (${end}), one month after asOfDate (importer assumption, not a stated contract term).${startPart}`;
    }
    if (assumedStart) report.commencementAssumedUnits.push(u.unit);
    const lease = {
      leaseId: `U-${u.unit}`.replace(/\s+/g, "-"),
      tenant: { name: `Unit ${u.unit} resident` },
      suite: u.unit, spaceType: u.type, leasedSF: u.sf,
      commencementDate: start, expirationDate: end,
      baseRent: { unit: "total_per_month", schedule: [{ startDate: start, amount: u.rent }] },
      escalation: { type: "none" },
      reimbursement: { structure: "gross" },
    };
    note = [note, u.statusNote, u.sfNote, u.rowNote].filter(Boolean).join(" ");
    if (note) lease.notes = note;
    leases.push(lease);
  }
  report.leases = leases.length;
  report.leaseStartBackfilled = report.commencementAssumedUnits.length;
  report.monthToMonthAssumed = report.monthToMonthUnits.length;
  report.dateContradictions = report.dateContradictionUnits.length;
  report.vacantSuites = vacantSuites.length;
  const ids = new Set();
  for (const l of leases) {
    if (ids.has(l.leaseId)) throw new ImportError(`rent roll: unit ids collide after cleaning (${l.leaseId}). Make unit ids distinct.`);
    ids.add(l.leaseId);
  }

  // ---- expenses ----
  const ex = readTable(expensesCsv, "expenses", EXPENSE_COLUMNS);
  const items = [];
  const used = new Set();
  for (const r of ex) {
    const at = `expenses line ${r._line}`;
    if (!r.category) throw new ImportError(`${at}: category is blank.`);
    const amount = money(r.annual_amount, `${at} annual_amount`);
    if (amount == null) throw new ImportError(`${at}: annual_amount is blank. Unknown is never zero; drop the row or supply the amount.`);
    if (amount < 0) throw new ImportError(`${at}: annual_amount is negative.`);
    const u = slug(r.unit || "usd_per_year");
    if (!["usd_per_year", "percent_of_egr"].includes(u)) throw new ImportError(`${at}: unit must be usd_per_year or percent_of_egr.`);
    const category = mapExpenseCategory(r.category);
    if (category === "other" && slug(r.category) !== "other") report.expensesFoldedIntoOther++;
    if (u === "percent_of_egr" && amount > 100) throw new ImportError(`${at}: a percent_of_egr amount is over 100.`);
    let id = `E-${slug(r.category).toUpperCase().replace(/_/g, "-") || "X"}`, n = 2;
    while (used.has(id)) id = `E-${slug(r.category).toUpperCase().replace(/_/g, "-")}-${n++}`;
    used.add(id);
    const item = {
      expenseId: id, name: r.name || r.category, category, amount,
      amountUnit: u === "percent_of_egr" ? "percent_of_egr" : "total_per_year", recoverable: false,
    };
    if (CONTROLLABLE_BY_DEFAULT.has(category)) item.controllable = true;
    if (category === "reserves") item.belowTheLine = true;
    if (category === "other" && slug(r.category) !== "other") item.notes = `Source category "${r.category}" has no ORE category; carried as other.`;
    if (r.notes) item.notes = (item.notes ? item.notes + " " : "") + r.notes;
    items.push(item);
  }
  if (items.length === 0) throw new ImportError("expenses: no rows.");
  report.expenseItems = items.length;

  // ---- assemble ----
  // A derived building area counts only units that are leased or leasable. Non-revenue
  // units (manager, employee, model, down) are not written as leases or vacant suites,
  // so counting their area would leave rent-roll SF below buildingSF, and the engine's
  // stabilized view would price the gap at market (sf_mismatch).
  const rentableSF = units.filter((u) => u.kind !== "non_revenue").reduce((a, u) => a + u.sf, 0);
  const nonRevenueSF = units.filter((u) => u.kind === "non_revenue").reduce((a, u) => a + u.sf, 0);
  const buildingSF = typeof d.buildingSF === "number" ? d.buildingSF : round(rentableSF, 1);
  const physical = { buildingSF, unitCount: units.length };
  if (typeof d.yearBuilt === "number") physical.yearBuilt = d.yearBuilt;
  if (typeof d.yearRenovated === "number") physical.yearRenovated = d.yearRenovated;
  if (typeof d.stories === "number") physical.stories = d.stories;

  const address = { street1, city, state, postalCode, country: "US" };
  if (d.county) address.county = d.county;
  const property = { name, propertyType: "multifamily" };
  if (d.propertySubtype) property.propertySubtype = d.propertySubtype;
  property.tenancy = "multi";
  property.address = address;
  property.physical = physical;
  const nrNote = nonRevenueSF > 0 && typeof d.buildingSF !== "number"
    ? ` It leaves out ${report.nonRevenueUnits} non-revenue unit(s) (${round(nonRevenueSF, 1)} SF), which are not written as leases.`
    : "";
  property.notes = `buildingSF is ${typeof d.buildingSF === "number" ? "the figure supplied in the deal file" : "the sum of the leased and leasable unit areas in the rent roll"}.${nrNote} Units are written one lease per unit; residents are identified by unit number only.`;

  const market = {
    asOfDate,
    growth: { marketRent: rentGrowth, expenses: expGrowth },
    generalVacancyPercent: vacancy,
  };
  if (typeof d.creditLossPercent === "number") market.creditLossPercent = d.creditLossPercent;
  market.leasingProfiles = profiles;

  const valuation = {
    analysisStartDate: asOfDate,
    methods: ["dcf", "direct_cap"],
    interestAppraised: "leased_fee",
    valuePremise: "as_is",
    purpose: "acquisition",
  };
  if (typeof d.purchasePrice === "number") valuation.purchasePrice = d.purchasePrice;
  if (typeof d.acquisitionCostsPercent === "number") valuation.acquisitionCostsPercent = d.acquisitionCostsPercent;
  valuation.dcf = {
    holdPeriodYears: holdYears,
    discountRatePercent: discount,
    discountTiming: "monthly",
    periodConvention: "end",
    terminalValue: {
      method: "direct_cap",
      capRatePercent: typeof d.terminalCapRatePercent === "number" ? d.terminalCapRatePercent : capRate,
      noiBasis: "forward_year",
      ...(typeof d.sellingCostsPercent === "number" ? { sellingCostsPercent: d.sellingCostsPercent } : {}),
    },
  };
  valuation.directCap = { capRatePercent: capRate, noiBasis: "year1", applyGeneralVacancy: true };

  const generatedBy = { name: "ORE CSV importer", role: "other" };
  if (d.preparedBy && typeof d.preparedBy === "object") Object.assign(generatedBy, d.preparedBy);
  const notes = [
    "Built by the ORE CSV importer from a unit rent roll, an expense list and a deal-level file.",
    defaultsApplied.length ? `Defaults applied because the deal file omitted them: ${defaultsApplied.join(", ")}.` : "",
    report.monthToMonthAssumed ? `${report.monthToMonthAssumed} lease(s) assumed month to month because lease_end is blank or on or before asOfDate: expirationDate is one month after asOfDate and is not a stated contract term.` : "",
    report.dateContradictions ? `${report.dateContradictions} lease(s) state a lease_start after a lease_end that had already passed; they are written month to month and the source dates should be checked.` : "",
    report.leaseStartBackfilled ? `${report.leaseStartBackfilled} lease commencement date(s) assumed because lease_start is blank, or is after asOfDate on a month-to-month unit.` : "",
    report.nonRevenueUnits ? `${report.nonRevenueUnits} unit(s) with a non-revenue status are counted in unitCount and left out of the rent roll.` : "",
    report.unitSFFromTypeAverage ? `${report.unitSFFromTypeAverage} unit area(s) set to the same-type average because the source left them blank.` : "",
    report.expensesFoldedIntoOther ? `${report.expensesFoldedIntoOther} expense label(s) had no ORE category and are carried as other.` : "",
    typeof d.notes === "string" ? d.notes : "",
  ].filter(Boolean).join(" ");
  const provenance = {
    generatedAt: (d.generatedAt && typeof d.generatedAt === "string") ? d.generatedAt : now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    generatedBy,
    sourceDocuments: [
      { name: "Unit rent roll (CSV)", type: "rent_roll", date: asOfDate },
      { name: "Operating expenses (CSV)", type: "operating_statement" },
    ],
    notes,
  };
  if (typeof d.confidentiality === "string") provenance.confidentiality = d.confidentiality;

  const ore = {
    $schema: "https://oreformat.org/schema/0.1.0/ore.schema.json",
    formatVersion: "0.1.0",
    property,
    rentRoll: {
      asOfDate,
      leases,
      ...(vacantSuites.length ? { vacantSuites } : {}),
      notes: "Rents are total dollars per unit per month (baseRent.unit: total_per_month). All leases are gross: the owner pays operating expenses and there are no recoveries.",
    },
    expenses: { items },
    marketAssumptions: market,
    valuation,
  };
  if (d.loan && typeof d.loan === "object") {
    const L = d.loan;
    const debt = {};
    if (typeof L.loanAmount === "number") debt.loanAmount = L.loanAmount;
    else if (typeof L.ltvPercent === "number") {
      if (typeof d.purchasePrice !== "number") throw new ImportError("deal: loan.ltvPercent needs purchasePrice.");
      debt.ltvPercent = L.ltvPercent;
    } else throw new ImportError("deal: loan needs loanAmount or ltvPercent.");
    if (typeof L.interestRatePercent !== "number" || typeof L.termMonths !== "number") throw new ImportError("deal: loan needs interestRatePercent and termMonths.");
    debt.interestRatePercent = L.interestRatePercent;
    debt.rateType = "fixed";
    debt.termMonths = L.termMonths;
    for (const k of ["amortizationMonths", "interestOnlyMonths", "originationFeePercent"]) if (typeof L[k] === "number") debt[k] = L[k];
    debt.fundingDate = asOfDate;
    ore.debt = debt;
  }
  ore.provenance = provenance;
  return { ore, report };
}

// ---------- CLI glue ----------

// The human-readable account of every date the rent roll did not state.
export function assumedDatesSummary({ monthToMonthUnits: m2m, commencementAssumedUnits: starts, dateContradictionUnits: contra = [] }) {
  const total = m2m.length + starts.length;
  if (total === 0) return "assumed dates: 0 (every lease date is as stated in the rent roll)";
  const lines = [`assumed dates: ${total} (not stated in the rent roll; each is labelled in the lease notes)`];
  if (m2m.length) lines.push(`  assumed month to month: ${m2m.length} unit(s): ${m2m.join(", ")}`);
  if (starts.length) lines.push(`  assumed commencementDate: ${starts.length} unit(s): ${starts.join(", ")}`);
  if (contra.length) lines.push(`  warning: lease_start is after a lease_end that had already passed (kept month to month, check the source dates): ${contra.length} unit(s): ${contra.join(", ")}`);
  return lines.join("\n");
}

export const IMPORT_USAGE = `Usage:
  ore import-csv --rent-roll <rent-roll.csv> --expenses <expenses.csv> --deal <deal.json> [-o out.ore] [--report]

  Builds a multifamily .ore file (one lease per unit) from three plain files and
  validates it. Columns, the deal-file fields and the expense-category mapping
  are in validator/IMPORT-CSV.md. Writes to stdout when -o is omitted.
  --report   also print what the importer defaulted, folded or left out.

  An occupied row with no lease_end, or one on or before asOfDate, is assumed
  month to month and labelled. Set "leaseDatePolicy": "require_stated" in the
  deal file to refuse such rows instead.`;

export const IMPORT_COLUMNS = { rentRoll: RENT_ROLL_COLUMNS, expenses: EXPENSE_COLUMNS };
