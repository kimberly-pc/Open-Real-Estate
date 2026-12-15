// Link check for the built site: node docs/check-site.mjs  (npm run docs:check)
// Exits 1 if any internal href/src in site/**/*.html points at a missing file
// or a missing #anchor. External (http/https/mailto) links are not fetched.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
if (!existsSync(site)) {
  console.error("site/ not found. Run: npm run docs:build");
  process.exit(1);
}

const htmlFiles = [];
(function walk(d) {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".html")) htmlFiles.push(p);
  }
})(site);

const idCache = new Map();
const idsOf = (file) => {
  if (!idCache.has(file)) {
    const html = readFileSync(file, "utf8");
    idCache.set(file, new Set([...html.matchAll(/\b(?:id|name)="([^"]+)"/g)].map((m) => m[1])));
  }
  return idCache.get(file);
};

// 404.html uses absolute site paths; check it against the build's base.
const base = process.env.ORE_SITE_BASE || "/Open-Real-Estate/";
let checked = 0;
const bad = [];
for (const file of htmlFiles) {
  const html = readFileSync(file, "utf8");
  for (const m of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
    let u = m[1];
    if (!u || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u)) continue;
    checked++;
    let target;
    const [pathPart, frag] = [u.split("#")[0].split("?")[0], u.includes("#") ? u.slice(u.indexOf("#") + 1) : ""];
    if (u.startsWith("#")) target = file;
    else if (pathPart.startsWith("/")) {
      if (!pathPart.startsWith(base)) { bad.push(`${relative(site, file)}: ${u} (outside base ${base})`); continue; }
      target = join(site, decodeURI(pathPart.slice(base.length)));
    } else target = resolve(dirname(file), decodeURI(pathPart));
    if (!target.startsWith(site + sep) && target !== site) { bad.push(`${relative(site, file)}: ${u} (escapes site)`); continue; }
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
    if (!existsSync(target)) { bad.push(`${relative(site, file)}: ${u} (missing file)`); continue; }
    if (frag && target.endsWith(".html") && !idsOf(target).has(decodeURIComponent(frag)))
      bad.push(`${relative(site, file)}: ${u} (missing anchor #${frag})`);
  }
}
console.log(`Checked ${checked} internal links in ${htmlFiles.length} pages.`);
if (bad.length) {
  console.error(`${bad.length} broken link(s):\n` + [...new Set(bad)].map((b) => "  " + b).join("\n"));
  process.exit(1);
}
console.log("No broken internal links.");
