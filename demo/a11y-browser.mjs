// Headless-Chrome accessibility check for demo/index.html (not part of `npm test`:
// it needs a local Chrome or Edge). Run: node demo/a11y-browser.mjs
// Serves the repo root on a local port, drives the page over the DevTools protocol
// (Node's global WebSocket, no dependencies) and checks, for all eight examples:
//   1. every generated control has the expected accessible name (table below, written
//      from the deal JSON, not from the page) and names are unique within a tab;
//   2. the file-bar chips keep the look of .chip, .chip.on and .chip.action;
//   3. focus lands on a sensible element after Enter on a chip, a portfolio row
//      button and "Try an example deal"; the skip link moves focus into #content;
//   4. flash() announces the same text twice.
// Exit code 0 only if everything passes. Skips (exit 0) when no browser is found.
import { spawn } from "node:child_process";
import http from "node:http";
import { readFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.A11Y_PORT ?? 8803), DEBUG = PORT + 100;
const chromePath = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!chromePath) { console.log("a11y-browser: no Chrome or Edge found; skipped"); process.exit(0); }

const examples = readdirSync(path.join(root, "examples")).filter((f) => f.endsWith(".ore")).map((f) => f.replace(/\.ore$/, "")).sort();
const deals = Object.fromEntries(examples.map((n) => [n, JSON.parse(readFileSync(path.join(root, "examples", n + ".ore"), "utf8"))]));
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };
const server = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split("?")[0]));
  if (!f.startsWith(root) || !existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader("content-type", mime[path.extname(f)] ?? "application/json");
  r.end(readFileSync(f));
});
await new Promise((res) => server.listen(PORT, "127.0.0.1", res));
const profileDir = mkdtempSync(path.join(tmpdir(), "ore-a11y-"));
const proc = spawn(chromePath, ["--headless=new", `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profileDir}`, "--window-size=1100,900", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === "page"); } catch { /* not up yet */ } }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let msgId = 0; const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
const codes = { Enter: 13, " ": 32, Tab: 9 };
const press = async (key) => { const o = { key, code: key, windowsVirtualKeyCode: codes[key], text: key === "Enter" ? "\r" : key === " " ? " " : undefined }; await send("Input.dispatchKeyEvent", { type: "keyDown", ...o }); await send("Input.dispatchKeyEvent", { type: "keyUp", ...o }); };
const go = async (q = "") => { await send("Page.enable"); await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/demo/index.html${q}` }); await sleep(1500); };
const shotDir = process.env.A11Y_SHOTS;
const shot = async (name) => { if (!shotDir) return; const r = await send("Page.captureScreenshot", { format: "png" }); (await import("node:fs")).writeFileSync(path.join(shotDir, name), Buffer.from(r.result.data, "base64")); };

let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log("FAIL", msg); } };

// ---------------------------------------------------------------- 1. names
const capFirst = (s) => s[0].toUpperCase() + s.slice(1);
function expectedNames(deal) {
  const L = deal.rentRoll.leases, V = deal.rentRoll.vacantSuites ?? [];
  const raw = [...L.map((l) => (l.suite || l.tenant.name || "").trim()), ...V.map((v) => (v.suite ? "vacant " + v.suite.trim() : ""))];
  const rowName = (k) => (!raw[k] || raw.filter((x) => x === raw[k]).length > 1 ? `${raw[k] || "row"} (row ${k + 1})`.trim() : raw[k]);
  const items = deal.expenses?.items ?? [];
  const iraw = items.map((i) => i.name.trim());
  const itemName = (k) => (!iraw[k] || iraw.filter((x) => x === iraw[k]).length > 1 ? `${iraw[k] || "row"} (row ${k + 1})` : iraw[k]);
  const E = new Map(); // "path.with.#" -> function(indices) -> allowed names
  const add = (p, f) => E.set(p, f);
  const lease = (suffix) => (i) => [capFirst(`${rowName(i)}, ${suffix}`)];
  add("rentRoll.asOfDate", () => ["Rent roll as of"]);
  add("rentRoll.leases.#.suite", (i) => [`Suite, row ${i + 1}`]);
  add("rentRoll.leases.#.tenant.name", lease("Tenant name"));
  add("rentRoll.leases.#.leasedSF", lease("Leased SF"));
  add("rentRoll.leases.#.commencementDate", lease("Term, commencement date"));
  add("rentRoll.leases.#.expirationDate", lease("Term, expiration date"));
  add("rentRoll.leases.#.escalation.type", lease("Escalation, type"));
  add("rentRoll.leases.#.escalation.rate", lease("Escalation, rate"));
  add("rentRoll.leases.#.escalation.amount", lease("Escalation, amount"));
  add("rentRoll.leases.#.reimbursement.structure", lease("Structure"));
  add("rentRoll.leases.#.baseRent.unit", lease("Rent unit"));
  add("rentRoll.leases.#.spaceType", lease("At expiry, space type"));
  add("rentRoll.leases.#.tenant.industry", lease("Industry"));
  add("rentRoll.leases.#.escalation.frequencyMonths", lease("Escalation every, frequency months"));
  add("rentRoll.leases.#.escalation.cpiFloorPercent", lease("Escalation every, CPI floor percent"));
  add("rentRoll.leases.#.escalation.cpiCapPercent", lease("Escalation every, CPI cap percent"));
  add("rentRoll.leases.#.reimbursement.adminFeePercent", lease("Recoveries, admin fee percent"));
  add("rentRoll.leases.#.reimbursement.proRataSharePercent", lease("Recoveries, pro rata share percent"));
  add("rentRoll.leases.#.reimbursement.baseYear", lease("Recoveries, base year"));
  add("rentRoll.leases.#.reimbursement.expenseStopPerSF", lease("Recoveries, expense stop per SF"));
  add("rentRoll.leases.#.notes", lease("Notes"));
  const steps = (i, k, what) => { const n = L[i].baseRent.schedule.length; const tail = n > 1 ? `, ${k + 1} of ${n}` : ""; return capFirst(`${rowName(i)}, Rent schedule, ${what}${tail}`); };
  add("rentRoll.leases.#.baseRent.schedule.#.startDate", (i, k) => [steps(i, k, "start date")]);
  add("rentRoll.leases.#.baseRent.schedule.#.amount", (i, k) => [steps(i, k, "amount"), capFirst(`${rowName(i)}, Base rent, amount`)]);
  const vac = (suffix) => (j) => [capFirst(`${rowName(L.length + j)}, ${suffix}`)];
  add("rentRoll.vacantSuites.#.suite", (j) => [`Suite, row ${L.length + j + 1}`]);
  add("rentRoll.vacantSuites.#.sf", vac("SF"));
  add("rentRoll.vacantSuites.#.notes", vac("notes"));
  add("rentRoll.vacantSuites.#.spaceType", vac("Leases up on, space type"));
  add("expenses.items.#.name", (i) => [`Item, row ${i + 1}`]);
  for (const [k, s] of Object.entries({ category: "Category", amount: "Amount", amountUnit: "Amount unit", recoverable: "Recoverable", belowTheLine: "Below NOI, below the line", growthOverridePercent: "Own growth, growth override percent" })) add(`expenses.items.#.${k}`, (i) => [`${itemName(i)}, ${s}`]);
  const fixed = {
    "marketAssumptions.growth.cpi": "CPI", "marketAssumptions.growth.expenses": "Expenses", "marketAssumptions.growth.marketRent": "Market rent",
    "marketAssumptions.generalVacancyPercent": "General vacancy percent", "marketAssumptions.creditLossPercent": "Credit loss percent",
    "property.name": "Property name", "property.physical.buildingSF": "Building SF", "property.physical.unitCount": "Units, unit count",
    "property.propertyType": "Property type", "property.propertySubtype": "Property type, property subtype", "property.tenancy": "Property type, tenancy",
    "property.address.street1": "Address, street 1", "property.address.city": "Address, city", "property.address.state": "Address, state", "property.address.postalCode": "Address, postal code",
    "property.location.market": "Market / submarket, market", "property.location.submarket": "Market / submarket, submarket",
    "property.physical.yearBuilt": "Year built / renovated, year built", "property.physical.yearRenovated": "Year built / renovated, year renovated", "property.siteAreaAcres": "Site area acres",
    "valuation.purchasePrice": "Purchase price", "valuation.acquisitionCostsPercent": "Purchase price, acquisition costs percent", "valuation.analysisStartDate": "Analysis start date",
    "valuation.dcf.holdPeriodYears": "Hold period years", "valuation.dcf.holdPeriodMonths": "Hold period months",
    "valuation.dcf.discountRatePercent": "Discount rate, discount rate percent", "valuation.dcf.reversionDiscountRatePercent": "Discount rate, reversion discount rate percent",
    "valuation.dcf.terminalValue.capRatePercent": "Terminal value, cap rate percent", "valuation.dcf.terminalValue.noiBasis": "Terminal value, NOI basis",
    "valuation.dcf.terminalValue.sellingCostsPercent": "Terminal value, selling costs percent", "valuation.dcf.terminalValue.fixedValue": "Terminal value, fixed value",
    "valuation.directCap.capRatePercent": "Cap rate / basis, cap rate percent", "valuation.directCap.noiBasis": "Cap rate / basis, NOI basis",
    "valuation.directCap.nearTermAdjustments.periodMonths": "Near-term deductions, period months", "valuation.directCap.markToMarket.discountRatePercent": "Mark-to-market, discount rate percent",
    "valuation.reconciliation.concludedValue": "Concluded value (producer-stated)",
    "debt.loanAmount": "Loan amount", "debt.ltvPercent": "Loan, LTV percent", "debt.interestRatePercent": "Interest rate percent", "debt.originationFeePercent": "Origination fee percent",
    "debt.termMonths": "Term / amortization / interest-only, term months", "debt.amortizationMonths": "Term / amortization / interest-only, amortization months", "debt.interestOnlyMonths": "Term / amortization / interest-only, interest only months",
  };
  for (const [p, n] of Object.entries(fixed)) add(p, () => [n]);
  add("marketAssumptions.growth.marketRent.#.annualPercent", (i) => [`Market rent, annual percent, from year ${deal.marketAssumptions.growth.marketRent[i].fromYear}`]);
  add("valuation.directCap.adjustments.#.amount", (i) => [`${deal.valuation.directCap.adjustments[i].name}, amount`]);
  const prof = { "marketRent.amount": "Market rent, amount", "marketRent.unit": "Market rent, unit", termMonths: "Term / downtime, term months", downtimeMonths: "Term / downtime, downtime months",
    renewalProbabilityPercent: "Renewal probability, renewal probability percent", renewalRentPercentOfMarket: "Renewal probability, renewal rent percent of market",
    "newTenant.tiPerSF": "New tenant TI / LC / free, TI per SF", "newTenant.lcPercentOfRent": "New tenant TI / LC / free, LC percent of rent", "newTenant.freeRentMonths": "New tenant TI / LC / free, free rent months",
    "renewal.tiPerSF": "Renewal TI / LC / free, TI per SF", "renewal.lcPercentOfRent": "Renewal TI / LC / free, LC percent of rent", "renewal.freeRentMonths": "Renewal TI / LC / free, free rent months",
    reimbursementStructure: "Structure / escalation, reimbursement structure", "escalation.type": "Structure / escalation, type", "escalation.rate": "Structure / escalation, rate", rolloverProfile: "Later rollovers, rollover profile" };
  for (const key of Object.keys(deal.marketAssumptions?.leasingProfiles ?? {})) for (const [p, n] of Object.entries(prof)) add(`marketAssumptions.leasingProfiles.${key}.${p}`, () => [`Profile ${key}, ${n}`]);
  return E;
}
const norm = (p) => { const idx = []; return { key: p.map((x) => (typeof x === "number" ? (idx.push(x), "#") : x)).join("."), idx }; };

let totalControls = 0;
const sampleNames = new Map();
for (const n of examples) {
  await go(`?example=${n}`);
  await ev(`(async () => { for (let g = 0; g < 100; g++) { const b = [...document.querySelectorAll('#tab-rentroll button[data-op=toggleLease]')].find((x) => x.textContent.trim() === '▸'); if (!b) break; b.click(); } })()`);
  const E = expectedNames(deals[n]);
  const controls = await ev(`(() => { const out = []; for (const t of document.querySelectorAll('#tabs button')) { t.click(); for (const el of document.querySelectorAll('#tab-' + t.dataset.t + ' input, #tab-' + t.dataset.t + ' select, #tab-' + t.dataset.t + ' textarea')) out.push({ tab: t.dataset.t, path: el.dataset.path ?? null, name: el.getAttribute('aria-label') }); } return out; })()`);
  const perTab = new Map();
  for (const c of controls) {
    totalControls++;
    check(c.name && c.name !== "Value", `${n}: control without a real name: ${c.path} -> ${c.name}`);
    if (!c.path) { check(c.name === "Deal JSON", `${n}: unexpected unnamed-path control ${c.name}`); continue; }
    const { key, idx } = norm(JSON.parse(c.path));
    const f = E.get(key);
    if (!f) { check(false, `${n}: no expected name for path ${key}`); continue; }
    const ok = f(...idx);
    check(ok.includes(c.name), `${n}: ${c.path} is "${c.name}", expected ${JSON.stringify(ok)}`);
    sampleNames.set(key, c.name);
    const seen = perTab.get(c.tab) ?? new Set(); perTab.set(c.tab, seen);
    check(!seen.has(c.name), `${n}: duplicate name "${c.name}" in tab ${c.tab}`);
    seen.add(c.name);
  }
}
console.log(`names: ${totalControls} controls across ${examples.length} examples, ${sampleNames.size} distinct data-path shapes`);

// ---------------------------------------------------------------- 2. chip look
await go("?example=all");
const rgb = (hex) => { const h = hex.trim().replace("#", ""); return `rgb(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)})`; };
const look = await ev(`(() => { const root = getComputedStyle(document.documentElement); const v = (n) => root.getPropertyValue(n).trim();
  const q = (s) => { const e = document.querySelector(s); const c = getComputedStyle(e); return { color: c.color, weight: c.fontWeight, border: c.borderStyle, size: c.fontSize }; };
  return { accent: v('--accent'), muted: v('--muted'), ink: v('--ink'), portfolioOn: q('#filebar [data-act=portfolio]'), add: q('#filebar [data-act=add]'), nw: q('#filebar [data-act=new]'), refresh: q('#filebar [data-act=refresh]'), fileOff: q('#filebar span.chip > button[data-act=file]'), x: q('#filebar .x') }; })()`);
check(look.portfolioOn.color === rgb(look.accent) && look.portfolioOn.weight === "600", `active Portfolio chip is accent/600, got ${JSON.stringify(look.portfolioOn)}`);
for (const k of ["add", "nw", "refresh"]) check(look[k].color === rgb(look.muted) && look[k].weight === "400" && look[k].border === "dashed", `${k} action chip is muted, dashed, 400; got ${JSON.stringify(look[k])}`);
check(look.fileOff.color === rgb(look.ink) && look.fileOff.weight === "400", `inactive file chip is ink/400, got ${JSON.stringify(look.fileOff)}`);
await shot("chips-portfolio-active.png");
await ev(`document.querySelector('#filebar span.chip > button[data-act=file]').click()`);
await sleep(200);
const onFile = await ev(`(() => { const c = getComputedStyle(document.querySelector('#filebar span.chip.on > button[data-act=file]')); return { color: c.color, weight: c.fontWeight }; })()`);
check(onFile.color === rgb(look.accent) && onFile.weight === "600", `active file chip is accent/600, got ${JSON.stringify(onFile)}`);
await shot("chips-file-active.png");

// ---------------------------------------------------------------- 3. focus
const active = `(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, act: a.dataset?.act ?? null, fid: a.dataset?.id ?? null, role: a.getAttribute('role'), sel: a.getAttribute('aria-selected'), text: a.textContent.trim().slice(0, 30), inTabs: !!a.closest('#tabs') }; })()`;
await go("?example=all");
await ev(`document.querySelector('#filebar [data-act=portfolio]').focus()`); await press("Enter"); await sleep(200);
let a = await ev(active);
check(a.act === "portfolio", `Enter on the Portfolio chip keeps focus on it; got ${JSON.stringify(a)}`);
await ev(`document.querySelectorAll('#filebar [data-act=file]')[2].focus()`);
const wantId = await ev(`document.activeElement.dataset.id`);
await press("Enter"); await sleep(200);
a = await ev(active);
check(a.act === "file" && a.fid === wantId, `Enter on a file chip keeps focus on that chip; got ${JSON.stringify(a)}`);
await ev(`document.querySelector('#filebar [data-act=portfolio]').click()`); await sleep(200);
await ev(`document.querySelectorAll('#portfolio button.linkbtn')[1].focus()`);
await press("Enter"); await sleep(300);
a = await ev(active);
check(a.role === "tab" && a.inTabs && a.sel === "true", `Enter on a portfolio row button focuses the deal's selected tab; got ${JSON.stringify(a)}`);
await shot("focus-after-row-button.png");
await go();
await ev(`document.querySelector('button[data-x=multi-tenant-infill]').focus()`);
await press("Enter"); await sleep(900);
a = await ev(active);
check(a.role === "tab" && a.inTabs && a.sel === "true", `Enter on "Try an example deal" focuses the new view's selected tab; got ${JSON.stringify(a)}`);
await go();
await ev(`document.querySelector('a.skip').focus()`); await press("Enter"); await sleep(200);
a = await ev(active);
check(a.id === "content", `skip link moves focus to #content; got ${JSON.stringify(a)}`);
const contentHolds = await ev(`(() => { const c = document.getElementById('content'); return !!c.querySelector('#drop') && !!c.querySelector('#single') && !!c.querySelector('#portfolio'); })()`);
check(contentHolds, "#content wraps the drop zone, the deal view and the portfolio view");

// ---------------------------------------------------------------- 4. flash
await go("?example=single-tenant-nnn");
await ev(`window.__sets = []; new MutationObserver(() => { window.__sets.push(document.getElementById('refreshflash').textContent); }).observe(document.getElementById('refreshflash'), { childList: true, characterData: true, subtree: true });`);
await ev(`document.querySelector('#filebar [data-act=refresh]').click()`); await sleep(400);
await ev(`document.querySelector('#filebar [data-act=refresh]').click()`); await sleep(400);
const sets = await ev(`window.__sets`);
// a screen reader announces a change: identical text twice needs an empty state in between
const shown = sets.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
check(shown.length >= 2 && sets.slice(shown[0], shown.at(-1)).includes(""), `flash() with identical text clears before it sets again (observed ${JSON.stringify(sets)})`);

ws.close(); proc.kill(); server.close();
await sleep(300); try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* chrome may still hold files */ }
console.log(failures ? `a11y-browser: ${failures} FAILED` : "a11y-browser: all checks passed");
process.exit(failures ? 1 : 0);
