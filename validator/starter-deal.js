// Synthetic starter inputs shared by the CLI and browser viewer.
export function createStarterDeal(now = new Date()) {
  const generatedAt = now.toISOString();
  const first = generatedAt.slice(0, 8) + "01";
  const expiration = new Date(Date.UTC(now.getUTCFullYear() + 5, now.getUTCMonth(), 0));
  return {
    $schema: "https://oreformat.org/schema/0.1.0/ore.schema.json",
    formatVersion: "0.1.0",
    property: {
      name: "New property", propertyType: "industrial", tenancy: "single",
      address: { street1: "1 Main St", city: "City", state: "CA", postalCode: "90001", country: "US" },
      physical: { buildingSF: 50000 },
    },
    rentRoll: {
      asOfDate: first,
      leases: [{
        leaseId: "L-1", tenant: { name: "Tenant name" }, leasedSF: 50000,
        commencementDate: first, expirationDate: expiration.toISOString().slice(0, 10),
        baseRent: { unit: "per_sf_per_month", schedule: [{ startDate: first, amount: 1.25 }] },
        escalation: { type: "fixed_percent", rate: 3, frequencyMonths: 12 },
        reimbursement: { structure: "nnn" },
      }],
    },
    expenses: {
      items: [
        { expenseId: "E-TAX", name: "Real Estate Taxes", category: "real_estate_taxes", amount: 2.0, amountUnit: "per_sf_per_year", recoverable: true },
        { expenseId: "E-INS", name: "Insurance", category: "insurance", amount: 0.3, amountUnit: "per_sf_per_year", recoverable: true },
        { expenseId: "E-CAM", name: "Common Area Maintenance", category: "cam", amount: 0.5, amountUnit: "per_sf_per_year", recoverable: true },
        { expenseId: "E-MGMT", name: "Management Fee", category: "management_fee", amount: 2.5, amountUnit: "percent", recoverable: true },
      ],
    },
    marketAssumptions: {
      growth: { marketRent: 3, expenses: 3 },
      generalVacancyPercent: 3,
      leasingProfiles: {
        default: {
          marketRent: { amount: 1.3, unit: "per_sf_per_month" }, termMonths: 60,
          escalation: { type: "fixed_percent", rate: 3, frequencyMonths: 12 }, reimbursementStructure: "nnn",
          downtimeMonths: 6, renewalProbabilityPercent: 65,
          newTenant: { tiPerSF: 5, lcPercentOfRent: 6, freeRentMonths: 2 },
          renewal: { tiPerSF: 1, lcPercentOfRent: 3, freeRentMonths: 0 },
        },
      },
    },
    valuation: {
      analysisStartDate: first, methods: ["dcf", "direct_cap"], purchasePrice: 12000000,
      dcf: { holdPeriodYears: 10, discountRatePercent: 7.5, terminalValue: { method: "direct_cap", capRatePercent: 6, noiBasis: "forward_year", sellingCostsPercent: 1.5 } },
      directCap: { capRatePercent: 5.75, noiBasis: "year1" },
    },
    provenance: { generatedAt: generatedAt.slice(0, 19) + "Z", generatedBy: { name: "Your name", role: "other" }, notes: "Started from the ORE template. Replace every placeholder figure before underwriting." },
  };
}
