# Checklist: confirm the workbook in Microsoft Excel

This is for a person at a desktop Microsoft Excel. Nothing in the repository has
yet been confirmed there; everything so far was verified by recalculating in
LibreOffice. Work through the parts in order and report what you see, including
anything that goes wrong. A failure is a useful result.

You need: `ORE-Workbook.xlsx`, `ORE-Workbook.xlsm`, and the test deal
`examples/multi-tenant-infill.ore` (all in this repository), plus Node 20 or later
if you want to run the command-line routes. Note your Excel version (File >
Account > About Excel), the operating system, and whether the machine is managed
by an organization.

## Expected values for the test deal

For `examples/multi-tenant-infill.ore`, the Check sheet should show:

| Cell | Expected |
|---|---|
| Check `C4` (status) | `MATCHES ENGINE` |
| Check `C5` (passed) | `190 / 190` |
| Year-1 NOI (Check sheet row, and Summary) | 1,017,967 |
| Unlevered IRR | 8.81% |
| Unlevered equity multiple | 1.67 |

`190 / 190` includes a handful of rows that may read `PASS*`. That label means the
two values sit on a half-unit rounding boundary; it counts as a pass.

## Part A: the plain workbook, no macros

1. Make the test file: `npm run cli -- excel examples/multi-tenant-infill.ore -o deal.xlsx`.
2. Open `deal.xlsx` by double-clicking it. Record whether a **Protected View** bar
   appears. If it does, click **Enable Editing**.
3. Record whether Excel shows any repair or "found a problem with some content"
   message on open. Screenshot it if so.
4. Wait for calculation to finish (status bar bottom left).
5. Open Start Here and Check. Record the status and passed cells against the
   expected table above. Screenshot Start Here and the top of Check.
6. Press Ctrl+Alt+F9 (full recalculation) and confirm the values do not change.
7. Save and reopen. Record any message.

## Part B: paste route

1. Run `npm run -s cli -- tape examples/multi-tenant-infill.ore --engine > tape.tsv`
   (check that its first line is `path`, tab, `value`)
   and copy the contents of `tape.tsv`.
2. Open a fresh copy of `ORE-Workbook.xlsx` and go to the Tape sheet.
3. **Test 1, as shipped.** Click `A1` and paste. Read Start Here. Record the
   status, and whether numbers on the Tape are left-aligned (text) or right-aligned
   (numbers). Do not fix anything yet.
4. Close without saving, reopen a fresh copy.
5. **Test 2, General format.** Select `B2:B6001`, set the number format to General,
   click `A1`, paste. Record the status and the passed count.
6. Record whether Excel changed any value on paste (dates turned into serial
   numbers, text turned into numbers or dates). Note a few examples.

## Part C: the macro workbook

1. Download `ORE-Workbook.xlsm` through a browser (a normal download), not by
   copying it from a local checkout.
2. Open it. Record exactly what the security bar says (for example "Security
   Warning: Macros have been disabled", or "Microsoft has blocked macros from
   running because the source of this file is untrusted"). Screenshot it.
3. If macros are blocked as untrusted: close the file, right-click it in File
   Explorer > Properties > tick **Unblock** > OK, then reopen. On a Mac, see the
   note below. Record whether this changes the message. If the machine is
   managed, a policy may block macros regardless; record that this is the case if
   Excel says so.
4. If a bar offers it, click **Enable Content**.
5. Press Alt+F11 (Windows) to open the VBA editor. Record whether a module named
   `ORE` is present under Modules, and whether Excel shows a compile error when
   you choose Debug > Compile VBAProject. Copy the error text if so.
6. Back on Start Here, click **Import .ore file** and choose
   `examples/multi-tenant-infill.ore`. Record whether a file dialog opens, whether
   an error appears (copy its text), and the status and passed cells afterward
   against the expected table.
7. Click **Save Tape as .ore**, save the result, and run
   `npm run cli -- validate <the file you saved>`. Record the result.
8. If the module is missing, or present but will not run: in the VBA editor, use
   File > Import File and choose `excel/vba/ORE.bas`, then repeat step 6. Record
   whether that fixes it.
9. If the **Import .ore file** button does nothing but Alt+F8 > `ImportOre` > Run
   works, record that: it points at the button binding rather than the module.

Mac notes: Alt+F11 is Tools > Macro > Visual Basic Editor; Alt+F8 is Tools >
Macro > Macros. Record whether Excel asks for file access when you pick a file.

## What to screenshot

- The security bar or Protected View bar on first open (Parts A and C).
- Any repair or error message, with its full text.
- Start Here and the top of Check after loading the test deal (each route).
- The VBA editor's Project pane showing the Modules folder (Part C).

Crop to the relevant area. Please do not include file paths, account names, or
anything else personal in a screenshot.

## How to report

Comment on the issue with:

1. Excel version and build, operating system, managed or unmanaged.
2. For each of Parts A, B, C: pass, fail, or not run, with one line on what you saw.
3. The status and passed cells you read, next to the expected values.
4. Exact text of any error or repair message.
5. Screenshots.

If everything in Part A passes, say so plainly even if Part C fails: the plain
workbook is the route that matters most where macros are blocked.
