// Headless-Chrome hostile-input check for demo/index.html (not part of `npm test`:
// it needs a local Chrome or Edge). Run: node demo/xss-browser.mjs
// Opens demo/hostile-test.ore (an HTML/attribute-breakout payload in every string
// field and, as a string, in every numeric field) through the ?url= deep link, and a
// second, engine-valid copy of two examples whose free-text fields carry payloads
// (so the output tabs and the portfolio view render too). On every tab it asserts:
//   no element has an on* attribute, nothing was injected (no <img src=x>, no extra
//   <script>, no stray autofocus/x attribute), and no alert/confirm/prompt dialog
//   fired. XSS_ROOT=<dir> serves a different copy of the repo (used for mutant runs).
// Exit code 0 only if everything passes. Skips (exit 0) when no browser is found.
import { spawn } from "node:child_process";
import http from "node:http";
import { readFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(process.env.XSS_ROOT ?? here);
const PORT = Number(process.env.XSS_PORT ?? 8831), DEBUG = PORT + 100;
const chromePath = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!chromePath) { console.log("xss-browser: no Chrome or Edge found; skipped"); process.exit(0); }

// engine-valid hostile deals: payloads only in free-text fields the engine does not interpret
let n = 1000;
const P = () => `"><img src=x onerror=alert(${++n})><script>alert(${n})</script>' onfocus='alert(${n})' autofocus x='`;
const FREE = new Set(["name", "notes", "description", "suite", "industry", "street1", "city", "market", "submarket", "leaseId", "broker", "preparedBy", "source", "contactName", "email"]);
function taint(v, key) {
  if (Array.isArray(v)) return v.map((x) => taint(x, key));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, taint(x, k)]));
  return typeof v === "string" && FREE.has(key) ? P() : v;
}
const valid = ["multi-tenant-infill", "single-tenant-nnn"].map((x) => JSON.stringify(taint(JSON.parse(readFileSync(path.join(root, "examples", x + ".ore"), "utf8")))));

const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript" };
const server = http.createServer((q, r) => {
  const f = path.join(root, decodeURIComponent(q.url.split("?")[0]));
  if (!f.startsWith(root) || !existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader("content-type", mime[path.extname(f)] ?? "application/json");
  r.end(readFileSync(f));
});
await new Promise((res) => server.listen(PORT, "127.0.0.1", res));
const profileDir = mkdtempSync(path.join(tmpdir(), "ore-xss-"));
const proc = spawn(chromePath, ["--headless=new", `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profileDir}`, "--window-size=1100,900", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find((t) => t.type === "page"); } catch { /* not up yet */ } }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let msgId = 0; const pending = new Map(); const dialogs = [], consoleErrs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === "Page.javascriptDialogOpening") { dialogs.push(d.params.message); send("Page.handleJavaScriptDialog", { accept: false }); }
  if (d.method === "Runtime.exceptionThrown") consoleErrs.push(JSON.stringify(d.params.exceptionDetails).slice(0, 200));
};
const send = (method, params = {}) => new Promise((res) => { const i = ++msgId; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); setTimeout(() => { if (pending.delete(i)) res({ result: { exceptionDetails: { text: method + " timed out" } } }); }, 20000); });
const ev = async (expr) => { if (process.env.XSS_TRACE) console.log("ev", expr.slice(0, 60).replace(/\s+/g, " "), "dialogs", dialogs.length); const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
const go = async (q = "") => { await send("Page.enable"); await send("Runtime.enable"); await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/demo/index.html${q}` }); await sleep(1500); };

setTimeout(() => { console.log("xss-browser: watchdog timeout; dialogs so far:", JSON.stringify(dialogs.slice(0, 3))); proc.kill(); process.exit(2); }, 150000).unref();
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.log("FAIL", msg); } };

// every tab and every expanded lease row, then look for injected markup
const timed = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + " timed out")), ms))]);
const scan = (label, expectPayloadText) => timed(ev(`(async () => {
  const out = { onAttrs: [], injected: [], textHasPayload: false, tabs: 0 };
  const sweep = () => {
    for (const el of document.querySelectorAll('*')) {
      for (const a of el.attributes) {
        if (/^on/i.test(a.name)) out.onAttrs.push(el.tagName + '[' + a.name + ']');
        if (a.name === 'x' || a.name === 'autofocus') out.injected.push(el.tagName + '[' + a.name + ']');
      }
    }
    for (const i of document.querySelectorAll('img')) out.injected.push('IMG src=' + i.getAttribute('src'));
    const s = document.querySelectorAll('script'); if (s.length !== 1) out.injected.push('SCRIPT count ' + s.length);
    if (document.body.textContent.includes('<img src=x')) out.textHasPayload = true;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  sweep();
  for (const t of document.querySelectorAll('#tabs button')) {
    t.click(); out.tabs++; await wait(60);
    for (let g = 0; g < 100; g++) { const b = [...document.querySelectorAll('button[data-op=toggleLease]')].find((x) => x.textContent.trim() === '▸'); if (!b) break; b.click(); }
    await wait(60); sweep();
  }
  for (const c of document.querySelectorAll('#filebar [data-act=file]')) { c.click(); await wait(60); sweep(); }
  const p = document.querySelector('#filebar [data-act=portfolio]'); if (p) { p.click(); await wait(100); sweep(); }
  await wait(300); sweep();
  return out;
})()`), 30000, label + " scan").then((o) => {
  check(o.onAttrs.length === 0, `${label}: elements with on* attributes: ${[...new Set(o.onAttrs)].slice(0, 6).join(", ")}`);
  check(o.injected.length === 0, `${label}: injected markup: ${[...new Set(o.injected)].slice(0, 6).join(", ")}`);
  if (expectPayloadText) check(o.textHasPayload, `${label}: payload text should be visible as plain text (is the fixture rendered at all?)`);
  console.log(`${label}: ${o.tabs} tabs scanned`);
}, (e) => check(false, `${label}: ${e.message} (page busy, usually a dialog storm from injected handlers)`));

// 1. the all-fields fixture through the ?url= deep link
await go("?url=" + encodeURIComponent(`http://127.0.0.1:${PORT}/demo/hostile-test.ore`));
await scan("hostile-test.ore via ?url=", true);
check(dialogs.length === 0, `hostile-test.ore: dialogs fired: ${JSON.stringify(dialogs.slice(0, 3))}`);

// 2. engine-valid hostile deals through paste: output tabs, then the portfolio view
try {
await go();
for (const text of valid) {
  await ev(`(() => { document.getElementById('drop').style.display = 'block'; document.getElementById('pastebox').hidden = false; document.getElementById('pastetext').value = ${JSON.stringify(text)}; document.getElementById('pasteopen').click(); })()`);
  await sleep(500);
}
const nfiles = await ev(`document.querySelectorAll('#filebar [data-act=file]').length`);
check(nfiles === 2, `pasted two hostile example deals, got ${nfiles} file chips`);
await scan("two engine-valid hostile deals (paste)", true);
check(dialogs.length === 0, `valid hostile deals: dialogs fired: ${JSON.stringify(dialogs.slice(0, 3))}`);
check(consoleErrs.length === 0, `uncaught page exceptions: ${consoleErrs.slice(0, 2).join(" | ")}`);

} catch (e) { check(false, `phase 2 aborted: ${e.message} (page wedged by injected handlers)`); }

ws.close(); proc.kill(); server.close();
await sleep(300); try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* chrome may still hold files */ }
console.log(failures ? `xss-browser: ${failures} FAILED` : "xss-browser: all checks passed");
process.exit(failures ? 1 : 0);
