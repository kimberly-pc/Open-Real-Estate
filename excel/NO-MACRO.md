# Using the workbook without macros

Where macros are blocked, use the plain workbook,
[`ORE-Workbook.xlsx`](ORE-Workbook.xlsx). It has no VBA, nothing for a security
policy to refuse, and it computes every sheet with ordinary formulas. The only
input is the **Tape** sheet: one row per value in the `.ore` file
(see [the tape](README.md#the-tape)). Every route below puts a deal on the Tape.

Each step says how it was checked. **Verified** means it was run here, headless
in LibreOffice, and the Check sheet read `MATCHES ENGINE` with every row passing.
**Not verified here** means it needs a person at a desktop Microsoft Excel; see
[`EXCEL-CHECKLIST.md`](EXCEL-CHECKLIST.md). Nothing in this repository has yet
been opened in Microsoft Excel by anyone, so no route is confirmed there.

## Route 1: download from the viewer (no command line)

1. Open the deal in the [viewer](../demo/).
2. Click **Excel** in the results bar. The browser saves `deal.xlsx` with the deal
   and the engine's outputs already on the Tape.
3. Open it. In Protected View, click *Enable Editing* so the values calculate.

Status: **not verified here.** It runs in a browser and was not driven. The file
it writes is built the same way as Route 2 (`demo/excel.js` mirrors
`validator/xlsx.mjs`), so Route 2's result is the closest evidence.

## Route 2: `ore excel` (one command)

```bash
npm run cli -- excel examples/multi-tenant-infill.ore -o deal.xlsx
```

Open `deal.xlsx`; click *Enable Editing* if Protected View appears. Start Here
shows the loaded deal and `MATCHES ENGINE`; the Check sheet lists every engine
output beside the workbook's own.

Status: **verified in LibreOffice.** `python excel/test_workbook.py --via-cli`
builds each deal's workbook with this command and recalculates the result. For
`multi-tenant-infill.ore` it reads 190 / 190 checks passing, and 180 / 180 for the
`stress-multi-tenant` fixture. Opening and Protected View in Microsoft Excel:
**not verified here.**

Add `--no-engine` to leave the engine rows off. The workbook still computes
everything, but the status reads *Workbook-only (no engine outputs in Tape to
compare)* and the Check sheet has nothing to compare against.

## Route 3: paste a tape (no `ore excel`, no macro)

Use this when you can run `ore tape` but would rather not write a workbook file,
or when you have the tape from somewhere else.

1. Print the tape with the engine rows:

   ```bash
   npm run -s cli -- tape examples/multi-tenant-infill.ore --engine > tape.tsv
   ```

   (`-s` keeps npm's own banner out of the file.) The first line of `tape.tsv`
   must be the `path`, tab, `value` header. Copy the whole file, header row
   included.
2. In `ORE-Workbook.xlsx`, open the **Tape** sheet. **Before pasting**, select
   `B2:B6001` and set the number format to **General** (Home > Number Format).
   The column ships formatted as Text; see "Why step 2 matters" below.
3. Click `A1` and paste (Ctrl+V). Paste the text as it is; do not use Text to
   Columns with a fixed width.
4. Read Start Here: the status should be `MATCHES ENGINE`, and Check should show
   every row passing.

Status: **partly verified.** What was run: the exact `ore tape --engine` output
for `multi-tenant-infill`, `small-multifamily`, and `value-add-rollover` was
loaded into an unmodified workbook in LibreOffice with the conversions a General
column makes (numbers become numbers, `true` and `false` become booleans, ISO
dates become date serials), then recalculated. All three read `MATCHES ENGINE`
(190 / 190, 160 / 160, 181 / 181). What was not run: the paste itself in
Microsoft Excel, and the conversions Microsoft Excel applies on its own, which
may differ from the ones simulated. Strings Microsoft Excel might also reinterpret
(a value like `1/2` or `2026-01`, text with leading zeros, long digit strings) were
not tested; whether Microsoft Excel changes them is not verified here. If Check shows anything but
all passing after a paste, use Route 2, which writes typed cells directly.

### Why step 2 matters

Tape column B ships formatted as Text so that IDs and dates stay text for
workbooks written by the other routes. A paste into Text cells keeps every value as
text, including numbers and `true` / `false`, and the formulas cannot use them.
LibreOffice was used to show the effect. With the same tape, loading every value
as text gave `0 / 190` checks passing; loading numbers as numbers but leaving
`true` and `false` as text gave `58 / 190`; numbers as numbers and real booleans
gave `190 / 190`. Whether Microsoft Excel keeps a paste as text in a Text-formatted
column was not confirmed here, so the General-format step is the safe form either
way. The Start Here sheet's own line for this route says "Paste Special > Text so
dates and IDs stay text"; with the shipped Text-formatted column, follow step 2
above instead. That line is generated text and is not changed in this pull request.

## Route 4: by hand

Type `path` / `value` rows into the Tape sheet from row 2, as in
[the tape](README.md#the-tape). Numbers must be numbers and `TRUE` / `FALSE`
must be real booleans. As in Route 3 step 2, set `B2:B6001` to General first,
then type; a value typed into a Text cell stays text. Without `$engine.` rows
the workbook computes but has nothing to compare against.

Status: **not verified here** beyond the typed-cell behavior shown for Route 3.

## What was and was not checked

| Item | Where checked | Result |
|---|---|---|
| `ore excel` output recalculates and matches the engine | LibreOffice | Passes (190 / 190, 180 / 180) |
| Pasted tape, General-format column, simulated conversions | LibreOffice | Passes on three example deals |
| Pasted tape, Text-format column (all text) | LibreOffice | Fails (0 / 190) |
| Pasted tape with `true` / `false` left as text | LibreOffice | Fails (58 / 190) |
| Viewer **Excel** download | Not run | Not verified here |
| Opening `.xlsx` in Microsoft Excel, Protected View, repair prompts | Not run | Open |
| Real paste behavior in Microsoft Excel | Not run | Open |
| The `.xlsm` Import button in Microsoft Excel | Not run | Open |
