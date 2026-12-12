// Read a .ore file directly with Power Query: no ORE tooling, nothing to install.
//
// A .ore file is plain JSON, so Excel can open it with Json.Document. This function
// returns a record of three tables (Property, Leases, Expenses) with the core columns
// named as in the ORE Excel Layout (docs/excel-layout.md). For every column of the
// layout, and for the engine results, use `ore export-xlsx` instead.
//
// Paste into a blank query named OREFile, then, in another query:
//     let Deal = OREFile("C:\deals\example.ore") in Deal[Leases]
(path as text) as record =>
let
    Deal = Json.Document(File.Contents(path)),
    Opt = (r as record, field as text) as any => Record.FieldOrDefault(r, field, null),
    Leases = Table.FromRecords(
        List.Transform(Deal[rentRoll][leases], (l) => [
            leaseId = l[leaseId],
            tenantName = l[tenant][name],
            suite = Opt(l, "suite"),
            leasedSF = l[leasedSF],
            commencementDate = Date.From(l[commencementDate]),
            expirationDate = Date.From(l[expirationDate]),
            baseRentUnit = l[baseRent][unit],
            reimbursementStructure = Opt(Opt(l, "reimbursement"), "structure")
        ])),
    Expenses = Table.FromRecords(
        List.Transform(Record.FieldOrDefault(Deal, "expenses", [items = {}])[items], (e) => [
            expenseId = e[expenseId],
            name = e[name],
            category = Opt(e, "category"),
            amount = e[amount],
            amountUnit = e[amountUnit],
            recoverable = Opt(e, "recoverable")
        ])),
    Property = Table.FromRecords({[
        name = Deal[property][name],
        propertyType = Deal[property][propertyType],
        buildingSF = Opt(Opt(Deal[property], "physical"), "buildingSF")
    ]})
in
    [Property = Property, Leases = Leases, Expenses = Expenses]
