// Build the documentation site: node docs/build-site.mjs  (npm run docs:build)
//
// Renders the markdown listed in docs/nav.json to static HTML under site/ and
// copies the files the project home page and the viewer already need (the
// viewer, the built engine, the examples, reference.html, llms.txt, the JSON
// Schema files). Only the repo's existing "marked" dev dependency is used.
// No JavaScript ships in the rendered pages.
//
// Environment: ORE_SITE_BASE sets the URL path prefix used by 404.html, the one
// page that can be served from any depth (default "/Open-Real-Estate/").
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "site");
const nav = JSON.parse(readFileSync(join(root, "docs", "nav.json"), "utf8"));
const base = process.env.ORE_SITE_BASE || "/Open-Real-Estate/";

const exists = (p) => existsSync(join(root, p));
const isDir = (p) => exists(p) && statSync(join(root, p)).isDirectory();

// ---- page table: source markdown path -> output path (both repo/site-relative, posix)
const pages = new Map();
for (const section of nav.sections) {
  for (const p of section.pages) {
    if (!exists(p.src)) throw new Error(`docs/nav.json: ${p.src} does not exist`);
    const dir = posix.dirname(p.src);
    const file = posix.basename(p.src);
    let o;
    if (file === "README.md") o = dir === "." ? "readme.html" : `${dir}/index.html`;
    else o = p.src.replace(/\.md$/, ".html");
    pages.set(p.src, { title: p.title, out: o });
  }
}
const staticPaths = nav.static;
for (const s of staticPaths) if (!exists(s)) throw new Error(`docs/nav.json: static path ${s} does not exist`);
const isStatic = (p) => staticPaths.some((s) => p === s || p.startsWith(s + "/"));
// A README that would land on a copied file (the viewer's demo/index.html) is
// published as <dir>/readme.html instead, so nothing is overwritten.
for (const page of pages.values()) {
  if (exists(page.out) && isStatic(page.out)) page.out = page.out.replace(/index\.html$/, "readme.html");
  if (exists(page.out) && isStatic(page.out)) throw new Error(`${page.out} collides with a copied file`);
}

function rel(from, to) {
  if (to === from) return posix.basename(to);
  const r = posix.relative(posix.dirname(from), to.replace(/\/$/, "")) || ".";
  return to.endsWith("/") ? r + "/" : r;
}

// ---- link rewriting
let current; // repo path of the markdown file being rendered
const ghUrl = (kind, p) => `${nav.repo}/${kind}/${nav.branch}/${p}`;

function rewrite(href) {
  if (!href || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return href; // absolute URL, mailto:
  if (href.startsWith("#")) return href;
  const m = href.match(/^([^#?]*)([?#].*)?$/);
  const path = decodeURI(m[1]);
  const tail = m[2] || "";
  const target = posix.normalize(posix.join(posix.dirname(current), path)).replace(/\/$/, "");
  const from = pages.get(current).out;
  if (pages.has(target)) return rel(from, pages.get(target).out) + tail;
  if (isDir(target)) {
    // a copied directory with its own index.html (the viewer) wins over its README
    if (isStatic(target) && exists(`${target}/index.html`)) return rel(from, target + "/") + tail;
    const readme = `${target}/README.md`;
    if (pages.has(readme)) return rel(from, pages.get(readme).out) + tail;
    return ghUrl("tree", target) + tail;
  }
  if (!exists(target)) throw new Error(`${current}: link target not found: ${href}`);
  if (isStatic(target)) return rel(from, target) + tail;
  if (target.endsWith(".md")) return ghUrl("blob", target) + tail;
  return ghUrl("blob", target) + tail;
}

// ---- headings with GitHub-style ids, so existing #anchors keep working
const strip = (s) => s.replace(/<[^>]*>/g, "").replace(/&[a-z]+;/g, "");
let seen;
function slug(text) {
  let s = strip(text).toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
  const n = seen.get(s) || 0;
  seen.set(s, n + 1);
  return n ? `${s}-${n}` : s;
}
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

marked.use({
  gfm: true,
  walkTokens(token) {
    if (token.type === "link" || token.type === "image") token.href = rewrite(token.href);
  },
  renderer: {
    heading({ tokens, depth, text }) {
      const id = slug(text);
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}<a class="anchor" href="#${id}" aria-label="Link to this section">#</a></h${depth}>\n`;
    },
    // raw HTML in the markdown keeps its relative links/images working
    html({ text }) {
      return text.replace(/(\b(?:href|src)=")([^"]+)(")/g, (_, a, u, c) => a + rewrite(u) + c);
    },
  },
});

// ---- page template
const css = `
:root{--bg:#fff;--ink:#1a2433;--muted:#5b6b80;--line:#dfe5ec;--side:#f6f8fa;--accent:#0b5fff;--code-bg:#f1f4f8;--pre-bg:#0f1722;--pre-ink:#d5dde8}
@media (prefers-color-scheme:dark){:root{--bg:#10151c;--ink:#e3e9f0;--muted:#98a6b8;--line:#263140;--side:#151c25;--accent:#7cb0ff;--code-bg:#1b2431;--pre-bg:#0a0f15;--pre-ink:#d5dde8}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.6 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--accent)}
.layout{display:flex;min-height:100vh}
nav.side{width:280px;flex:none;background:var(--side);border-right:1px solid var(--line);padding:20px 18px;font-size:14px}
nav.side .brand{font-weight:700;font-size:18px;color:var(--ink);text-decoration:none;display:block;margin-bottom:14px}
nav.side h2{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:18px 0 6px}
nav.side ul{list-style:none;margin:0;padding:0}
nav.side li a{display:block;padding:3px 8px;border-radius:5px;color:var(--ink);text-decoration:none}
nav.side li a:hover{background:var(--code-bg)}
nav.side li a[aria-current=page]{background:var(--accent);color:#fff}
main{flex:1;min-width:0;max-width:880px;padding:28px 40px 64px}
h1,h2,h3,h4{line-height:1.25;margin:1.6em 0 .5em}
h1{font-size:2em;margin-top:0}
h1,h2{border-bottom:1px solid var(--line);padding-bottom:.25em}
.anchor{margin-left:.4em;font-weight:400;text-decoration:none;visibility:hidden}
:is(h1,h2,h3,h4):hover .anchor{visibility:visible}
code{background:var(--code-bg);padding:.1em .35em;border-radius:4px;font:.9em ui-monospace,Menlo,Consolas,monospace}
pre{background:var(--pre-bg);color:var(--pre-ink);padding:14px 16px;border-radius:8px;overflow:auto;line-height:1.45}
pre code{background:none;padding:0;color:inherit}
table{border-collapse:collapse;display:block;overflow:auto;max-width:100%}
th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
th{background:var(--side)}
blockquote{margin:1em 0;padding:.1em 1em;border-left:4px solid var(--line);color:var(--muted)}
img{max-width:100%;height:auto}
footer{margin-top:48px;padding-top:12px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
@media (max-width:760px){.layout{display:block}nav.side{width:auto;border-right:0;border-bottom:1px solid var(--line)}main{padding:20px}}
`;

function sidebar(from, abs) {
  const href = (p) => (abs ? p : rel(from, p));
  let h = `<nav class="side" aria-label="Documentation"><a class="brand" href="${href("index.html")}">ORE</a>\n`;
  for (const s of nav.sections) {
    h += `<h2>${esc(s.title)}</h2><ul>\n`;
    for (const p of s.pages) {
      const o = pages.get(p.src).out;
      h += `<li><a href="${href(o)}"${o === from ? ' aria-current="page"' : ""}>${esc(p.title)}</a></li>\n`;
    }
    h += `</ul>\n`;
  }
  h += `<h2>Also</h2><ul>\n`;
  for (const l of nav.links) h += `<li><a href="${href(l.href)}">${esc(l.title)}</a></li>\n`;
  h += `<li><a href="${nav.repo}">Source on GitHub</a></li></ul></nav>\n`;
  return h;
}

function layout({ title, from, body, abs = false, src }) {
  const href = (p) => (abs ? p : rel(from, p));
  const css_ = href("assets/site.css");
  const edit = src ? `<footer>Source: <a href="${ghUrl("blob", src)}">${esc(src)}</a> in the repository.</footer>` : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} - ORE</title>
<link rel="stylesheet" href="${css_}">
</head>
<body>
<div class="layout">
${sidebar(from, abs)}<main>
${body}
${edit}
</main>
</div>
</body>
</html>
`;
}

// ---- build
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets"), { recursive: true });
writeFileSync(join(out, "assets", "site.css"), css.trim() + "\n");

for (const s of staticPaths) {
  mkdirSync(dirname(join(out, s)), { recursive: true });
  cpSync(join(root, s), join(out, s), { recursive: true });
}

let n = 0;
for (const [src, page] of pages) {
  current = src;
  seen = new Map();
  const md = readFileSync(join(root, src), "utf8").replace(/\r\n/g, "\n");
  const body = marked.parse(md);
  const dest = join(out, page.out);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, layout({ title: page.title, from: page.out, body, src }));
  n++;
}

const notFound = `<h1 id="not-found">Page not found</h1>
<p>That page does not exist on this site. Try the sidebar, the <a href="${base}">home page</a>, or the <a href="${base}demo/">viewer</a>.</p>`;
const abs404 = layout({ title: "Page not found", from: "404.html", body: notFound, abs: true }).replace(
  /(href|src)="(?!https?:|#|\/)([^"]*)"/g,
  (_, a, u) => `${a}="${base}${u}"`,
);
writeFileSync(join(out, "404.html"), abs404);

console.log(`Built ${n} pages, ${staticPaths.length} static paths and 404.html into site/.`);
