// ORE Excel Layout loader for Power Query (Excel: Data > Get Data > From Other Sources >
// Blank Query > Advanced Editor).
//
// Use it when you have a folder of workbooks written by `ore export-xlsx`. Paste this
// into a blank query, name the query ORE, and set FolderPath. Then, from any other
// query, ORE("ore_RentRoll") returns the rent roll of every deal in the folder stacked
// in one table, with a dealFile column saying which workbook each row came from.
//
// Table and column names are the ORE Excel Layout contract (docs/excel-layout.md).
// A table with no data in a deal is exported as one blank row; those rows are dropped
// here, so an absent debt block gives zero rows.
let
    FolderPath = "C:\ORE\exported",

    LoadTable = (tableName as text) as table =>
        let
            Files = Folder.Files(FolderPath),
            Workbooks = Table.SelectRows(Files, each Text.Lower([Extension]) = ".xlsx" and not Text.StartsWith([Name], "~$")),
            Found = Table.AddColumn(Workbooks, "ore", each
                let
                    hit = Table.SelectRows(Excel.Workbook([Content], true, true), each [Kind] = "Table" and [Name] = tableName)
                in
                    if Table.IsEmpty(hit) then null else hit{0}[Data]),
            Present = Table.SelectRows(Found, each [ore] <> null),
            Tagged = Table.TransformRows(Present, (r) => Table.AddColumn(r[ore], "dealFile", each r[Name], type text)),
            Combined = if List.IsEmpty(Tagged) then #table({"dealFile"}, {}) else Table.Combine(Tagged),
            NotBlank = Table.SelectRows(Combined, each List.NonNullCount(Record.FieldValues(Record.RemoveFields(_, "dealFile"))) > 0)
        in
            NotBlank
in
    LoadTable
