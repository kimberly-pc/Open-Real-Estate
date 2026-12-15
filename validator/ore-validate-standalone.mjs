#!/usr/bin/env node
// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Regenerate with: npm run build:standalone
//
// ORE Standalone Validator — single-file, zero-dependency JSON Schema (Draft 2020-12)
// and cross-field lint validator for .ore files. Designed to be pasted directly into
// locked-down AI sandboxes or run offline with Node.js (no npm install required).
//
// CLI usage:
//   node ore-validate-standalone.mjs deal.ore [more.ore | dir ...] [--json]
//
// Library usage (pure functions, no static imports):
//   import { validate, validateSchema, lint, SCHEMAS } from "./ore-validate-standalone.mjs";
//   validate(jsonText) or validate(parsedObject)

export const STANDALONE_VERSION = "0.1.0";
export const ENGINE_VERSION = "0.1.0";

// ------------------------------------------------------------------ inlined schemas

export const SCHEMAS = Object.freeze({
  "debt.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/debt.schema.json","title":"ORE Debt Module","description":"Optional simple loan terms for levered returns. ORE v0.1 supports a single fixed-rate loan sized by amount or LTV; waterfalls and floating rates are out of scope.","type":"object","required":["interestRatePercent","termMonths"],"additionalProperties":false,"patternProperties":{"^x-":true},"oneOf":[{"required":["loanAmount"],"not":{"required":["ltvPercent"]}},{"required":["ltvPercent"],"not":{"required":["loanAmount"]}}],"properties":{"loanAmount":{"type":"number","exclusiveMinimum":0,"description":"Loan amount in USD. Provide this or ltvPercent, not both."},"ltvPercent":{"type":"number","exclusiveMinimum":0,"maximum":100,"description":"Loan-to-value in percent, applied to valuation.purchasePrice (which must be present when sizing by LTV)."},"interestRatePercent":{"type":"number","minimum":0,"description":"Fixed annual interest rate in percent. v0.1 supports fixed rates only."},"rateType":{"const":"fixed","default":"fixed","description":"v0.1 supports fixed-rate debt only; future versions will widen this enum."},"termMonths":{"type":"integer","exclusiveMinimum":0,"description":"Loan term in months from fundingDate. If the term ends before the hold period, engines assume payoff of the outstanding balance at term end refinanced on identical terms; state deviations in notes."},"amortizationMonths":{"type":"integer","exclusiveMinimum":0,"description":"Amortization schedule in months (e.g. 360 for 30-year). Omit for interest-only through the full term."},"interestOnlyMonths":{"type":"integer","minimum":0,"default":0,"description":"Interest-only period in months at the start of the loan, before amortization begins."},"originationFeePercent":{"type":"number","minimum":0,"default":0,"description":"Origination fee as a percent of loan amount, deducted from proceeds at funding."},"fundingDate":{"type":"string","format":"date","description":"Loan funding date. Defaults to valuation.analysisStartDate."},"notes":{"type":"string"}}},
  "expenses.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/expenses.schema.json","title":"ORE Expenses Module","description":"Operating expense schedule with recoverability flags. Amounts are annualized as of rentRoll.asOfDate and grow per the expense growth assumption in marketAssumptions unless an item carries its own growth override.","type":"object","required":["items"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"items":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/expenseItem"}},"notes":{"type":"string","description":"Free-text notes on the expense schedule as a whole (source statements, normalization adjustments)."}},"$defs":{"expenseItem":{"type":"object","required":["expenseId","name","amount","amountUnit","recoverable"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"expenseId":{"type":"string","minLength":1,"description":"Stable identifier, unique within the file. Referenced by leases' reimbursement.excludedExpenses."},"name":{"type":"string","minLength":1,"description":"Display name, e.g. \"Real Estate Taxes\"."},"category":{"type":"string","enum":["real_estate_taxes","insurance","cam","repairs_maintenance","utilities","payroll","marketing","turnover","management_fee","administrative","reserves","other"],"description":"Standard category for cross-file comparability and standards mapping. Use the name field for the shop-specific label."},"amount":{"type":"number","minimum":0,"description":"Annual amount in the unit declared by amountUnit, as of rentRoll.asOfDate."},"amountUnit":{"type":"string","enum":["total_per_year","per_sf_per_year","per_unit_per_year","percent_of_egr"],"description":"total_per_year: USD per year. per_sf_per_year: USD per SF of property.physical.buildingSF per year. per_unit_per_year: USD per unit per year (multiplied by property.physical.unitCount, or sum of rentRoll.unitMix[].unitCount when unitCount is omitted). percent_of_egr: a percent fee, charged on effective gross revenue after general vacancy and credit loss unless percentOf names another base (the conventional management fee) — amount is the percent value, e.g. 2.5."},"percentOf":{"type":"string","enum":["egr","scheduled_rent","scheduled_total"],"description":"Base a percent_of_egr item is charged on. egr (default): effective gross revenue, after general vacancy and credit loss. scheduled_rent: scheduled base rent, before vacancy and credit loss. scheduled_total: scheduled base rent plus expense recoveries, plus other income, before vacancy and credit loss. A fee is never negative: where the base falls below zero (effective gross revenue can, in a fully abated month, when the general-vacancy allowance exceeds that month's revenue), the fee is zero. Only valid with amountUnit percent_of_egr."},"recoverable":{"type":"boolean","description":"Whether the expense is recoverable from tenants, subject to each lease's reimbursement structure and exclusions."},"controllable":{"type":"boolean","description":"Whether the expense is a controllable expense, subject to a lease's controllable-expense cap (reimbursement.expenseCap). When omitted, the engine defaults by category: real_estate_taxes, insurance, and utilities are non-controllable; all others are controllable. Only matters when a recovering lease carries an expenseCap."},"belowTheLine":{"type":"boolean","default":false,"description":"True for items excluded from NOI but included in cash flow (conventionally capital reserves)."},"growthOverridePercent":{"type":"number","description":"Annual growth rate in percent for this item only, overriding marketAssumptions.growth.expenses. Has no effect on percent_of_egr items, which float with revenue."},"notes":{"type":"string"}},"if":{"properties":{"amountUnit":{"const":"percent_of_egr"}},"required":["amountUnit"]},"else":{"properties":{"percentOf":false}}}}},
  "marketAssumptions.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/marketAssumptions.schema.json","title":"ORE Market Assumptions Module","description":"Market rent, growth, and rollover assumptions. These travel with the file so any conforming engine reproduces identical lease-up and rollover cash flows.","type":"object","required":["growth"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"asOfDate":{"type":"string","format":"date","description":"Date the market assumptions were struck. Defaults to rentRoll.asOfDate."},"growth":{"type":"object","required":["marketRent","expenses"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Annual growth assumptions. Growth compounds annually on each anniversary of the analysis start.","properties":{"marketRent":{"$ref":"#/$defs/growthCurve","description":"Market rent growth."},"expenses":{"$ref":"#/$defs/growthCurve","description":"Operating expense growth (items may carry their own override)."},"cpi":{"$ref":"#/$defs/growthCurve","description":"CPI assumption used by leases with cpi escalations. Required if any lease escalates on CPI."}}},"generalVacancyPercent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"General vacancy allowance as a percent of potential gross revenue, applied in addition to explicit downtime and abated (free) rent. Engines must not double-count: the allowance is the percent of potential gross revenue less the potential rent already not collected (downtime and abated rent), floored at zero, so a fully abated month carries no general vacancy."},"creditLossPercent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"Credit loss allowance as a percent of revenue remaining after the general vacancy allowance, so the two compound: effective gross revenue = gross x (1 - general vacancy) x (1 - credit loss)."},"leasingProfiles":{"type":"object","minProperties":1,"description":"Leasing profiles keyed by space type. Keys are matched by rentRoll.leases[].spaceType and rentRoll.vacantSuites[].spaceType; spaces without a spaceType use the file's first profile. Required whenever the rent roll has leases or vacant suites; optional for a unit-mix-only file.","propertyNames":{"not":{"pattern":"^x-"}},"additionalProperties":{"$ref":"#/$defs/leasingProfile"}},"unitMixAssumptions":{"$ref":"#/$defs/unitMixAssumptions","description":"Revenue and turnover assumptions for rentRoll.unitMix[]. Omitted fields default to the values shown."},"notes":{"type":"string"}},"$defs":{"growthCurve":{"description":"Either a flat annual rate in percent (e.g. 3.0), or a stepped curve: entries apply from analysis year fromYear (1-based) until the next entry. The first entry must have fromYear 1.","oneOf":[{"type":"number"},{"type":"array","minItems":1,"items":{"type":"object","required":["fromYear","annualPercent"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"fromYear":{"type":"integer","minimum":1},"annualPercent":{"type":"number"}}}}]},"leasingProfile":{"type":"object","required":["marketRent","termMonths","downtimeMonths","renewalProbabilityPercent"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Assumptions for a new market lease of this space type, used for vacant-suite lease-up and lease rollover. At each lease expiration, engines blend renewal and new-tenant outcomes by renewalProbabilityPercent.","properties":{"marketRent":{"type":"object","required":["amount","unit"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"amount":{"type":"number","exclusiveMinimum":0,"description":"Market rent as of marketAssumptions.asOfDate, grown by growth.marketRent thereafter."},"unit":{"type":"string","enum":["per_sf_per_month","per_sf_per_year"],"description":"Unit for amount. Declared explicitly — never inferred from market convention."}}},"termMonths":{"type":"integer","exclusiveMinimum":0,"description":"Market lease term in months."},"escalation":{"$ref":"rentRoll.schema.json#/$defs/escalation","description":"Escalation pattern for market leases. Defaults to none."},"reimbursementStructure":{"type":"string","enum":["nnn","nn","mg","gross"],"default":"nnn","description":"Reimbursement structure for market leases. MG market leases use the first calendar year of the new lease as the base year."},"downtimeMonths":{"type":"number","minimum":0,"description":"Vacant months before a new-tenant lease commences (after expiration, or from analysis start for vacant suites). Not applied to renewals."},"renewalProbabilityPercent":{"type":"number","minimum":0,"maximum":100,"description":"Probability an expiring tenant renews. 100 disables new-tenant outcomes; 0 disables renewals."},"newTenant":{"$ref":"#/$defs/leasingCosts","description":"Leasing costs for the new-tenant outcome. Omitted fields default to 0."},"renewal":{"$ref":"#/$defs/leasingCosts","description":"Leasing costs for the renewal outcome. Omitted fields default to 0. Renewal rent is market rent unless renewalRentPercentOfMarket is set."},"renewalRentPercentOfMarket":{"type":"number","exclusiveMinimum":0,"default":100,"description":"Renewal rent as a percent of market rent, e.g. 95."},"rolloverProfile":{"type":"string","minLength":1,"description":"Key of the leasing profile that applies at every rollover after the first lease this profile generates. This profile's own terms price that first lease: the lease-up of a vacant suite, or the first rollover of an in-place lease. From that lease's expiry on, every renewal and new-tenant outcome uses the named profile. Typical use: a lease-up profile with long downtime and first-generation TI and LC, rolling into a general profile. The named profile must exist and must not itself set rolloverProfile. Omitted: this profile applies at every rollover."},"notes":{"type":"string"}}},"leasingCosts":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"tiPerSF":{"type":"number","minimum":0,"default":0,"description":"Tenant improvement allowance, USD per SF."},"lcPercentOfRent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"Leasing commission as a percent of total scheduled base rent over the lease term."},"freeRentMonths":{"type":"number","minimum":0,"default":0,"description":"Months of full base rent abatement at lease start."}}},"unitMixAssumptions":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Assumptions governing unit-mix revenue streams (loss-to-lease burn-off, concessions, non-revenue units, and unit turnover costs).","properties":{"lossToLeaseBurnOffMonths":{"type":"integer","minimum":0,"default":12,"description":"Months over which the initial gap between market rent and in-place rent burns off linearly. 0 means zero loss to lease."},"concessionsPercent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"Rent concessions as a percent of gross potential rent."},"nonRevenueUnitsPercent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"Allowance for model, employee, and down units as a percent of gross potential rent."},"annualTurnoverPercent":{"type":"number","minimum":0,"maximum":100,"default":0,"description":"Percent of total units turning over per year (used with turnCostPerUnit)."},"turnCostPerUnit":{"type":"number","minimum":0,"default":0,"description":"Make-ready / unit turn cost in USD per turned unit as of analysis start, grown on marketAssumptions.growth.expenses."}}}}},
  "ore.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/ore.schema.json","title":"ORE Deal File","description":"Root schema for an ORE (Open Real Estate) deal file. A .ore file is a single, self-contained JSON document conforming to this schema — all deal data and calculation assumptions travel together in one file. v0.1 scope: US property of any type (deepest engine coverage is industrial), DCF and direct capitalization.","type":"object","required":["formatVersion","property","rentRoll"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"$schema":{"type":"string","format":"uri","description":"Optional URL of the published ORE JSON Schema this file conforms to, e.g. https://oreformat.org/schema/0.1.0/ore.schema.json. Carrying it lets any reader — editor, validator, or LLM — resolve field definitions from the file alone."},"formatVersion":{"type":"string","pattern":"^0\\.1\\.\\d+$","description":"ORE format version this file conforms to (semver). This schema validates 0.1.x files."},"property":{"$ref":"property.schema.json"},"rentRoll":{"$ref":"rentRoll.schema.json"},"expenses":{"$ref":"expenses.schema.json"},"marketAssumptions":{"$ref":"marketAssumptions.schema.json"},"valuation":{"$ref":"valuation.schema.json"},"debt":{"$ref":"debt.schema.json"},"provenance":{"$ref":"provenance.schema.json"}},"if":{"properties":{"rentRoll":{"type":"object","required":["unitMix"],"properties":{"leases":{"type":"array","maxItems":0},"vacantSuites":{"type":"array","maxItems":0}}}}},"else":{"properties":{"marketAssumptions":{"type":"object","required":["leasingProfiles"]}}}},
  "property.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/property.schema.json","title":"ORE Property Module","description":"Identity, location, and physical characteristics of the property. Any commercial property type; the examples and the reference engine's deepest coverage are industrial (see spec/coverage.md for coverage by type).","type":"object","required":["name","propertyType","address","physical"],"additionalProperties":false,"patternProperties":{"^x-":true},"allOf":[{"if":{"properties":{"propertyType":{"const":"industrial"}},"required":["propertyType"]},"then":{"properties":{"propertySubtype":{"enum":["warehouse_distribution","manufacturing","flex","cold_storage","truck_terminal","industrial_outdoor_storage","other"]}}}}],"properties":{"name":{"type":"string","minLength":1,"description":"Display name of the property, e.g. \"4250 Valley Blvd\" or \"Gateway Logistics Center\"."},"propertyType":{"type":"string","enum":["industrial","office","medical_office","life_science","retail","multifamily","student_housing","senior_housing","manufactured_housing","self_storage","data_center","hospitality","mixed_use","land","other"],"description":"Asset class. The format carries any of these; how much of each the reference engine models is listed by type in spec/coverage.md, and the engine names any gap for a given file in a `property_type_coverage` warning. Use \"mixed_use\" when no single use dominates, and \"other\" with a note in `description` if none fit."},"propertySubtype":{"type":"string","pattern":"^[a-z][a-z0-9_]*$","description":"Subtype within the asset class, lowercase snake_case. Industrial files use one of: warehouse_distribution, manufacturing, flex, cold_storage, truck_terminal, industrial_outdoor_storage, other. Other asset classes are open text until their lists are settled, e.g. \"garden\", \"mid_rise\", \"grocery_anchored\", \"suburban\"."},"tenancy":{"type":"string","enum":["single","multi"],"description":"Single-tenant or multi-tenant configuration as currently operated."},"description":{"type":"string","description":"Free-text narrative description of the property."},"address":{"type":"object","required":["street1","city","state","postalCode"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Situs address. US addresses only for now (see the international issue in the tracker).","properties":{"street1":{"type":"string","minLength":1,"description":"Primary street address line."},"street2":{"type":"string","description":"Secondary address line (suite, building, etc.)."},"city":{"type":"string","minLength":1},"state":{"type":"string","pattern":"^[A-Z]{2}$","description":"Two-letter USPS state code, e.g. \"CA\"."},"postalCode":{"type":"string","pattern":"^\\d{5}(-\\d{4})?$","description":"5-digit ZIP or ZIP+4."},"county":{"type":"string","description":"County name, without the word \"County\"."},"country":{"const":"US","default":"US","description":"ISO 3166-1 alpha-2. v0.1 is US-only."}}},"location":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Geographic and market context.","properties":{"latitude":{"type":"number","minimum":-90,"maximum":90},"longitude":{"type":"number","minimum":-180,"maximum":180},"market":{"type":"string","description":"Metro market name, e.g. \"Los Angeles\"."},"submarket":{"type":"string","description":"Submarket name, e.g. \"San Gabriel Valley\"."}}},"parcels":{"type":"array","minItems":1,"description":"Assessor parcels comprising the property.","items":{"type":"object","required":["apn"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"apn":{"type":"string","minLength":1,"description":"Assessor's parcel number, formatted as it appears on the assessor roll."},"landAcres":{"type":"number","exclusiveMinimum":0,"description":"Land area of this parcel in acres."},"zoning":{"type":"string","description":"Zoning designation, e.g. \"M-1\"."}}}},"siteAreaAcres":{"type":"number","exclusiveMinimum":0,"description":"Total site area in acres across all parcels. If `parcels[].landAcres` are provided, this should equal their sum."},"physical":{"type":"object","required":["buildingSF"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Physical and functional characteristics of the improvements.","properties":{"buildingSF":{"type":"number","exclusiveMinimum":0,"description":"Total rentable building area in square feet. The denominator for per-SF metrics and pro-rata shares unless a lease overrides it."},"unitCount":{"type":"integer","minimum":1,"description":"Number of rentable units, for property counted in units (apartments, storage units, pads, beds). The denominator for per-unit metrics."},"officeSF":{"type":"number","minimum":0,"description":"Office build-out area in square feet, included within buildingSF."},"mezzanineSF":{"type":"number","minimum":0,"description":"Mezzanine area in square feet. State whether included in buildingSF via `notes` if ambiguous."},"clearHeightFt":{"type":"number","exclusiveMinimum":0,"description":"Minimum clear height in feet, measured at the first interior column line or lowest hanging obstruction per market convention."},"dockHighDoors":{"type":"integer","minimum":0,"description":"Count of dock-high loading doors."},"gradeLevelDoors":{"type":"integer","minimum":0,"description":"Count of grade-level (drive-in) doors."},"railServed":{"type":"boolean","description":"Whether the property has active rail service."},"yearBuilt":{"type":"integer","minimum":1800,"maximum":2100},"yearRenovated":{"type":"integer","minimum":1800,"maximum":2100},"stories":{"type":"integer","minimum":1,"default":1},"construction":{"type":"string","enum":["tilt_up","masonry","metal","wood_frame","other"],"description":"Primary construction type."},"sprinkler":{"type":"string","enum":["esfr","wet","dry","none"],"description":"Fire sprinkler system type. \"wet\" covers calculated/ordinary wet systems that are not ESFR."},"powerAmps":{"type":"number","exclusiveMinimum":0,"description":"Electrical service in amps."},"powerVolts":{"type":"string","description":"Electrical service voltage/phase, e.g. \"277/480V 3-phase\"."},"truckCourtDepthFt":{"type":"number","exclusiveMinimum":0,"description":"Truck court depth in feet at the primary loading position."},"trailerParkingStalls":{"type":"integer","minimum":0},"autoParkingStalls":{"type":"integer","minimum":0},"coverageRatio":{"type":"number","exclusiveMinimum":0,"maximum":1,"description":"Building footprint divided by site area (floor-area ratio for single-story industrial), expressed as a decimal, e.g. 0.45."},"fencedYard":{"type":"boolean","description":"Whether the property has a secured/fenced yard area."},"yardAcres":{"type":"number","minimum":0,"description":"Usable yard area in acres, if a meaningful component of value (IOS or excess land)."}}},"notes":{"type":"string","description":"Free-text notes on measurement conventions, pending entitlements, or anything else a reader needs to interpret this module correctly."}}},
  "provenance.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/provenance.schema.json","title":"ORE Provenance Module","description":"Who produced the file, when, from what source documents, and whom to contact. Provenance is how a recipient judges what they can rely on and what to re-verify.","type":"object","required":["generatedAt","generatedBy"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"generatedAt":{"type":"string","format":"date-time","description":"When the file was produced (ISO 8601 date-time with timezone)."},"generatedBy":{"type":"object","required":["name"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"The party responsible for the file's contents.","properties":{"name":{"type":"string","minLength":1,"description":"Person or team name."},"organization":{"type":"string"},"role":{"type":"string","enum":["listing_broker","buyer","appraiser","owner","lender","other"],"description":"The producer's role in the transaction — recipients read assumptions differently depending on who set them."},"email":{"type":"string","format":"email"},"phone":{"type":"string"}}},"software":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Tool that wrote the file, for conformance triage.","properties":{"name":{"type":"string"},"version":{"type":"string"}}},"sourceDocuments":{"type":"array","description":"Documents the file's data was abstracted from. Listed for diligence; the documents themselves do not travel in the file.","items":{"type":"object","required":["name","type"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","minLength":1,"description":"Document title, e.g. \"Lease Agreement dated 2021-08-15\"."},"type":{"type":"string","enum":["lease","lease_amendment","rent_roll","operating_statement","budget","tax_bill","offering_memorandum","site_plan","estoppel","other"]},"date":{"type":"string","format":"date","description":"Document date."},"description":{"type":"string"}}}},"contacts":{"type":"array","description":"Deal contacts beyond the producer (e.g. listing team members).","items":{"type":"object","required":["name"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","minLength":1},"organization":{"type":"string"},"role":{"type":"string","description":"Free-text role, e.g. \"co-listing broker\"."},"email":{"type":"string","format":"email"},"phone":{"type":"string"}}}},"confidentiality":{"type":"string","description":"Free-text confidentiality statement or NDA reference governing the file's distribution."},"notes":{"type":"string"}}},
  "rentRoll.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/rentRoll.schema.json","title":"ORE Rent Roll Module","description":"The in-place rent roll: leases encumbering the property as of `asOfDate`, vacant suites available for lease-up, and/or a compact unit mix for unit-based properties (apartments, student housing, self-storage, manufactured housing). A file may carry leases[], unitMix[], or both (mixed-use).","type":"object","required":["asOfDate"],"anyOf":[{"required":["leases"]},{"required":["unitMix"]}],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"asOfDate":{"type":"string","format":"date","description":"Date the rent roll was struck (ISO 8601, YYYY-MM-DD). All leases and vacancies reflect this date."},"leases":{"type":"array","description":"All leases in place as of asOfDate. Empty array means no lease-based space is occupied (list vacant space under vacantSuites). Optional when unitMix is provided.","items":{"$ref":"#/$defs/lease"}},"unitMix":{"type":"array","minItems":1,"description":"Unit-based rent roll summarized by unit type (apartments, student housing, senior housing, manufactured housing, self-storage). May be used alone or alongside leases[] for mixed-use properties.","items":{"$ref":"#/$defs/unitType"}},"vacantSuites":{"type":"array","description":"Suites vacant as of asOfDate, available for lease-up at market assumptions.","items":{"type":"object","required":["sf"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"suite":{"type":"string","description":"Suite or unit identifier."},"sf":{"type":"number","exclusiveMinimum":0,"description":"Vacant area in square feet."},"spaceType":{"type":"string","description":"Space type key matching an entry in marketAssumptions.leasingProfiles, used to price lease-up. Omit when a single profile applies to the whole property."},"notes":{"type":"string"}}}},"otherIncome":{"type":"array","description":"Income that is not lease rent: laundry, parking, storage, fees, pass-throughs. Each line is its own row in the NOI bridge and annual cash flows, is included in effective gross revenue, adds no area and never rolls over. Amounts are for the whole property, or per unit with a per-unit amountUnit.","items":{"$ref":"#/$defs/otherIncome"}},"notes":{"type":"string","description":"Free-text notes on the rent roll as a whole (estoppel status, pending amendments, etc.)."}},"$defs":{"unitType":{"type":"object","required":["unitTypeId","name","unitCount","occupiedUnits","inPlaceRentPerUnitPerMonth","marketRentPerUnitPerMonth"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"One unit type (floor plan or size class) in a unit-based rent roll.","properties":{"unitTypeId":{"type":"string","minLength":1,"description":"Stable identifier for this unit type, unique within the file."},"name":{"type":"string","minLength":1,"description":"Display name, e.g. \"2 Bed / 2 Bath\"."},"bedrooms":{"type":"number","minimum":0,"description":"Number of bedrooms (0 for studios). Optional; omit for non-residential unit types such as self-storage."},"bathrooms":{"type":"number","minimum":0,"description":"Number of bathrooms. Optional."},"unitCount":{"type":"integer","minimum":1,"description":"Total number of units of this type."},"averageUnitSF":{"type":"number","exclusiveMinimum":0,"description":"Average rentable area per unit in square feet."},"occupiedUnits":{"type":"integer","minimum":0,"description":"Number of occupied units as of rentRoll.asOfDate (must not exceed unitCount). Vacant units are not leased up in the model: they are assumed to earn rent, and only marketAssumptions.generalVacancyPercent deducts vacancy."},"inPlaceRentPerUnitPerMonth":{"type":"number","minimum":0,"description":"Average in-place monthly contract rent per unit (USD/unit/month) across occupied units as of rentRoll.asOfDate."},"marketRentPerUnitPerMonth":{"type":"number","minimum":0,"description":"Current market monthly rent per unit (USD/unit/month) as of rentRoll.asOfDate."},"rentRestriction":{"type":"string","enum":["market","affordable","rent_controlled","other"],"description":"Regulatory or income-restriction classification for this unit type. affordable and rent_controlled units are held at in-place rent (never above market), grown on the market rent curve; they do not burn off to market. A restricted type with no occupied units, or no in-place rent, has no rent to hold and is priced at market rent, with a warning. market and other burn off normally."},"leaseUp":{"type":"object","required":["startDate","unitsPerMonth"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"A dated lease-up of this unit type, as stated by the file. Units not yet leased pay no rent. The engine never assumes an absorption pace. Use for new or delivered units (occupiedUnits must be 0); not valid on rent restricted types or together with renovation.","properties":{"startDate":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])(-\\d{2})?$","description":"Month in which the first units are leased (YYYY-MM or YYYY-MM-DD, only the month counts)."},"unitsPerMonth":{"type":"integer","minimum":1,"description":"Units leased each month from startDate until the stabilized occupancy is reached."},"stabilizedOccupancyPercent":{"type":"number","exclusiveMinimum":0,"maximum":100,"default":100,"description":"Share of unitCount that is leased when the lease-up ends. The rest stays vacant and is covered by marketAssumptions.generalVacancyPercent, so the two should not both state the same vacancy."},"concessionMonths":{"type":"integer","minimum":0,"default":0,"description":"Whole months of free rent for each unit from the month it is leased."}}},"renovation":{"type":"object","required":["startDate","unitsPerMonth","totalUnits","downtimeMonths"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"A dated renovation (value-add) program for part of this unit type, as stated by the file. Each month unitsPerMonth units are taken offline (no rent) for downtimeMonths, then return at the type's market rent plus the premium. Renovation cost is a capital outflow reported with the TI costs; route it through dated capital items when the file has them. Not valid on rent restricted types or together with leaseUp.","properties":{"startDate":{"type":"string","pattern":"^\\d{4}-(0[1-9]|1[0-2])(-\\d{2})?$","description":"Month in which the first units are taken offline (YYYY-MM or YYYY-MM-DD, only the month counts)."},"unitsPerMonth":{"type":"integer","minimum":1,"description":"Units taken offline each month until totalUnits have started."},"totalUnits":{"type":"integer","minimum":1,"description":"Units in the program; must not exceed unitCount."},"downtimeMonths":{"type":"integer","minimum":0,"description":"Whole months each unit is offline; a fraction is not modeled. 0 means no lost rent."},"rentPremiumPercent":{"type":"number","minimum":0,"default":0,"description":"Premium over the unit type's market rent (marketRentPerUnitPerMonth, grown on the market rent curve) earned by a renovated unit once it is back in service."},"costPerUnit":{"type":"number","minimum":0,"default":0,"description":"Renovation cost per unit (USD), spent in the month the unit is taken offline. Not grown."}}},"notes":{"type":"string","description":"Free-text notes on this unit type."}}},"otherIncome":{"type":"object","required":["category","amount","amountUnit"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"category":{"type":"string","enum":["laundry","parking","storage","fee","pass_through","other"],"description":"What the income is. Descriptive: the category changes no number."},"amount":{"type":"number","minimum":0,"description":"Income in the unit given by amountUnit, as of the analysis start date: for the whole property with a total unit, per unit with a per-unit unit."},"amountUnit":{"type":"string","enum":["total_per_year","total_per_month","per_unit_per_year","per_unit_per_month","per_occupied_unit_per_year","per_occupied_unit_per_month"],"description":"total_per_year is spread evenly over twelve months; total_per_month is taken as stated. per_unit_* multiplies the amount by the unit count (property.physical.unitCount, else the sum of rentRoll.unitMix[].unitCount); per_occupied_unit_* multiplies it by the occupied units (sum of rentRoll.unitMix[].occupiedUnits, held constant) and needs a unit mix."},"unitTypeId":{"type":"string","description":"Per-unit amountUnit only. Count only this unit type from rentRoll.unitMix[] (its unitCount, or its occupiedUnits for a per-occupied unit)."},"takeRatePercent":{"type":"number","minimum":0,"maximum":100,"default":100,"description":"Per-unit amountUnit only. Share of the counted units that pay, percent. Omit for every counted unit."},"growth":{"type":"number","minimum":-100,"description":"Annual growth, percent, applied once a year on the analysis anniversary. Omit for flat."},"endsOn":{"type":"string","format":"date","description":"Last day the income is received (ISO 8601). It is earned through the month containing this date. Omit for income that runs the whole analysis."},"subjectToGeneralVacancy":{"type":"boolean","default":true,"description":"Whether general vacancy reduces this line. Set false for income that does not vary with occupancy (a contracted fee, a fixed pass-through). Credit loss and a percent-of-EGR management fee apply to every line."},"notes":{"type":"string"}}},"lease":{"type":"object","required":["leaseId","tenant","leasedSF","commencementDate","expirationDate","baseRent","reimbursement"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"leaseId":{"type":"string","minLength":1,"description":"Stable identifier for this lease, unique within the file. Referenced by calculation outputs and other modules."},"tenant":{"$ref":"#/$defs/tenant"},"suite":{"type":"string","description":"Suite or unit identifier. Optional for single-tenant properties."},"spaceType":{"type":"string","description":"Space type key matching an entry in marketAssumptions.leasingProfiles, used to price this space at rollover (market rent, downtime, renewal terms). Omit when a single profile applies to the whole property."},"leasedSF":{"type":"number","exclusiveMinimum":0,"description":"Leased area in square feet. The denominator for this lease's per-SF rent and the numerator for its pro-rata share."},"commencementDate":{"type":"string","format":"date","description":"Lease commencement date (ISO 8601). May be later than rentRoll.asOfDate for a signed-but-not-yet-commenced lease: the space produces no rent, occupancy, or recoveries before commencement."},"expirationDate":{"type":"string","format":"date","description":"Current lease expiration date (ISO 8601), reflecting any executed amendments or exercised options."},"baseRent":{"$ref":"#/$defs/baseRent"},"escalation":{"$ref":"#/$defs/escalation"},"reimbursement":{"$ref":"#/$defs/reimbursement"},"freeRent":{"type":"array","description":"Abatement periods remaining as of asOfDate (historical burned-off free rent is omitted).","items":{"type":"object","required":["startDate","endDate"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"startDate":{"type":"string","format":"date"},"endDate":{"type":"string","format":"date","description":"Inclusive last day of the abatement period."},"percentAbated":{"type":"number","exclusiveMinimum":0,"maximum":100,"default":100,"description":"Percentage of base rent abated during the period. 100 = fully free."},"abatesReimbursements":{"type":"boolean","default":false,"description":"Whether expense reimbursements are also abated during the period."}}}},"tenantImprovements":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Unfunded landlord TI obligations remaining as of asOfDate. Provide exactly one of amountPerSF or totalAmount.","oneOf":[{"required":["amountPerSF"]},{"required":["totalAmount"]}],"properties":{"amountPerSF":{"type":"number","minimum":0,"description":"USD per leased square foot."},"totalAmount":{"type":"number","minimum":0,"description":"Total USD."},"fundingDate":{"type":"string","format":"date","description":"Date the obligation is assumed to be funded. Engines default to the month after asOfDate if omitted."}}},"leasingCommissions":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Unpaid leasing commissions remaining as of asOfDate. Provide exactly one of amountPerSF, totalAmount, or percentOfTotalRent.","oneOf":[{"required":["amountPerSF"]},{"required":["totalAmount"]},{"required":["percentOfTotalRent"]}],"properties":{"amountPerSF":{"type":"number","minimum":0,"description":"USD per leased square foot."},"totalAmount":{"type":"number","minimum":0,"description":"Total USD."},"percentOfTotalRent":{"type":"number","minimum":0,"maximum":100,"description":"Percentage of total scheduled base rent over the lease term."},"fundingDate":{"type":"string","format":"date","description":"Date the obligation is assumed to be paid. Engines default to the month after asOfDate if omitted."}}},"options":{"type":"array","description":"Tenant options under the lease.","items":{"$ref":"#/$defs/leaseOption"}},"securityDeposit":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["amount"],"properties":{"amount":{"type":"number","minimum":0,"description":"USD held as of asOfDate."},"form":{"type":"string","enum":["cash","letter_of_credit"],"default":"cash"}}},"guarantor":{"type":"string","description":"Name of any lease guarantor, if different from the tenant entity."},"notes":{"type":"string","description":"Free-text notes: co-tenancy quirks, pending amendments, anything a re-underwriter must know that the structured fields cannot carry."}}},"tenant":{"type":"object","required":["name"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","minLength":1,"description":"Legal name of the tenant entity on the lease."},"dba":{"type":"string","description":"Trade name, if different from the legal name."},"parentCompany":{"type":"string","description":"Parent or credit entity, if rent is supported above the lease entity."},"industry":{"type":"string","description":"Tenant's business / use of the space, e.g. \"third-party logistics\"."},"creditNotes":{"type":"string","description":"Free-text credit color: public/private, rating if any, years in occupancy."}}},"baseRent":{"type":"object","required":["schedule","unit"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Contractual base rent as a stepped schedule. Each step applies from its startDate until the next step's startDate, or until expirationDate for the last step. Steps must be in ascending startDate order. Historical steps before asOfDate may be omitted.","properties":{"unit":{"type":"string","enum":["per_sf_per_month","per_sf_per_year","total_per_month","total_per_year"],"description":"Unit for every `amount` in the schedule. Per-SF units are multiplied by leasedSF. Annual units are divided by 12 for monthly cash flows."},"schedule":{"type":"array","minItems":1,"items":{"type":"object","required":["startDate","amount"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"startDate":{"type":"string","format":"date","description":"First day this rent amount applies."},"amount":{"type":"number","minimum":0,"description":"Rent in the unit declared by baseRent.unit."}}}}}},"escalation":{"type":"object","required":["type"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Rule for generating rent steps not explicitly enumerated in baseRent.schedule. If the schedule already enumerates every step through expiration, set type to \"none\" or omit this object. When present with a non-none type, engines apply the rule starting one frequency-interval after the last enumerated step's startDate, through expiration. Enumerated steps are always authoritative over generated ones.","properties":{"type":{"type":"string","enum":["fixed_percent","fixed_amount","cpi","none"],"description":"fixed_percent: rent grows by `rate` percent each interval. fixed_amount: rent grows by `amount` (in baseRent.unit) each interval. cpi: rent grows with CPI, subject to floor/cap; engines use the CPI growth assumption from marketAssumptions."},"rate":{"type":"number","description":"Escalation rate in percent per interval, e.g. 3.5 for 3.5%. Required when type is fixed_percent."},"amount":{"type":"number","description":"Escalation amount per interval, in baseRent.unit. Required when type is fixed_amount."},"frequencyMonths":{"type":"integer","exclusiveMinimum":0,"default":12,"description":"Months between escalations."},"cpiFloorPercent":{"type":"number","description":"Minimum CPI escalation in percent per interval. Only meaningful when type is cpi."},"cpiCapPercent":{"type":"number","description":"Maximum CPI escalation in percent per interval. Only meaningful when type is cpi."}},"allOf":[{"if":{"properties":{"type":{"const":"fixed_percent"}}},"then":{"required":["rate"]}},{"if":{"properties":{"type":{"const":"fixed_amount"}}},"then":{"required":["amount"]}}]},"reimbursement":{"type":"object","required":["structure"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"How operating expenses are recovered from the tenant. Expense-level recoverability flags live in the expenses module; this object describes the lease's side of the bargain.","properties":{"structure":{"type":"string","enum":["nnn","nn","mg","gross"],"description":"nnn (triple net): tenant reimburses its pro-rata share of all recoverable expenses (taxes, insurance, CAM). nn (double net): as nnn except landlord retains responsibility for roof/structure (capital items). mg (modified gross): tenant reimburses recoverable expense increases over a base year or expense stop. gross: no reimbursement."},"proRataSharePercent":{"type":"number","exclusiveMinimum":0,"maximum":100,"description":"Tenant's share of recoverable expenses in percent. Defaults to leasedSF / property.physical.buildingSF × 100 when omitted."},"baseYear":{"type":"integer","minimum":1900,"maximum":2200,"description":"Base year for MG leases: tenant pays its share of expense increases over this calendar year's expenses. Provide baseYear or expenseStopPerSF for MG, not both."},"baseYearExpenseAmount":{"type":"number","minimum":0,"description":"Actual building-level annual recoverable operating expenses in the base year (USD). Optional companion to baseYear: when present the engine uses it as the MG base instead of estimating by deflating current expenses. Should reflect the same recoverable expense set in force now (i.e. net of this lease's excludedExpenses)."},"expenseStopPerSF":{"type":"number","minimum":0,"description":"Expense stop in USD per SF per year for MG leases: tenant pays its share of expenses above this amount."},"adminFeePercent":{"type":"number","minimum":0,"description":"Administrative/management fee markup on recoverable expenses, in percent, if the lease allows one."},"excludedExpenses":{"type":"array","items":{"type":"string"},"description":"expenseIds from the expenses module that this lease excludes from recovery, overriding the expense-level recoverable flag."},"expenseCap":{"type":"object","required":["capPercent"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Annual cap on the growth of the controllable recoverable expenses billed to the tenant (NNN/NN leases). Non-controllable expenses (taxes, insurance, …) are uncapped. The cap is measured off a base-year controllable level.","properties":{"capPercent":{"type":"number","minimum":0,"description":"Annual cap on controllable-expense growth, in percent (e.g. 5 = 5% per year)."},"basis":{"type":"string","enum":["non_cumulative","cumulative","cumulative_compounded"],"default":"cumulative_compounded","description":"cumulative_compounded: ceiling = base × (1+cap)^(year−1) (unused room carries forward and compounds). cumulative: ceiling = base × (1 + cap×(year−1)) (linear, unused room carries forward). non_cumulative: ceiling = prior year's billed controllable × (1+cap) (no carry-forward — a low year lowers the future ceiling)."},"baseYearControllableAmount":{"type":"number","minimum":0,"description":"Actual building-level annual controllable recoverable expenses in the base year. When omitted, the engine uses the controllable recoverable level at the analysis start as the base (year 1)."}}},"notes":{"type":"string"}}},"leaseOption":{"type":"object","required":["type"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Tenant option. Renewal-only fields (renewalTermMonths, renewalCount, rentBasis, fixedRent, percentOfMarket) are rejected on any other type, and terminationFee is rejected except on termination. fixedRent is required when rentBasis is fixed; percentOfMarket is required when rentBasis is percent_of_market.","properties":{"type":{"type":"string","enum":["renewal","termination","purchase","expansion","right_of_first_refusal","right_of_first_offer"],"description":"Option type. Renewal options carry economic terms engines can model; the others are disclosed for diligence."},"noticeMonths":{"type":"number","minimum":0,"description":"Required notice period in months before the option date."},"earliestExerciseDate":{"type":"string","format":"date","description":"Earliest date the option may take effect (e.g. termination effective date)."},"renewalTermMonths":{"type":"integer","exclusiveMinimum":0,"description":"Length of the renewal term in months. Renewal options only."},"renewalCount":{"type":"integer","minimum":1,"default":1,"description":"Number of successive renewal options on these terms."},"rentBasis":{"type":"string","enum":["market","fixed","percent_of_market"],"description":"How renewal rent is set. market: fair market rent. fixed: the amount in fixedRent. percent_of_market: percentOfMarket × fair market rent."},"fixedRent":{"type":"number","minimum":0,"description":"Renewal rent when rentBasis is fixed, in the lease's baseRent.unit."},"percentOfMarket":{"type":"number","exclusiveMinimum":0,"description":"Percent of fair market rent when rentBasis is percent_of_market, e.g. 95."},"terminationFee":{"type":"number","minimum":0,"description":"Fee payable on exercise of a termination option, in USD."},"notes":{"type":"string","description":"Terms the structured fields cannot carry (e.g. expansion premises description, ROFR trigger)."}},"allOf":[{"if":{"not":{"properties":{"type":{"const":"renewal"}},"required":["type"]}},"then":{"properties":{"renewalTermMonths":false,"renewalCount":false,"rentBasis":false,"fixedRent":false,"percentOfMarket":false}}},{"if":{"not":{"properties":{"type":{"const":"termination"}},"required":["type"]}},"then":{"properties":{"terminationFee":false}}},{"if":{"properties":{"rentBasis":{"const":"fixed"}},"required":["rentBasis"]},"then":{"required":["fixedRent"]}},{"if":{"properties":{"rentBasis":{"const":"percent_of_market"}},"required":["rentBasis"]},"then":{"required":["percentOfMarket"]}}]}}},
  "valuation.schema.json": {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://oreformat.org/schema/0.1.0/valuation.schema.json","title":"ORE Valuation Module","description":"Valuation method parameters across the income (DCF and direct capitalization), sales comparison, and cost approaches. Each method listed in `methods` must have its parameter object present. The schema carries inputs for all four approaches; reference engine v0.1 computes DCF and direct cap, and carries the others as structured disclosure.","type":"object","required":["analysisStartDate","methods"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"analysisStartDate":{"type":"string","format":"date","description":"First day of analysis month 1. Conventionally equals rentRoll.asOfDate; all growth, downtime, and discounting measure from this date."},"valueDate":{"type":"string","format":"date","description":"Effective date of value, if different from analysisStartDate (e.g. a retrospective or prospective appraisal)."},"interestAppraised":{"type":"string","enum":["fee_simple","leased_fee","leasehold"],"default":"leased_fee","description":"Property interest being valued. leased_fee: subject to in-place leases (the default for income-producing property). fee_simple: unencumbered, all space at market — engines value as if every lease rolled to market terms at the analysis start. leasehold: the tenant's interest."},"valuePremise":{"type":"string","enum":["as_is","as_stabilized","as_complete"],"default":"as_is","description":"Premise of value. as_stabilized and as_complete values should state their assumed dates and conditions in notes."},"purpose":{"type":"string","enum":["acquisition","disposition","financing","appraisal","internal","other"],"description":"Why the valuation was prepared. Recipients weight assumptions differently by purpose."},"methods":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","enum":["dcf","direct_cap","sales_comparison","cost"]},"description":"Valuation methods this file carries inputs for. Each listed method's parameter object is required."},"purchasePrice":{"type":"number","exclusiveMinimum":0,"description":"Assumed or actual purchase price, USD. Optional: when present, engines report IRR/NPV against it; when absent, engines report concluded value only."},"acquisitionCostsPercent":{"type":"number","minimum":0,"default":0,"description":"Closing costs at acquisition as a percent of purchase price, added to the initial outflow."},"dcf":{"$ref":"#/$defs/dcf"},"directCap":{"$ref":"#/$defs/directCap"},"salesComparison":{"$ref":"#/$defs/salesComparison"},"costApproach":{"$ref":"#/$defs/costApproach"},"reconciliation":{"$ref":"#/$defs/reconciliation"},"taxReassessment":{"$ref":"#/$defs/taxReassessment"},"notes":{"type":"string"}},"allOf":[{"if":{"properties":{"methods":{"type":"array","contains":{"const":"dcf"}}},"required":["methods"]},"then":{"required":["dcf"]}},{"if":{"properties":{"methods":{"type":"array","contains":{"const":"direct_cap"}}},"required":["methods"]},"then":{"required":["directCap"]}},{"if":{"properties":{"methods":{"type":"array","contains":{"const":"sales_comparison"}}},"required":["methods"]},"then":{"required":["salesComparison"]}},{"if":{"properties":{"methods":{"type":"array","contains":{"const":"cost"}}},"required":["methods"]},"then":{"required":["costApproach"]}}],"$defs":{"dcf":{"type":"object","required":["discountRatePercent","terminalValue"],"additionalProperties":false,"patternProperties":{"^x-":true},"oneOf":[{"required":["holdPeriodYears"],"not":{"required":["holdPeriodMonths"]}},{"required":["holdPeriodMonths"],"not":{"required":["holdPeriodYears"]}}],"properties":{"holdPeriodYears":{"type":"integer","minimum":1,"maximum":30,"description":"Hold period in whole years from analysisStartDate. Provide this or holdPeriodMonths, not both."},"holdPeriodMonths":{"type":"integer","minimum":1,"maximum":360,"description":"Hold period in months from analysisStartDate, for partial-year holds (e.g. exit timed to a lease event)."},"discountRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Annual discount rate applied to unlevered operating cash flows, in percent."},"reversionDiscountRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Separate annual discount rate for the reversion, where the shop rates terminal value risk differently. Defaults to discountRatePercent."},"discountTiming":{"type":"string","enum":["monthly","annual"],"default":"monthly","description":"monthly: end/mid-month cash flows discounted at the equivalent monthly rate ((1+r)^(1/12)-1). annual: end/mid-year aggregated cash flows discounted annually. Declared explicitly so every engine produces the identical NPV."},"periodConvention":{"type":"string","enum":["end","mid"],"default":"end","description":"Whether cash flows are discounted as received at period end or mid-period (common in appraisal DCF). The reversion is always discounted from the end of the final period."},"terminalValue":{"$ref":"#/$defs/terminalValue"},"notes":{"type":"string"}}},"terminalValue":{"type":"object","required":["method"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"How the gross reversion value is computed at the end of the hold.","properties":{"method":{"type":"string","enum":["direct_cap","exit_price_psf","fixed_value","grown_purchase_price"],"description":"direct_cap: capitalize terminal NOI per noiBasis at capRatePercent. exit_price_psf: exitPricePerSF × property.physical.buildingSF. fixed_value: the stated fixedValue. grown_purchase_price: purchasePrice compounded at annualAppreciationPercent over the hold (purchasePrice required)."},"capRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Terminal (reversion) cap rate, in percent. Required when method is direct_cap."},"noiBasis":{"type":"string","enum":["forward_year","trailing_year","stabilized_at_market"],"default":"forward_year","description":"NOI capitalized at exit. forward_year: the 12 months following sale (hold + 1), per the full assumption set. trailing_year: the 12 months preceding sale. stabilized_at_market: all space at market rent and structure as of the exit date — a fee-simple-style exit that strips any residual below-market leases out of the terminal NOI."},"deductBelowTheLineItems":{"type":"boolean","default":false,"description":"Capitalize NOI net of below-the-line items (conventionally capital reserves). Some buyers cap NOI after reserves; declared so engines agree."},"exitPricePerSF":{"type":"number","exclusiveMinimum":0,"description":"Gross exit value per building SF. Required when method is exit_price_psf."},"fixedValue":{"type":"number","exclusiveMinimum":0,"description":"Stated gross reversion value, USD. Required when method is fixed_value."},"annualAppreciationPercent":{"type":"number","description":"Annual appreciation applied to purchasePrice. Required when method is grown_purchase_price."},"sellingCostsPercent":{"type":"number","minimum":0,"default":0,"description":"Costs of sale as a percent of gross reversion value, deducted to reach net reversion."},"deductUnfundedObligations":{"type":"boolean","default":false,"description":"Deduct outstanding TI/LC and the value of remaining free rent on leases extending past the sale date from the gross reversion — the buyer-assumed-costs adjustment."},"notes":{"type":"string"}},"allOf":[{"if":{"properties":{"method":{"const":"direct_cap"}}},"then":{"required":["capRatePercent"]}},{"if":{"properties":{"method":{"const":"exit_price_psf"}}},"then":{"required":["exitPricePerSF"]}},{"if":{"properties":{"method":{"const":"fixed_value"}}},"then":{"required":["fixedValue"]}},{"if":{"properties":{"method":{"const":"grown_purchase_price"}}},"then":{"required":["annualAppreciationPercent"]}}]},"directCap":{"type":"object","required":["capRatePercent","noiBasis"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"capRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Overall capitalization rate, in percent."},"noiBasis":{"type":"string","enum":["year1","in_place","stabilized_at_market","trailing12","custom"],"description":"NOI to capitalize. year1: forward 12 months from analysisStartDate per the full assumption set. in_place: annualized contractual rent in force at analysisStartDate less annualized expenses, ignoring rollover and lease-up. stabilized_at_market: all space leased at market rent and structure — the fee-simple / lease-to-market basis, typically paired with markToMarket and nearTermAdjustments to walk back to leased-fee as-is value. trailing12: not computable from this file alone; provide customNOI alongside. custom: the stated customNOI."},"customNOI":{"type":"number","description":"Stated annual NOI, USD. Required when noiBasis is custom or trailing12."},"applyGeneralVacancy":{"type":"boolean","default":true,"description":"Whether marketAssumptions.generalVacancyPercent and creditLossPercent are applied in the basis NOI."},"deductBelowTheLineItems":{"type":"boolean","default":false,"description":"Capitalize NOI net of below-the-line items (conventionally capital reserves)."},"excludeExpenseIds":{"type":"array","items":{"type":"string"},"description":"expenseIds excluded from the capped NOI (e.g. an owner-specific expense a buyer would not inherit)."},"nearTermAdjustments":{"type":"object","required":["periodMonths"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Deduction of near-term costs from the capitalized value — the conventional bridge from a stabilized capped value to an as-is value. Engines compute scheduled costs within the period from the rent roll and market assumptions.","properties":{"periodMonths":{"type":"integer","exclusiveMinimum":0,"description":"Horizon over which near-term costs are deducted, in months from analysisStartDate (e.g. 18)."},"includeDowntimeLostRent":{"type":"boolean","default":true,"description":"Deduct gross rent (and recoveries) lost to vacancy and downtime within the period."},"includeFreeRent":{"type":"boolean","default":true,"description":"Deduct scheduled and modeled free rent within the period."},"includeTI":{"type":"boolean","default":true,"description":"Deduct unfunded and modeled tenant improvement costs within the period."},"includeLC":{"type":"boolean","default":true,"description":"Deduct unpaid and modeled leasing commissions within the period."},"discountRatePercent":{"type":"number","exclusiveMinimum":0,"description":"When present, deductions are taken at present value discounted at this annual rate; when omitted, at face value."},"notes":{"type":"string"}}},"markToMarket":{"type":"object","required":["discountRatePercent"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Leased-fee adjustment when capping a market-basis NOI: the present value of (contract − market) rent differentials on each lease through its expiration is added to (above-market) or deducted from (below-market) the capitalized value. Presence of this object enables the adjustment.","properties":{"discountRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Annual rate at which rent differentials are discounted."},"notes":{"type":"string"}}},"adjustments":{"type":"array","description":"Explicit lump-sum additions or deductions to the capitalized value: deferred maintenance, capital projects, excess land, entitlement value.","items":{"type":"object","required":["name","type","amount"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","minLength":1},"type":{"type":"string","enum":["deduction","addition"]},"amount":{"type":"number","exclusiveMinimum":0,"description":"USD, always positive; type carries the sign."},"category":{"type":"string","enum":["deferred_maintenance","capital_costs","leasing_costs","excess_land","entitlements","other"]},"notes":{"type":"string"}}}},"notes":{"type":"string"}},"allOf":[{"if":{"properties":{"noiBasis":{"enum":["custom","trailing12"]}},"required":["noiBasis"]},"then":{"required":["customNOI"]}}]},"salesComparison":{"type":"object","required":["unitBasis","comparables","concludedValuePerUnit"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"unitBasis":{"type":"string","enum":["building_sf","land_sf","land_acre"],"description":"Unit of comparison. building_sf for improved property; land_sf or land_acre for land-driven product (e.g. industrial outdoor storage)."},"comparables":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/saleComparable"}},"concludedValuePerUnit":{"type":"number","exclusiveMinimum":0,"description":"Concluded value per unitBasis unit after reconciling the adjusted comparables."},"indicatedValue":{"type":"number","exclusiveMinimum":0,"description":"Concluded value × subject units. Stated explicitly so files are self-checking; engines verify against concludedValuePerUnit."},"notes":{"type":"string","description":"Reconciliation narrative: which comps were weighted and why."}}},"saleComparable":{"type":"object","required":["salePrice","saleDate"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","description":"Identifier or address line for the comp."},"address":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"street1":{"type":"string"},"city":{"type":"string"},"state":{"type":"string","pattern":"^[A-Z]{2}$"}}},"salePrice":{"type":"number","exclusiveMinimum":0,"description":"USD."},"saleDate":{"type":"string","format":"date"},"buildingSF":{"type":"number","exclusiveMinimum":0},"landAcres":{"type":"number","exclusiveMinimum":0},"pricePerUnit":{"type":"number","exclusiveMinimum":0,"description":"Unadjusted price per the parent unitBasis. Stated for self-checking; derivable from salePrice and size."},"capRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Going-in cap rate at sale, if known — supports cap rate extraction for the income approach."},"occupancyPercentAtSale":{"type":"number","minimum":0,"maximum":100},"yearBuilt":{"type":"integer","minimum":1800,"maximum":2100},"clearHeightFt":{"type":"number","exclusiveMinimum":0},"condition":{"type":"string","description":"Free-text condition/quality note."},"propertyRights":{"type":"string","enum":["fee_simple","leased_fee","leasehold"],"description":"Interest conveyed in the comp sale."},"financingNotes":{"type":"string","description":"Non-market financing or other conditions-of-sale color."},"adjustments":{"type":"array","description":"Adjustments to the comp toward the subject, applied in listed order. Use either percent or amount per adjustment, not both.","items":{"type":"object","required":["factor"],"additionalProperties":false,"patternProperties":{"^x-":true},"oneOf":[{"required":["percentAdjustment"],"not":{"required":["amountPerUnitAdjustment"]}},{"required":["amountPerUnitAdjustment"],"not":{"required":["percentAdjustment"]}}],"properties":{"factor":{"type":"string","enum":["property_rights","financing","conditions_of_sale","market_conditions","location","size","age_condition","clear_height","loading","site_coverage","yard","other"],"description":"Element of comparison. market_conditions is the time adjustment."},"percentAdjustment":{"type":"number","description":"Signed percent, e.g. -5 adjusts the comp down 5%."},"amountPerUnitAdjustment":{"type":"number","description":"Signed USD per unitBasis unit."},"rationale":{"type":"string"}}}},"adjustedPricePerUnit":{"type":"number","exclusiveMinimum":0,"description":"Price per unit after adjustments. Stated for self-checking."},"source":{"type":"string","description":"Verification source, e.g. \"public record\", \"buyer's broker (confirmed)\"."},"notes":{"type":"string"}}},"costApproach":{"type":"object","required":["landValue","improvements"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"landValue":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"oneOf":[{"required":["amount"],"not":{"required":["perAcreAmount"]}},{"required":["perAcreAmount"],"not":{"required":["amount"]}}],"properties":{"amount":{"type":"number","exclusiveMinimum":0,"description":"Land value as if vacant, USD. Provide this or perAcreAmount, not both."},"perAcreAmount":{"type":"number","exclusiveMinimum":0,"description":"USD per acre, applied to property.siteAreaAcres."},"landComparables":{"type":"array","description":"Land sales supporting the conclusion.","items":{"type":"object","required":["salePrice","saleDate","landAcres"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string"},"salePrice":{"type":"number","exclusiveMinimum":0},"saleDate":{"type":"string","format":"date"},"landAcres":{"type":"number","exclusiveMinimum":0},"zoning":{"type":"string"},"notes":{"type":"string"}}}},"notes":{"type":"string"}}},"improvements":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"oneOf":[{"required":["replacementCostNew"],"not":{"required":["replacementCostNewPerSF"]}},{"required":["replacementCostNewPerSF"],"not":{"required":["replacementCostNew"]}}],"properties":{"replacementCostNew":{"type":"number","exclusiveMinimum":0,"description":"Direct cost of improvements, USD. Provide this or replacementCostNewPerSF, not both."},"replacementCostNewPerSF":{"type":"number","exclusiveMinimum":0,"description":"USD per building SF, applied to property.physical.buildingSF."},"costBasis":{"type":"string","enum":["replacement","reproduction"],"default":"replacement","description":"Replacement (modern equivalent utility) or reproduction (exact replica) cost."},"costSource":{"type":"string","description":"Basis of the cost estimate, e.g. a published cost service and section, or contractor budget."},"siteImprovementsCost":{"type":"number","minimum":0,"description":"Paving, fencing, yard lighting, rail spur — site work beyond the building shell, USD."},"indirectCostsPercent":{"type":"number","minimum":0,"description":"Soft costs (A&E, permits, financing, lease-up) as a percent of direct costs, if not already in the cost source."},"entrepreneurialProfitPercent":{"type":"number","minimum":0,"description":"Developer profit as a percent of total cost."}}},"depreciation":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Accrued depreciation on the improvements. Percent fields apply to replacement cost new (plus site improvements); the age-life inputs document how physical deterioration was derived.","properties":{"physicalDeteriorationPercent":{"type":"number","minimum":0,"maximum":100},"functionalObsolescencePercent":{"type":"number","minimum":0,"maximum":100,"description":"E.g. inadequate clear height or loading for the modern market."},"externalObsolescencePercent":{"type":"number","minimum":0,"maximum":100,"description":"Value loss from outside the property: market conditions, surrounding uses."},"effectiveAgeYears":{"type":"number","minimum":0,"description":"Age-life input behind physical deterioration."},"economicLifeYears":{"type":"number","exclusiveMinimum":0,"description":"Total economic life used in the age-life calculation."},"notes":{"type":"string"}}},"indicatedValue":{"type":"number","exclusiveMinimum":0,"description":"Land + depreciated improvements (+ profit). Stated for self-checking; engines verify against components."},"notes":{"type":"string"}}},"reconciliation":{"type":"object","required":["concludedValue"],"additionalProperties":false,"patternProperties":{"^x-":true},"description":"Final value conclusion across the approaches carried in this file.","properties":{"concludedValue":{"type":"number","exclusiveMinimum":0,"description":"USD."},"concludedValuePerSF":{"type":"number","exclusiveMinimum":0,"description":"Stated for self-checking against property.physical.buildingSF."},"primaryMethod":{"type":"string","enum":["dcf","direct_cap","sales_comparison","cost"],"description":"The approach given most weight."},"exposureTimeMonths":{"type":"number","minimum":0,"description":"Estimated exposure time supporting the conclusion (appraisal context)."},"marketingTimeMonths":{"type":"number","minimum":0},"notes":{"type":"string","description":"Reconciliation narrative: weighting rationale across approaches."}}},"taxReassessment":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"description":"Opt-in property-tax reassessment on transfer (e.g. California Proposition 13). Presence of this object enables it. Requires valuation.purchasePrice. Going-in: the reassessed property tax is set to the purchase price times the effective rate, in force from the analysis start. Reversion: the terminal cap is loaded by the tax rate so the hypothetical buyer's taxes reset to the sale price.","properties":{"effectiveTaxRatePercent":{"type":"number","exclusiveMinimum":0,"description":"Effective property-tax rate as a percent of assessed value per year (base rate plus direct assessments). If omitted, derived from the current property-tax expense divided by purchasePrice — which assumes the current taxes already reflect the purchase price (a weak default for a long-held asset)."},"reassessOnAcquisition":{"type":"boolean","default":true,"description":"Reset the property tax to purchasePrice x effective rate from the analysis start (affects operating NOI in every year)."},"reassessAtReversion":{"type":"boolean","default":true,"description":"Load the terminal cap rate by the effective tax rate so the exit value reflects the buyer's reassessment to the sale price (direct_cap terminal method only)."},"expenseId":{"type":"string","description":"expenseId of the reassessable property-tax line. Defaults to the single expenses item with category real_estate_taxes."}}}}},
});

const SCHEMAS_BY_ID = new Map();
for (const schema of Object.values(SCHEMAS)) {
  if (schema && typeof schema.$id === "string") {
    SCHEMAS_BY_ID.set(schema.$id, schema);
  }
}

// ------------------------------------------------------------------ JSON Schema Draft 2020-12 validator

const REGEX_CACHE = new Map();

function getRegExp(pattern) {
  let re = REGEX_CACHE.get(pattern);
  if (!re) {
    re = new RegExp(pattern);
    REGEX_CACHE.set(pattern, re);
  }
  return re;
}

function escapePointer(segment) {
  return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
}

function unescapePointer(segment) {
  return decodeURIComponent(segment).replace(/~1/g, "/").replace(/~0/g, "~");
}

function joinPointer(base, segment) {
  return `${base}/${escapePointer(segment)}`;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function matchesType(value, expected) {
  switch (expected) {
    case "null": return value === null;
    case "boolean": return typeof value === "boolean";
    case "object": return isPlainObject(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    default: return true;
  }
}

// ------------------------------------------------------------------ formats

// The date, date-time, email and uri checks below are copied from ajv-formats
// 3.0.1 (MIT License, Copyright (c) 2020 Evgeny Poberezkin), which `ore validate`
// uses, so both give the same verdict. Permission is hereby granted, free of
// charge, to any person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the Software without
// restriction, including without limitation the rights to use, copy, modify,
// merge, publish, distribute, sublicense, and/or sell copies of the Software,
// and to permit persons to whom the Software is furnished to do so, subject to
// the following conditions: the above copyright notice and this permission
// notice shall be included in all copies or substantial portions of the
// Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
// EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
// EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES
// OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
// ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
// DEALINGS IN THE SOFTWARE.

const DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
const DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const TIME = /^(\d\d):(\d\d):(\d\d(?:\.\d+)?)(z|([+-])(\d\d)(?::?(\d\d))?)?$/i;
const DATE_TIME_SEPARATOR = /t|\s/i;
const NOT_URI_FRAGMENT = /\/|:/;
const URI = /^(?:[a-z][a-z0-9+\-.]*:)(?:\/?\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:){0,1}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)|[Vv][0-9a-f]+\.[a-z0-9\-._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)|(?:[a-z0-9\-._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[a-z0-9\-._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)(?:\?(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[a-z0-9\-._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
const EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;

function isLeapYear(year) {
    // https://tools.ietf.org/html/rfc3339#appendix-C
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function date(str) {
    // full-date from http://tools.ietf.org/html/rfc3339#section-5.6
    const matches = DATE.exec(str);
    if (!matches)
        return false;
    const year = +matches[1];
    const month = +matches[2];
    const day = +matches[3];
    return (month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <= (month === 2 && isLeapYear(year) ? 29 : DAYS[month]));
}

function getTime(strictTimeZone) {
    return function time(str) {
        const matches = TIME.exec(str);
        if (!matches)
            return false;
        const hr = +matches[1];
        const min = +matches[2];
        const sec = +matches[3];
        const tz = matches[4];
        const tzSign = matches[5] === "-" ? -1 : 1;
        const tzH = +(matches[6] || 0);
        const tzM = +(matches[7] || 0);
        if (tzH > 23 || tzM > 59 || (strictTimeZone && !tz))
            return false;
        if (hr <= 23 && min <= 59 && sec < 60)
            return true;
        // leap second
        const utcMin = min - tzM * tzSign;
        const utcHr = hr - tzH * tzSign - (utcMin < 0 ? 1 : 0);
        return (utcHr === 23 || utcHr === -1) && (utcMin === 59 || utcMin === -1) && sec < 61;
    };
}

function getDateTime(strictTimeZone) {
    const time = getTime(strictTimeZone);
    return function date_time(str) {
        // http://tools.ietf.org/html/rfc3339#section-5.6
        const dateTime = str.split(DATE_TIME_SEPARATOR);
        return dateTime.length === 2 && date(dateTime[0]) && time(dateTime[1]);
    };
}

function uri(str) {
    // http://jmrware.com/articles/2009/uri_regexp/URI_regex.html + optional protocol + required "."
    return NOT_URI_FRAGMENT.test(str) && URI.test(str);
}

const FORMATS = {
  date,
  "date-time": getDateTime(true),
  email: (value) => EMAIL.test(value),
  uri,
};

function checkFormat(format, value) {
  return Object.hasOwn(FORMATS, format) ? FORMATS[format](value) : true;
}

function resolveRef(ref, currentRoot) {
  const hashIdx = ref.indexOf("#");
  const uriPart = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
  const fragment = hashIdx === -1 ? "" : ref.slice(hashIdx + 1);

  let targetRoot = currentRoot;
  if (uriPart) {
    if (Object.hasOwn(SCHEMAS, uriPart)) {
      targetRoot = SCHEMAS[uriPart];
    } else if (SCHEMAS_BY_ID.has(uriPart)) {
      targetRoot = SCHEMAS_BY_ID.get(uriPart);
    } else if (currentRoot && typeof currentRoot.$id === "string") {
      const resolved = new URL(uriPart, currentRoot.$id).href;
      targetRoot = SCHEMAS_BY_ID.get(resolved) ?? null;
    } else {
      targetRoot = null;
    }
  }
  if (!targetRoot) {
    throw new Error(`Unresolved schema $ref: ${ref}`);
  }

  let node = targetRoot;
  if (fragment) {
    if (!fragment.startsWith("/")) {
      throw new Error(`Unsupported $ref fragment: ${ref}`);
    }
    for (const rawSeg of fragment.slice(1).split("/")) {
      const seg = unescapePointer(rawSeg);
      if (node == null || typeof node !== "object" || !Object.hasOwn(node, seg)) {
        throw new Error(`Unresolved JSON Pointer in $ref: ${ref}`);
      }
      node = node[seg];
    }
  }
  return { schema: node, root: targetRoot };
}

function probeValid(instance, schema, rootSchema, instancePath) {
  const probeErrors = [];
  validateNode(instance, schema, rootSchema, instancePath, probeErrors);
  return probeErrors.length === 0;
}

function validateNode(instance, schema, rootSchema, instancePath, errors) {
  if (schema === true) return;
  if (schema === false) {
    errors.push({ instancePath, keyword: "false schema", message: "must NOT be valid" });
    return;
  }
  if (!isPlainObject(schema)) return;

  if (typeof schema.$ref === "string") {
    const target = resolveRef(schema.$ref, rootSchema);
    validateNode(instance, target.schema, target.root, instancePath, errors);
  }

  if (Object.hasOwn(schema, "const")) {
    if (!deepEqual(instance, schema.const)) {
      errors.push({
        instancePath,
        keyword: "const",
        message: `must be equal to constant ${JSON.stringify(schema.const)}`,
      });
    }
  }

  if (Array.isArray(schema.enum)) {
    if (!schema.enum.some((v) => deepEqual(instance, v))) {
      errors.push({
        instancePath,
        keyword: "enum",
        message: `must be equal to one of the allowed values`,
      });
    }
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(instance, t))) {
      errors.push({
        instancePath,
        keyword: "type",
        message: `must be ${allowed.join(" or ")}`,
      });
    }
  }

  if (typeof instance === "number" && Number.isFinite(instance)) {
    if (schema.minimum !== undefined && instance < schema.minimum) {
      errors.push({ instancePath, keyword: "minimum", message: `must be >= ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && instance > schema.maximum) {
      errors.push({ instancePath, keyword: "maximum", message: `must be <= ${schema.maximum}` });
    }
    if (schema.exclusiveMinimum !== undefined && instance <= schema.exclusiveMinimum) {
      errors.push({ instancePath, keyword: "exclusiveMinimum", message: `must be > ${schema.exclusiveMinimum}` });
    }
    if (schema.exclusiveMaximum !== undefined && instance >= schema.exclusiveMaximum) {
      errors.push({ instancePath, keyword: "exclusiveMaximum", message: `must be < ${schema.exclusiveMaximum}` });
    }
    if (schema.multipleOf !== undefined && schema.multipleOf > 0) {
      const quotient = instance / schema.multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
        errors.push({ instancePath, keyword: "multipleOf", message: `must be multiple of ${schema.multipleOf}` });
      }
    }
  }

  if (typeof instance === "string") {
    if (schema.minLength !== undefined || schema.maxLength !== undefined) {
      const len = [...instance].length;
      if (schema.minLength !== undefined && len < schema.minLength) {
        errors.push({ instancePath, keyword: "minLength", message: `must NOT have fewer than ${schema.minLength} characters` });
      }
      if (schema.maxLength !== undefined && len > schema.maxLength) {
        errors.push({ instancePath, keyword: "maxLength", message: `must NOT have more than ${schema.maxLength} characters` });
      }
    }
    if (typeof schema.pattern === "string" && !getRegExp(schema.pattern).test(instance)) {
      errors.push({ instancePath, keyword: "pattern", message: `must match pattern "${schema.pattern}"` });
    }
    if (typeof schema.format === "string" && !checkFormat(schema.format, instance)) {
      errors.push({ instancePath, keyword: "format", message: `must match format "${schema.format}"` });
    }
  }

  if (Array.isArray(instance)) {
    if (schema.minItems !== undefined && instance.length < schema.minItems) {
      errors.push({ instancePath, keyword: "minItems", message: `must NOT have fewer than ${schema.minItems} items` });
    }
    if (schema.maxItems !== undefined && instance.length > schema.maxItems) {
      errors.push({ instancePath, keyword: "maxItems", message: `must NOT have more than ${schema.maxItems} items` });
    }
    if (schema.uniqueItems === true) {
      let dup = false;
      for (let i = 0; i < instance.length && !dup; i++) {
        for (let j = i + 1; j < instance.length; j++) {
          if (deepEqual(instance[i], instance[j])) {
            dup = true;
            break;
          }
        }
      }
      if (dup) {
        errors.push({ instancePath, keyword: "uniqueItems", message: "must NOT have duplicate items" });
      }
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < instance.length; i++) {
        validateNode(instance[i], schema.items, rootSchema, joinPointer(instancePath, i), errors);
      }
    }
    if (schema.contains !== undefined) {
      let count = 0;
      for (let i = 0; i < instance.length; i++) {
        if (probeValid(instance[i], schema.contains, rootSchema, joinPointer(instancePath, i))) {
          count++;
        }
      }
      const minC = schema.minContains !== undefined ? schema.minContains : 1;
      if (count < minC) {
        errors.push({ instancePath, keyword: "contains", message: `must contain at least ${minC} valid item(s)` });
      }
      if (schema.maxContains !== undefined && count > schema.maxContains) {
        errors.push({ instancePath, keyword: "maxContains", message: `must contain at most ${schema.maxContains} valid item(s)` });
      }
    }
  }

  if (isPlainObject(instance)) {
    const keys = Object.keys(instance);

    if (Array.isArray(schema.required)) {
      for (const req of schema.required) {
        if (!Object.hasOwn(instance, req)) {
          errors.push({
            instancePath,
            keyword: "required",
            message: `must have required property '${req}'`,
          });
        }
      }
    }

    if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
      errors.push({ instancePath, keyword: "minProperties", message: `must NOT have fewer than ${schema.minProperties} properties` });
    }
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
      errors.push({ instancePath, keyword: "maxProperties", message: `must NOT have more than ${schema.maxProperties} properties` });
    }

    if (schema.propertyNames !== undefined) {
      for (const k of keys) {
        if (!probeValid(k, schema.propertyNames, rootSchema, instancePath)) {
          errors.push({
            instancePath: joinPointer(instancePath, k),
            keyword: "propertyNames",
            message: `property name '${k}' is invalid`,
          });
        }
      }
    }

    if (isPlainObject(schema.dependentRequired)) {
      for (const [prop, deps] of Object.entries(schema.dependentRequired)) {
        if (Object.hasOwn(instance, prop)) {
          for (const dep of deps) {
            if (!Object.hasOwn(instance, dep)) {
              errors.push({
                instancePath,
                keyword: "dependentRequired",
                message: `must have property '${dep}' when property '${prop}' is present`,
              });
            }
          }
        }
      }
    }

    const matchedKeys = new Set();
    if (isPlainObject(schema.properties)) {
      for (const [k, propSchema] of Object.entries(schema.properties)) {
        if (Object.hasOwn(instance, k)) {
          matchedKeys.add(k);
          validateNode(instance[k], propSchema, rootSchema, joinPointer(instancePath, k), errors);
        }
      }
    }

    if (isPlainObject(schema.patternProperties)) {
      const compiled = Object.entries(schema.patternProperties).map(([pat, patSchema]) => [getRegExp(pat), patSchema]);
      for (const k of keys) {
        for (const [re, patSchema] of compiled) {
          if (re.test(k)) {
            matchedKeys.add(k);
            validateNode(instance[k], patSchema, rootSchema, joinPointer(instancePath, k), errors);
          }
        }
      }
    }

    if (schema.additionalProperties !== undefined) {
      for (const k of keys) {
        if (matchedKeys.has(k)) continue;
        if (schema.additionalProperties === false) {
          errors.push({
            instancePath,
            keyword: "additionalProperties",
            message: `must NOT have additional properties ('${k}')`,
          });
        } else if (schema.additionalProperties !== true) {
          validateNode(instance[k], schema.additionalProperties, rootSchema, joinPointer(instancePath, k), errors);
        }
      }
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      validateNode(instance, sub, rootSchema, instancePath, errors);
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((sub) => probeValid(instance, sub, rootSchema, instancePath));
    if (!matched) {
      errors.push({ instancePath, keyword: "anyOf", message: "must match a schema in anyOf" });
    }
  }

  if (Array.isArray(schema.oneOf)) {
    let matchCount = 0;
    for (const sub of schema.oneOf) {
      if (probeValid(instance, sub, rootSchema, instancePath)) matchCount++;
    }
    if (matchCount !== 1) {
      errors.push({
        instancePath,
        keyword: "oneOf",
        message: "must match exactly one schema in oneOf",
      });
    }
  }

  if (schema.not !== undefined) {
    if (probeValid(instance, schema.not, rootSchema, instancePath)) {
      errors.push({ instancePath, keyword: "not", message: "must NOT be valid" });
    }
  }

  if (schema.if !== undefined) {
    if (probeValid(instance, schema.if, rootSchema, instancePath)) {
      if (schema.then !== undefined) {
        validateNode(instance, schema.then, rootSchema, instancePath, errors);
      }
    } else if (schema.else !== undefined) {
      validateNode(instance, schema.else, rootSchema, instancePath, errors);
    }
  }
}

export function validateSchema(deal, rootSchemaName = "ore.schema.json") {
  const rootSchema = SCHEMAS[rootSchemaName];
  if (!rootSchema) {
    throw new Error(`Unknown root schema: ${rootSchemaName}`);
  }
  const errors = [];
  validateNode(deal, rootSchema, rootSchema, "", errors);
  return { valid: errors.length === 0, errors };
}

// ------------------------------------------------------------------ lint
//
// Cross-field rules (references, unique ids, option fields) live here because
// JSON Schema cannot express them. Ids, severities, and JSON Pointers are the
// conformance contract in spec/validation.md, locked by engine/golden/invalid/.
const RENEWAL_ONLY_FIELDS = ["renewalTermMonths", "renewalCount", "rentBasis", "fixedRent", "percentOfMarket"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function jsonPointer(segments) {
    const enc = (s) => s.replace(/~/g, "~0").replace(/\//g, "~1");
    return "/" + segments.map((s) => enc(String(s))).join("/");
}
function lintIssue(severity, code, message, path) {
    const problem = { severity, code, message };
    if (path !== undefined)
        problem.path = path;
    return problem;
}
// Whole-mix rules: the two unit counts agree, the deductions leave some rent,
// and general vacancy covers the units vacant today.
function unitMixIssues(d, unitMix) {
    const out = [];
    let units = 0, occupied = 0, physical = 0;
    for (const u of unitMix) {
        if (typeof u?.unitCount !== "number" || typeof u.occupiedUnits !== "number")
            return out;
        units += u.unitCount;
        occupied += u.occupiedUnits;
        if (!u.leaseUp)
            physical += u.unitCount; // a type in lease-up is vacant by design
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
    if (vacancy)
        out.push(lintIssue("warning", "unit_mix_vacancy_uncovered", vacancy, "/rentRoll/unitMix"));
    return out;
}
/** Effective unit count: property.physical.unitCount if positive, else sum of rentRoll.unitMix[].unitCount. */
function effectiveUnitCount(deal) {
    const phys = deal.property?.physical?.unitCount;
    if (typeof phys === "number" && phys > 0)
        return phys;
    const um = deal.rentRoll?.unitMix;
    if (Array.isArray(um) && um.length > 0) {
        let s = 0;
        for (const u of um)
            if (typeof u?.unitCount === "number")
                s += u.unitCount;
        if (s > 0)
            return s;
    }
    return null;
}
/** Message when general vacancy does not cover the units vacant at asOfDate; null when it does. */
function unitVacancyUncovered(totalUnits, occupiedUnits, gvPercent) {
    const vacant = totalUnits - occupiedUnits;
    if (vacant <= 0)
        return null;
    const physical = (vacant / totalUnits) * 100;
    if (gvPercent >= physical - 1e-9)
        return null;
    return `${vacant} of ${totalUnits} units are vacant (physical vacancy ${Math.round(physical * 100) / 100}%), but marketAssumptions.generalVacancyPercent is ${Math.round(gvPercent * 100) / 100}%. Vacant units are not leased up in the model: they are assumed to earn rent, and only generalVacancyPercent deducts vacancy.`;
}
function leasingProfilesOf(deal) {
    const profiles = deal.marketAssumptions?.leasingProfiles;
    if (profiles == null || typeof profiles !== "object" || Array.isArray(profiles))
        return null;
    return profiles;
}
function expenseIdsOf(deal) {
    const ids = new Set();
    const items = deal.expenses?.items;
    if (!Array.isArray(items))
        return ids;
    for (const item of items) {
        if (item && typeof item.expenseId === "string")
            ids.add(item.expenseId);
    }
    return ids;
}
export function lint(deal) {
    const problems = [];
    if (typeof deal !== "object" || deal == null || Array.isArray(deal)) {
        return [lintIssue("error", "not_object", "File is not a JSON object.", "/")];
    }
    const d = deal;
    if (!d.formatVersion)
        problems.push(lintIssue("error", "missing", "formatVersion is required.", "/formatVersion"));
    else if (!/^0\.1\.\d+$/.test(d.formatVersion))
        problems.push(lintIssue("error", "version", `formatVersion ${d.formatVersion} is not 0.1.x.`, "/formatVersion"));
    if (!d.property)
        problems.push(lintIssue("error", "missing", "property module is required.", "/property"));
    else if (!d.property.physical?.buildingSF)
        problems.push(lintIssue("error", "missing", "property.physical.buildingSF is required.", "/property/physical/buildingSF"));
    const profiles = leasingProfilesOf(d);
    const expenseIds = expenseIdsOf(d);
    const seenLeaseIds = new Map();
    if (!d.rentRoll)
        problems.push(lintIssue("error", "missing", "rentRoll module is required.", "/rentRoll"));
    else {
        if (!d.rentRoll.asOfDate)
            problems.push(lintIssue("error", "missing", "rentRoll.asOfDate is required.", "/rentRoll/asOfDate"));
        const leases = Array.isArray(d.rentRoll.leases) ? d.rentRoll.leases : [];
        leases.forEach((l, i) => {
            if (l == null || typeof l !== "object")
                return;
            for (const f of ["leaseId", "tenant", "leasedSF", "commencementDate", "expirationDate", "baseRent", "reimbursement"]) {
                if (l[f] == null)
                    problems.push(lintIssue("error", "missing", `leases[${i}] missing ${f}.`, jsonPointer(["rentRoll", "leases", i, f])));
            }
            if (typeof l.leaseId === "string") {
                const path = jsonPointer(["rentRoll", "leases", i, "leaseId"]);
                const first = seenLeaseIds.get(l.leaseId);
                if (first !== undefined) {
                    problems.push(lintIssue("error", "lease_id_duplicate", `leaseId "${l.leaseId}" is duplicated (also at ${first}).`, path));
                }
                else {
                    seenLeaseIds.set(l.leaseId, path);
                }
            }
            if (typeof l.spaceType === "string") {
                const issue = spaceTypeIssue(l.spaceType, profiles, jsonPointer(["rentRoll", "leases", i, "spaceType"]));
                if (issue)
                    problems.push(issue);
            }
            const excluded = l.reimbursement?.excludedExpenses;
            if (Array.isArray(excluded)) {
                excluded.forEach((id, j) => {
                    if (typeof id !== "string" || expenseIds.has(id))
                        return;
                    problems.push(lintIssue("error", "expense_ref_unknown", `excludedExpenses "${id}" does not match an expenses.items expenseId.`, jsonPointer(["rentRoll", "leases", i, "reimbursement", "excludedExpenses", j])));
                });
            }
            const options = l.options;
            if (Array.isArray(options)) {
                options.forEach((opt, j) => {
                    if (opt == null || typeof opt !== "object")
                        return;
                    const base = ["rentRoll", "leases", i, "options", j];
                    if (opt.type !== "renewal") {
                        for (const field of RENEWAL_ONLY_FIELDS) {
                            if (opt[field] != null) {
                                problems.push(lintIssue("error", "option_field_mismatch", `${field} is only valid on a renewal option (type is "${opt.type ?? "missing"}").`, jsonPointer([...base, field])));
                            }
                        }
                    }
                    else {
                        if (opt.rentBasis === "fixed" && opt.fixedRent == null) {
                            problems.push(lintIssue("error", "option_rent_incomplete", `rentBasis "fixed" requires fixedRent.`, jsonPointer([...base, "fixedRent"])));
                        }
                        if (opt.rentBasis === "percent_of_market" && opt.percentOfMarket == null) {
                            problems.push(lintIssue("error", "option_rent_incomplete", `rentBasis "percent_of_market" requires percentOfMarket.`, jsonPointer([...base, "percentOfMarket"])));
                        }
                    }
                    if (opt.type !== "termination" && opt.terminationFee != null) {
                        problems.push(lintIssue("error", "option_field_mismatch", `terminationFee is only valid on a termination option (type is "${opt.type ?? "missing"}").`, jsonPointer([...base, "terminationFee"])));
                    }
                });
            }
            // contractRate() takes the last step whose startDate has passed, in array
            // order, so an out-of-order schedule silently prices the wrong rent.
            const schedule = l.baseRent?.schedule;
            if (Array.isArray(schedule)) {
                let prev = null;
                schedule.forEach((step, j) => {
                    const start = step?.startDate;
                    if (typeof start !== "string" || !ISO_DATE.test(start))
                        return;
                    if (prev !== null && start <= prev) {
                        problems.push(lintIssue("error", "rent_steps_unordered", `Rent step startDate ${start} is not after an earlier step's ${prev}; steps must be in strictly ascending startDate order.`, jsonPointer(["rentRoll", "leases", i, "baseRent", "schedule", j, "startDate"])));
                    }
                    if (prev === null || start > prev)
                        prev = start;
                });
            }
        });
        const vacant = d.rentRoll.vacantSuites;
        if (Array.isArray(vacant)) {
            vacant.forEach((suite, i) => {
                if (suite == null || typeof suite !== "object" || typeof suite.spaceType !== "string")
                    return;
                const issue = spaceTypeIssue(suite.spaceType, profiles, jsonPointer(["rentRoll", "vacantSuites", i, "spaceType"]));
                if (issue)
                    problems.push(issue);
            });
        }
        const unitMix = d.rentRoll.unitMix;
        if (!Array.isArray(d.rentRoll.leases) && !Array.isArray(unitMix)) {
            problems.push(lintIssue("error", "missing", "rentRoll must include leases or unitMix.", "/rentRoll"));
        }
        if (Array.isArray(unitMix)) {
            const seenUnitTypeIds = new Map();
            unitMix.forEach((u, i) => {
                if (u == null || typeof u !== "object")
                    return;
                for (const f of ["unitTypeId", "name", "unitCount", "occupiedUnits", "inPlaceRentPerUnitPerMonth", "marketRentPerUnitPerMonth"]) {
                    if (u[f] == null)
                        problems.push(lintIssue("error", "missing", `unitMix[${i}] missing ${f}.`, jsonPointer(["rentRoll", "unitMix", i, f])));
                }
                if (typeof u.unitTypeId === "string") {
                    const path = jsonPointer(["rentRoll", "unitMix", i, "unitTypeId"]);
                    const first = seenUnitTypeIds.get(u.unitTypeId);
                    if (first !== undefined) {
                        problems.push(lintIssue("error", "unit_type_id_duplicate", `unitTypeId "${u.unitTypeId}" is duplicated (also at ${first}).`, path));
                    }
                    else {
                        seenUnitTypeIds.set(u.unitTypeId, path);
                    }
                }
                if (typeof u.occupiedUnits === "number" && typeof u.unitCount === "number" && u.occupiedUnits > u.unitCount) {
                    problems.push(lintIssue("error", "occupied_exceeds_unit_count", `occupiedUnits (${u.occupiedUnits}) exceeds unitCount (${u.unitCount}).`, jsonPointer(["rentRoll", "unitMix", i, "occupiedUnits"])));
                }
                const at = (...p) => jsonPointer(["rentRoll", "unitMix", i, ...p]);
                const isDate = (v) => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(v);
                const count = (v, min) => typeof v === "number" && Number.isInteger(v) && v >= min;
                const lu = u.leaseUp, rn = u.renovation;
                const restricted = u.rentRestriction === "affordable" || u.rentRestriction === "rent_controlled";
                if (lu && rn)
                    problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] has both leaseUp and renovation; a unit type takes one schedule.`, at("renovation")));
                if ((lu || rn) && restricted)
                    problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] is rent restricted, so it cannot carry a lease-up or renovation schedule (restricted units are held at in-place rent).`, at(lu ? "leaseUp" : "renovation")));
                if (lu) {
                    if (!isDate(lu.startDate))
                        problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].leaseUp.startDate must be YYYY-MM or YYYY-MM-DD.`, at("leaseUp", "startDate")));
                    if (!count(lu.unitsPerMonth, 1))
                        problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].leaseUp.unitsPerMonth must be a whole number of units, at least 1.`, at("leaseUp", "unitsPerMonth")));
                    if (lu.concessionMonths != null && !count(lu.concessionMonths, 0))
                        problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].leaseUp.concessionMonths must be a whole number of months (0 or more).`, at("leaseUp", "concessionMonths")));
                    const sp = lu.stabilizedOccupancyPercent;
                    if (sp != null && !(typeof sp === "number" && sp > 0 && sp <= 100))
                        problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].leaseUp.stabilizedOccupancyPercent must be above 0 and at most 100.`, at("leaseUp", "stabilizedOccupancyPercent")));
                    if (typeof u.occupiedUnits === "number" && u.occupiedUnits > 0)
                        problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}] is in lease-up, so occupiedUnits must be 0; units already occupied belong in another unit type.`, at("occupiedUnits")));
                }
                if (rn) {
                    if (!isDate(rn.startDate))
                        problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].renovation.startDate must be YYYY-MM or YYYY-MM-DD.`, at("renovation", "startDate")));
                    if (!count(rn.unitsPerMonth, 1))
                        problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.unitsPerMonth must be a whole number of units, at least 1.`, at("renovation", "unitsPerMonth")));
                    if (!count(rn.totalUnits, 1))
                        problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.totalUnits must be a whole number of units, at least 1.`, at("renovation", "totalUnits")));
                    else if (typeof u.unitCount === "number" && rn.totalUnits > u.unitCount)
                        problems.push(lintIssue("error", "unit_mix_schedule", `unitMix[${i}].renovation.totalUnits (${rn.totalUnits}) exceeds unitCount (${u.unitCount}).`, at("renovation", "totalUnits")));
                    if (!count(rn.downtimeMonths, 0))
                        problems.push(lintIssue("error", "unit_mix_month_count", `unitMix[${i}].renovation.downtimeMonths must be a whole number of months (0 or more); a fraction is not modeled.`, at("renovation", "downtimeMonths")));
                }
            });
            problems.push(...unitMixIssues(d, unitMix));
        }
    }
    const items = d.expenses?.items;
    if (Array.isArray(items)) {
        const seenExpenseIds = new Map();
        const effUnits = effectiveUnitCount(d);
        items.forEach((item, i) => {
            if (item == null || typeof item !== "object")
                return;
            if (typeof item.expenseId === "string") {
                const path = jsonPointer(["expenses", "items", i, "expenseId"]);
                const first = seenExpenseIds.get(item.expenseId);
                if (first !== undefined) {
                    problems.push(lintIssue("error", "expense_id_duplicate", `expenseId "${item.expenseId}" is duplicated (also at ${first}).`, path));
                }
                else {
                    seenExpenseIds.set(item.expenseId, path);
                }
            }
            if (item.amountUnit === "per_unit_per_year" && (effUnits == null || effUnits <= 0)) {
                problems.push(lintIssue("error", "per_unit_without_unit_count", `amountUnit "per_unit_per_year" requires property.physical.unitCount or rentRoll.unitMix[].`, jsonPointer(["expenses", "items", i, "amountUnit"])));
            }
        });
    }
    problems.push(...rolloverProfileIssues(profiles));
    const excludeExpenseIds = d.valuation?.directCap?.excludeExpenseIds;
    if (Array.isArray(excludeExpenseIds)) {
        excludeExpenseIds.forEach((id, i) => {
            if (typeof id !== "string" || expenseIds.has(id))
                return;
            problems.push(lintIssue("error", "expense_ref_unknown", `excludeExpenseIds "${id}" does not match an expenses.items expenseId.`, jsonPointer(["valuation", "directCap", "excludeExpenseIds", i])));
        });
    }
    const taxExpenseId = d.valuation?.taxReassessment?.expenseId;
    if (typeof taxExpenseId === "string" && !expenseIds.has(taxExpenseId)) {
        problems.push(lintIssue("error", "expense_ref_unknown", `taxReassessment.expenseId "${taxExpenseId}" does not match an expenses.items expenseId.`, "/valuation/taxReassessment/expenseId"));
    }
    problems.push(...otherIncomeIssues(d));
    problems.push(...enumIssues(d));
    problems.push(...unusedProfileIssues(d, profiles));
    if (!d.marketAssumptions)
        problems.push(lintIssue("warning", "advice", "No marketAssumptions: rollover, lease-up, and stabilized values cannot be modeled.", "/marketAssumptions"));
    if (!d.valuation)
        problems.push(lintIssue("warning", "advice", "No valuation module: engine reports operating metrics only.", "/valuation"));
    return problems;
}
// The enums the engine computes from. An unrecognised value here does not
// fail loudly in the arithmetic: it falls through a switch and prices NaN or
// a default. JSON Schema rejects it too, but a reader that runs lint() alone
// (the viewer) would otherwise see a quiet wrong number. Paths use "*" for
// array items and "{}" for the values of a keyed map. engine/golden/run-lint.mjs
// checks each list against the schema enum named in `schema`.
export const COMPUTED_ENUMS = [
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
function snakeCase(v) {
    return v.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").toLowerCase();
}
function enumIssues(d) {
    const problems = [];
    for (const rule of COMPUTED_ENUMS) {
        const visit = (node, i, at) => {
            if (node == null || typeof node !== "object")
                return;
            const seg = rule.path[i];
            const last = i === rule.path.length - 1;
            if (seg === "*" || seg === "{}") {
                if (seg === "*" ? !Array.isArray(node) : Array.isArray(node))
                    return;
                const entries = Array.isArray(node) ? node.map((v, k) => [k, v]) : Object.entries(node);
                for (const [k, v] of entries)
                    visit(v, i + 1, [...at, k]);
                return;
            }
            const value = node[seg];
            if (!last) {
                visit(value, i + 1, [...at, seg]);
                return;
            }
            if (value == null || (typeof value === "string" && rule.values.includes(value)))
                return;
            const suggestion = typeof value === "string" ? snakeCase(value) : null;
            const hint = suggestion && suggestion !== value && rule.values.includes(suggestion) ? ` Use "${suggestion}".` : "";
            problems.push(lintIssue("error", "enum_value_unknown", `${seg} ${JSON.stringify(value)} is not a recognised value.${hint} Allowed: ${rule.values.join(", ")}.`, jsonPointer([...at, seg])));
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
function otherIncomeIssues(d) {
    const out = [];
    const lines = d.rentRoll?.otherIncome;
    if (!Array.isArray(lines))
        return out;
    const start = d.valuation?.analysisStartDate ?? d.rentRoll.asOfDate;
    lines.forEach((line, i) => {
        if (line == null || typeof line !== "object")
            return;
        if (typeof line.amount === "number" && line.amount <= 0) {
            out.push(lintIssue(line.amount < 0 ? "error" : "warning", "other_income_amount", line.amount < 0
                ? `otherIncome[${i}] amount ${line.amount} is negative. Income is stated as a positive amount; put a cost in expenses.`
                : `otherIncome[${i}] amount is zero, so the line adds nothing. Remove it or state the amount.`, jsonPointer(["rentRoll", "otherIncome", i, "amount"])));
        }
        if (typeof line.endsOn === "string" && ISO_DATE.test(line.endsOn) && typeof start === "string" && ISO_DATE.test(start) && line.endsOn.slice(0, 7) < start.slice(0, 7)) {
            out.push(lintIssue("warning", "other_income_ended", `otherIncome[${i}] endsOn ${line.endsOn} is before the analysis start ${start}, so the line contributes nothing. Remove it or correct the date.`, jsonPointer(["rentRoll", "otherIncome", i, "endsOn"])));
        }
        const unit = typeof line.amountUnit === "string" ? line.amountUnit : "";
        const perUnit = unit.startsWith("per_unit_") || unit.startsWith("per_occupied_unit_");
        const mix = Array.isArray(d.rentRoll.unitMix) ? d.rentRoll.unitMix : [];
        const at = (f) => jsonPointer(["rentRoll", "otherIncome", i, f]);
        if (!perUnit && (line.unitTypeId != null || line.takeRatePercent != null)) {
            out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] sets ${line.unitTypeId != null ? "unitTypeId" : "takeRatePercent"} with amountUnit "${unit}". They apply to a per-unit amountUnit only; use per_unit_per_month or drop the field.`, at(line.unitTypeId != null ? "unitTypeId" : "takeRatePercent")));
        }
        if (typeof line.takeRatePercent === "number" && (line.takeRatePercent < 0 || line.takeRatePercent > 100)) {
            out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] takeRatePercent ${line.takeRatePercent} is outside 0 to 100. State the share of units that pay as a percent.`, at("takeRatePercent")));
        }
        if (perUnit) {
            if (typeof line.unitTypeId === "string" && !mix.some((t) => t?.unitTypeId === line.unitTypeId)) {
                out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] unitTypeId "${line.unitTypeId}" matches no rentRoll.unitMix[] unit type.`, at("unitTypeId")));
            }
            else if (unit.startsWith("per_occupied_unit_") && mix.length === 0) {
                out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] is per occupied unit but the file has no rentRoll.unitMix[], so there is no occupied unit count. Add the unit mix or state a total.`, at("amountUnit")));
            }
            else if (unit.startsWith("per_unit_") && line.unitTypeId == null && effectiveUnitCount(d) == null) {
                out.push(lintIssue("error", "other_income_unit_basis", `otherIncome[${i}] is per unit but the file has no unit count. Set property.physical.unitCount or add rentRoll.unitMix[], or state a total.`, at("amountUnit")));
            }
            if (unit.startsWith("per_occupied_unit_") && line.subjectToGeneralVacancy !== false) {
                out.push(lintIssue("warning", "other_income_occupied_vacancy", `otherIncome[${i}] counts occupied units only, and general vacancy also applies to it, so vacancy is taken twice. Set subjectToGeneralVacancy to false, or state the line per unit.`, at("subjectToGeneralVacancy")));
            }
        }
    });
    return out;
}
function rolloverProfileIssues(profiles) {
    const out = [];
    if (profiles == null)
        return out;
    for (const [key, prof] of Object.entries(profiles)) {
        const target = prof?.rolloverProfile;
        if (typeof target !== "string")
            continue;
        const path = jsonPointer(["marketAssumptions", "leasingProfiles", key, "rolloverProfile"]);
        if (!Object.hasOwn(profiles, target)) {
            out.push(lintIssue("error", "rollover_profile_unknown", `rolloverProfile "${target}" is not a key of marketAssumptions.leasingProfiles. Profiles in this file: ${Object.keys(profiles).join(", ")}.`, path));
            continue;
        }
        const onward = profiles[target]?.rolloverProfile;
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
function unusedProfileIssues(d, profiles) {
    if (profiles == null)
        return [];
    const keys = Object.keys(profiles);
    if (keys.length < 2)
        return [];
    const used = new Set();
    const spaces = [
        ...(Array.isArray(d.rentRoll?.leases) ? d.rentRoll.leases : []),
        ...(Array.isArray(d.rentRoll?.vacantSuites) ? d.rentRoll.vacantSuites : []),
    ];
    for (const sp of spaces) {
        if (sp == null || typeof sp !== "object")
            continue;
        const st = sp.spaceType;
        if (typeof st === "string") {
            if (Object.hasOwn(profiles, st))
                used.add(st);
        }
        else
            used.add(keys[0]); // no spaceType: the first profile
    }
    for (const k of [...used]) {
        const target = profiles[k]?.rolloverProfile;
        if (typeof target === "string")
            used.add(target);
    }
    return keys.filter((k) => !used.has(k)).map((k) => lintIssue("warning", "leasing_profile_unused", `Leasing profile "${k}" is not used: no lease or vacant suite has spaceType "${k}", and no profile in use names it as its rolloverProfile.`, jsonPointer(["marketAssumptions", "leasingProfiles", k])));
}
function spaceTypeIssue(spaceType, profiles, path) {
    if (profiles == null) {
        return lintIssue("warning", "space_type_without_profiles", `Space type "${spaceType}" cannot be matched: the file has no marketAssumptions.leasingProfiles, so it is descriptive only.`, path);
    }
    if (Object.hasOwn(profiles, spaceType))
        return null;
    return lintIssue("error", "space_type_unknown", `Space type "${spaceType}" is not a key of marketAssumptions.leasingProfiles. Profiles in this file: ${Object.keys(profiles).join(", ") || "(none)"}.`, path);
}

// ------------------------------------------------------------------ unified validation API

function isLintError(p) {
  return p.severity ? p.severity === "error" : p.code !== "advice";
}

function formatProblem(p) {
  return `${p.code}: ${p.path ? p.path + " " : ""}${p.message}`;
}

function jsonErrorMessage(e) {
  return `Not valid JSON: ${e.message}. A .ore file is standard JSON — check for trailing commas or comments.`;
}

// Accepts the JSON text of a .ore file or the already parsed value. A string is
// parsed once; text that is not JSON is reported in parseError, never thrown.
export function validate(input) {
  let deal = input;
  if (typeof input === "string") {
    try {
      deal = JSON.parse(input);
    } catch (e) {
      return {
        valid: false,
        schemaValid: false,
        parseError: jsonErrorMessage(e),
        schemaErrors: [],
        schemaErrorDetails: [],
        problems: [],
        errors: [],
        warnings: [],
      };
    }
  }
  return validateParsed(deal);
}

// A file is parsed exactly once: a string here is a JSON value, not text to parse.
function validateParsed(deal) {
  const schemaResult = validateSchema(deal);
  const schemaErrors = schemaResult.errors.map((e) => `${e.instancePath || "/"} ${e.message}`);
  const problems = lint(deal);
  const errors = problems.filter(isLintError);
  const warnings = problems.filter((p) => !isLintError(p));
  return {
    valid: schemaResult.valid && errors.length === 0,
    schemaValid: schemaResult.valid,
    parseError: null,
    schemaErrors,
    schemaErrorDetails: schemaResult.errors,
    problems,
    errors,
    warnings,
  };
}

// ------------------------------------------------------------------ CLI (Node built-ins loaded only when run directly)

async function runCli(argv) {
  const [fs, path, proc] = await Promise.all([
    import("node:fs"),
    import("node:path"),
    import("node:process"),
  ]);

  const usage = `ORE standalone validator v${STANDALONE_VERSION} (engine v${ENGINE_VERSION}, zero dependencies)

Usage:
  node ore-validate-standalone.mjs <file.ore | dir> [...] [--json]
  node ore-validate-standalone.mjs --version
  node ore-validate-standalone.mjs --help

Exit codes:
  0  All files pass schema and cross-field lint validation
  1  One or more files failed validation
  2  CLI usage or file-not-found error`;

  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`ore-validate-standalone ${STANDALONE_VERSION} (engine ${ENGINE_VERSION})`);
    proc.exit(0);
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(usage);
    proc.exit(argv.length === 0 ? 2 : 0);
  }

  const asJson = argv.includes("--json");
  let targets = argv.filter((a) => a !== "--json");
  if (targets[0] === "validate" && targets.length > 1 && !fs.existsSync(targets[0])) {
    targets = targets.slice(1);
  }
  const unknownFlags = targets.filter((a) => a.startsWith("-"));
  if (unknownFlags.length > 0) {
    console.error(`error: Unknown option: ${unknownFlags[0]}`);
    proc.exit(2);
  }
  if (targets.length === 0) {
    console.error("error: validate needs at least one .ore file or directory.");
    proc.exit(2);
  }

  const files = [];
  for (const target of targets) {
    let st;
    try {
      st = fs.statSync(target);
    } catch {
      console.error(`error: No such file or directory: ${target}`);
      proc.exit(2);
    }
    if (st.isDirectory()) {
      const found = fs
        .readdirSync(target)
        .filter((f) => f.endsWith(".ore") || f.endsWith(".ore.json"))
        .sort();
      if (found.length === 0) {
        console.error(`error: No .ore files in directory: ${target}`);
        proc.exit(2);
      }
      files.push(...found.map((f) => path.join(target, f)));
    } else {
      files.push(target);
    }
  }

  let failures = 0;
  const jsonResults = [];

  for (const filePath of files) {
    const name = path.basename(filePath);
    let deal;
    let parseError = null;
    try {
      deal = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (e) {
      parseError = jsonErrorMessage(e);
    }

    const result = parseError
      ? { valid: false, schemaValid: false, schemaErrors: [], problems: [], errors: [], warnings: [] }
      : validateParsed(deal);

    if (!result.valid) failures++;

    if (asJson) {
      jsonResults.push({
        file: name,
        path: filePath,
        valid: result.valid,
        schemaValid: result.schemaValid,
        parseError,
        schemaErrors: result.schemaErrors,
        problems: result.problems,
      });
    } else {
      if (!result.valid) {
        console.error(`FAIL  ${name}`);
        if (parseError) console.error(`      ${parseError}`);
        for (const e of result.schemaErrors) console.error(`      schema: ${e}`);
        for (const p of result.errors) console.error(`      ${formatProblem(p)}`);
      } else {
        console.log(`PASS  ${name}`);
      }
      for (const p of result.warnings) {
        console.log(`      ${formatProblem(p)}`);
      }
    }
  }

  if (asJson) {
    console.log(JSON.stringify(jsonResults.length === 1 ? jsonResults[0] : jsonResults, null, 2));
  }
  proc.exit(failures === 0 ? 0 : 1);
}

if (typeof process !== "undefined" && Array.isArray(process.argv) && process.argv[1]) {
  const [{ fileURLToPath }, { realpathSync }] = await Promise.all([
    import("node:url"),
    import("node:fs"),
  ]);
  let isMain = false;
  try {
    isMain = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    isMain = false;
  }
  if (isMain) {
    await runCli(process.argv.slice(2));
  }
}
