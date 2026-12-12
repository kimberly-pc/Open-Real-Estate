"""Open `ore export-xlsx` output in LibreOffice (headless) for every example and check that
the workbook loads, every ORE Excel Layout table arrives as a named database range, and the
header row and row count match what the exporter promised (node validator/export-xlsx.test.mjs
checks the same from the XML side; this proves a real spreadsheet application accepts the file).

Run under the Excel lock, from the repo root:
    python C:/Users/sward/ovn/runs/ORE-BUILD-20261211/tools/excel_lock.py excel/test_export_xlsx.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from test_workbook import Office  # noqa: E402  (also brings in LibreOffice's UNO bridge)


def expected_tables(deal_path):
    """Table name -> (column names, data rows) from the repo's own reader of the exporter."""
    script = (
        "import {buildTables} from './validator/export-tables.mjs';"
        "import {computeAll} from './engine/dist/index.js';"
        "import {readFileSync} from 'node:fs';"
        f"const d=JSON.parse(readFileSync({json.dumps(deal_path)},'utf8'));"
        "console.log(JSON.stringify(buildTables(d,computeAll(d),{sourceFile:'x'}).map(t=>({n:t.name,c:t.columns.map(c=>c.name),r:t.rows.length}))))"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, check=True, capture_output=True, text=True).stdout
    return {t["n"]: (t["c"], t["r"]) for t in json.loads(out)}


def main():
    examples = sorted(f for f in os.listdir(os.path.join(ROOT, "examples")) if f.endswith(".ore"))
    office = Office()
    failures = 0
    tmp = tempfile.mkdtemp(prefix="ore-exp-")
    try:
        for f in examples:
            src = os.path.join(ROOT, "examples", f)
            out = os.path.join(tmp, f.replace(".ore", ".xlsx"))
            subprocess.run(["node", os.path.join(ROOT, "validator", "cli.mjs"), "export-xlsx", src, "-o", out],
                           check=True, capture_output=True)
            want = expected_tables(src)
            doc = office.load(out)
            problems = []
            try:
                sheets = doc.Sheets
                ranges = doc.DatabaseRanges
                if sheets.Count != len(want):
                    problems.append(f"{sheets.Count} sheets, expected {len(want)}")
                for name, (cols, nrows) in want.items():
                    if not ranges.hasByName(name):
                        problems.append(f"no database range {name}")
                        continue
                    area = ranges.getByName(name).DataArea
                    sheet = sheets.getByIndex(area.Sheet)
                    got_cols = area.EndColumn - area.StartColumn + 1
                    got_rows = area.EndRow - area.StartRow  # minus header
                    if got_cols != len(cols):
                        problems.append(f"{name}: {got_cols} columns, expected {len(cols)}")
                    if got_rows != max(1, nrows):
                        problems.append(f"{name}: {got_rows} body rows, expected {max(1, nrows)}")
                    heads = [sheet.getCellByPosition(area.StartColumn + i, area.StartRow).String for i in range(len(cols))]
                    if heads != cols:
                        problems.append(f"{name}: header mismatch")
            finally:
                doc.close(True)
            status = "ok" if not problems else "FAIL"
            print(f"{status:4} {f} ({len(want)} tables)")
            for p in problems:
                print("     ", p)
            failures += bool(problems)
    finally:
        office.close()
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"{len(examples) - failures}/{len(examples)} examples load as ORE Excel Layout workbooks")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
