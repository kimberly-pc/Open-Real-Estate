// Write tables ({ name, columns, rows }) as an .xlsx with one sheet per table, each
// holding one typed, named Excel table (ListObject). Dependency-free; reuses the
// ZIP writer in xlsx.mjs.
//
// Cells: numbers, booleans and dates are typed cells (dates carry a date number
// format); text goes through the shared string table. A table with no data rows
// keeps its header plus ONE blank row, because Excel does not accept a table with
// no body row. Consumers should drop blank rows (the Power Query snippet does).

import { zip, unzip } from "./xlsx.mjs";

const esc = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 1 -> A, 27 -> AA */
export function colLetter(n) {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const STYLES = HEAD + `<styleSheet xmlns="${NS}">` +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

export function tablesToXlsx(tables) {
  const sst = [];
  const sstIndex = new Map();
  const str = (s) => {
    if (!sstIndex.has(s)) { sstIndex.set(s, sst.length); sst.push(s); }
    return sstIndex.get(s);
  };

  const entries = [];
  const add = (name, text) => entries.push({ name, data: Buffer.from(text, "utf8") });

  tables.forEach((t, ti) => {
    const n = ti + 1;
    const nc = t.columns.length;
    const body = t.rows.length ? t.rows : [t.columns.map(() => null)];
    const lastRow = body.length + 1;
    const ref = `A1:${colLetter(nc)}${lastRow}`;
    const widths = t.columns.map((c) => Math.min(40, Math.max(10, c.name.length + 3)));

    let sheetData = '<row r="1">' + t.columns.map((c, i) => `<c r="${colLetter(i + 1)}1" t="s"><v>${str(c.name)}</v></c>`).join("") + "</row>";
    body.forEach((r, ri) => {
      const rn = ri + 2;
      let cells = "";
      r.forEach((v, ci) => {
        const a = `${colLetter(ci + 1)}${rn}`;
        if (v === null || v === undefined) return;
        if (typeof v === "number") { if (Number.isFinite(v)) cells += `<c r="${a}"><v>${v}</v></c>`; }
        else if (typeof v === "boolean") cells += `<c r="${a}" t="b"><v>${v ? 1 : 0}</v></c>`;
        else if (typeof v === "object") {
          if (v.serial != null) cells += `<c r="${a}" s="1"><v>${v.serial}</v></c>`;
          else cells += `<c r="${a}" t="s"><v>${str(v.date)}</v></c>`;
        } else cells += `<c r="${a}" t="s"><v>${str(v)}</v></c>`;
      });
      sheetData += `<row r="${rn}">${cells}</row>`;
    });

    add(`xl/worksheets/sheet${n}.xml`, HEAD + `<worksheet xmlns="${NS}" xmlns:r="${REL}">` +
      `<dimension ref="${ref}"/>` +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      "<cols>" + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>" +
      `<sheetData>${sheetData}</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`);
    add(`xl/worksheets/_rels/sheet${n}.xml.rels`, HEAD +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/table" Target="../tables/table${n}.xml"/></Relationships>`);
    add(`xl/tables/table${n}.xml`, HEAD +
      `<table xmlns="${NS}" id="${n}" name="${t.name}" displayName="${t.name}" ref="${ref}" totalsRowShown="0">` +
      `<autoFilter ref="${ref}"/><tableColumns count="${nc}">` +
      t.columns.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c.name)}"/>`).join("") +
      '</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>');
  });

  add("xl/workbook.xml", HEAD + `<workbook xmlns="${NS}" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>` +
    tables.map((t, i) => `<sheet name="${t.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>");
  add("xl/_rels/workbook.xml.rels", HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
    `<Relationship Id="rId${tables.length + 1}" Type="${REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${tables.length + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  add("xl/styles.xml", STYLES);
  add("xl/sharedStrings.xml", HEAD + `<sst xmlns="${NS}" count="${sst.length}" uniqueCount="${sst.length}">` +
    sst.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join("") + "</sst>");
  add("_rels/.rels", HEAD + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  const ov = (p, t) => `<Override PartName="${p}" ContentType="${t}"/>`;
  const ct = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  add("[Content_Types].xml", HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    ov("/xl/workbook.xml", `${ct}.sheet.main+xml`) + ov("/xl/styles.xml", `${ct}.styles+xml`) + ov("/xl/sharedStrings.xml", `${ct}.sharedStrings+xml`) +
    tables.map((_, i) => ov(`/xl/worksheets/sheet${i + 1}.xml`, `${ct}.worksheet+xml`) + ov(`/xl/tables/table${i + 1}.xml`, `${ct}.table+xml`)).join("") +
    "</Types>");
  // [Content_Types].xml first, as Excel expects
  entries.unshift(entries.pop());
  return zip(entries);
}

/**
 * Read back a workbook written by tablesToXlsx (or any simple one): returns
 * [{ name, sheet, ref, columns:[...], rows:[[cell...]] }]. Used by the tests as an
 * independent check of what was written; dates come back as serial numbers.
 */
export function readTables(buf) {
  const files = new Map(unzip(buf).map((e) => [e.name, e.data.toString("utf8")]));
  const sst = [...(files.get("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  const wb = files.get("xl/workbook.xml");
  const rels = files.get("xl/_rels/workbook.xml.rels");
  const colIndex = (ref) => [...ref.match(/^[A-Z]+/)[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const out = [];
  for (const s of wb.matchAll(/<sheet name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const target = rels.match(new RegExp(`<Relationship Id="${s[2]}"[^>]*Target="([^"]+)"`))[1];
    const sheetPath = "xl/" + target;
    const sheetXml = files.get(sheetPath);
    const relPath = sheetPath.replace("worksheets/", "worksheets/_rels/") + ".rels";
    const tRel = files.get(relPath)?.match(/Target="\.\.\/tables\/([^"]+)"/)?.[1];
    if (!tRel) continue;
    const tx = files.get("xl/tables/" + tRel);
    const rows = [];
    for (const r of sheetXml.matchAll(/<row r="(\d+)">([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of r[2].matchAll(/<c r="([A-Z]+\d+)"([^>]*)>(?:<v>([^<]*)<\/v>)?<\/c>/g)) {
        const t = /t="(\w+)"/.exec(c[2])?.[1];
        cells[colIndex(c[1])] = t === "s" ? sst[+c[3]] : t === "b" ? c[3] === "1" : Number(c[3]);
      }
      rows[+r[1] - 1] = cells;
    }
    out.push({
      name: tx.match(/\sname="([^"]+)"/)[1], sheet: s[1], ref: tx.match(/\sref="([^"]+)"/)[1],
      columns: [...tx.matchAll(/<tableColumn id="\d+" name="([^"]+)"/g)].map((m) => m[1]),
      rows: rows.slice(1),
    });
  }
  return out;
}
