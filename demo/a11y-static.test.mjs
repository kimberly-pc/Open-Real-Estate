// Static accessibility rules for demo/index.html. Dependency-free: it reads the
// page as text, so it checks the markup and the script's templates, not a live DOM.
// A keyboard and ARIA walk in a real browser is a separate manual/headless step
// (see demo/README.md); this test keeps the rules from regressing in CI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const html = readFileSync(fileURLToPath(new URL("./index.html", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const scriptMatch = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
const script = scriptMatch ? scriptMatch[1] : "";
const css = (html.match(/<style>([\s\S]*?)<\/style>/) ?? [, ""])[1];
const markup = html.replace(/<script[^>]*>[\s\S]*?<\/script>/, "").replace(/<style>[\s\S]*?<\/style>/, "");

const tags = (src) => [...src.matchAll(/<([a-zA-Z][\w-]*)((?:\s+[^<>]*?)?)\s*\/?>/g)].map((m) => ({ name: m[1].toLowerCase(), attrs: m[2], raw: m[0], index: m.index }));
const attr = (t, n) => (t.attrs.match(new RegExp(`(?:^|\\s)${n}(?:=(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`)) ?? [])[0] === undefined ? null
  : (t.attrs.match(new RegExp(`(?:^|\\s)${n}(?:=(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`)).slice(1).find((x) => x !== undefined) ?? "");

test("document basics: language, title, skip link to an existing target", () => {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  const skip = tags(markup).find((t) => t.name === "a" && /\bskip\b/.test(attr(t, "class") ?? ""));
  assert.ok(skip, "a .skip link exists");
  const target = attr(skip, "href").replace(/^#/, "");
  assert.ok(new RegExp(`id="${target}"`).test(markup), `skip link target #${target} exists`);
  // the target is the content region itself (drop zone, deal and portfolio views), not an empty marker
  const region = tags(markup).find((t) => attr(t, "id") === target);
  assert.ok(region.name === "div" && attr(region, "tabindex") === "-1", "skip target is a focusable block");
  const regionEnd = markup.indexOf('<div id="refreshflash"');
  const inside = markup.slice(region.index, regionEnd);
  for (const id of ["drop", "single", "portfolio"]) assert.ok(inside.includes(`id="${id}"`), `skip target contains #${id}`);
  const firstFocusable = tags(markup).find((t) => ["a", "button", "input", "select", "textarea"].includes(t.name));
  assert.equal(firstFocusable.index, skip.index, "the skip link is the first focusable element");
});

test("landmarks: every <main> is named; header and footer present", () => {
  for (const m of tags(markup).filter((t) => t.name === "main")) assert.ok(attr(m, "aria-label"), `main#${attr(m, "id")} has aria-label`);
  assert.ok(tags(markup).some((t) => t.name === "header"));
  assert.ok(tags(markup).some((t) => t.name === "footer"));
});

test("drop zone: a real button inside it opens the file picker from the keyboard", () => {
  const drop = tags(markup).find((t) => attr(t, "id") === "drop");
  assert.ok(drop, "#drop exists");
  assert.ok(attr(drop, "role") && attr(drop, "aria-label"), "#drop is a named group, not a bare div");
  const dropBody = markup.slice(drop.index);
  assert.match(dropBody, /<button[^>]*id="choosebtn"/, "a <button id=choosebtn> lives inside #drop");
  assert.match(script, /\$\("drop"\)\.onclick\s*=\s*\(\)\s*=>\s*pickFiles\(\)/, "mouse click anywhere on the zone still picks files");
  assert.ok(!/tabindex="-?\d+"[^>]*id="drop"|id="drop"[^>]*tabindex/.test(markup), "no nested-interactive role=button on #drop itself");
});

test("tabs: tablist, tab, tabpanel roles and arrow-key handling", () => {
  const nav = tags(markup).find((t) => attr(t, "id") === "tabs");
  assert.equal(attr(nav, "role"), "tablist");
  assert.ok(attr(nav, "aria-label"));
  for (const id of ["summary", "rentroll", "expenses", "market", "valuation", "outputs", "warnings", "json"]) {
    const p = tags(markup).find((t) => attr(t, "id") === `tab-${id}`);
    assert.ok(p, `section tab-${id}`);
    assert.equal(attr(p, "role"), "tabpanel", `tab-${id} role`);
    assert.equal(attr(p, "aria-labelledby"), `tabbtn-${id}`, `tab-${id} labelled by its tab`);
  }
  assert.match(script, /role="tab"/);
  assert.match(script, /aria-selected/);
  assert.match(script, /role="tab" id="tabbtn-\$\{id\}"[^`]*aria-selected="false"/, "the tab template starts with aria-selected");
  assert.match(script, /setAttribute\("aria-selected", on \? "true" : "false"\)/, "activate() keeps aria-selected current");
  assert.match(script, /aria-controls="tab-/);
  assert.match(script, /id="tabbtn-/);
  for (const k of ["ArrowRight", "ArrowLeft", "Home", "End"]) assert.ok(new RegExp(`\\b${k}\\b`).test(script), `tab keydown handles ${k}`);
  assert.match(script, /tabindex[^;\n]*-1|setAttribute\("tabindex"/, "roving tabindex");
});

test("interactive things are buttons, or carry role + tabindex + a key handler", () => {
  // Template and static markup: data-act / data-op / data-t / data-deal must sit on a button.
  const all = tags(html);
  for (const t of all) {
    if (/\b(?:data-act|data-t|data-op|data-x)=/.test(t.attrs)) {
      assert.ok(t.name === "button" || (attr(t, "role") && attr(t, "tabindex") !== null), `${t.raw.slice(0, 80)} is not keyboard-operable`);
    }
  }
  // Fake buttons: a span/div/td/tr/li with role=button must have tabindex.
  for (const t of all.filter((x) => ["span", "div", "td", "tr", "li", "a"].includes(x.name) && /role="(button|tab|link|checkbox)"/.test(x.attrs))) {
    assert.ok(attr(t, "tabindex") !== null, `${t.raw.slice(0, 80)} needs tabindex`);
  }
  // Anchors that act like buttons.
  assert.ok(!/<a\b[^>]*href="#"[^>]*>/.test(html), "no <a href=#> used as a button");
});

test("no onclick on non-interactive elements", () => {
  assert.ok(!/\sonclick=/.test(html), "no inline onclick attributes");
  // `X.querySelectorAll("<sel>").forEach(... .onclick =` where the selector is a non-interactive element.
  const nonInteractive = /querySelectorAll\("(tr|td|span|div|li|p)\b([^"]*)"\)\.forEach\(\(?(\w+)\)? => \{?\s*\3\.onclick/g;
  for (const m of script.matchAll(nonInteractive)) {
    const sel = m[1] + m[2];
    assert.equal(sel, "tr.rowlink", `unexpected click handler on ${sel}`);
    // the one allowed case is a mouse shortcut: it needs a real button for the keyboard
    assert.match(script, /<button[^>]*class="linkbtn"[^>]*data-deal=/, "tr.rowlink rows carry a real button");
  }
  // chips in the file bar are buttons
  assert.ok(!/<span class="chip[^"]*"[^>]*data-act=/.test(script), "file-bar chips are not spans");
});

test("live regions: flash message, status line, editor messages", () => {
  const flash = tags(markup).find((t) => attr(t, "id") === "refreshflash");
  assert.ok(/^(polite|assertive)$/.test(attr(flash, "aria-live") ?? ""), "#refreshflash aria-live");
  assert.ok(["status", "alert"].includes(attr(flash, "role")), "#refreshflash role");
  const msg = tags(markup).find((t) => attr(t, "id") === "examples-msg");
  assert.ok(attr(msg, "aria-live"), "#examples-msg aria-live");
  assert.match(script, /id="ed-msg"[^>]*(aria-live|role="alert")/, "#ed-msg announces");
  // the flash element must stay in the accessibility tree: no display:none toggling
  assert.ok(!/#refreshflash\s*\{[^}]*display:\s*none/.test(css), "#refreshflash is not display:none (live regions need to stay rendered)");
});

test("every input, select and textarea is labelled", () => {
  const all = tags(markup);
  for (const t of all.filter((x) => ["input", "select", "textarea"].includes(x.name))) {
    if (/\btype="hidden"|(?:^|\s)hidden(?:\s|$)/.test(t.attrs)) continue;
    const id = attr(t, "id");
    const wrapped = (() => {
      const before = markup.slice(0, t.index), open = before.lastIndexOf("<label"), close = before.lastIndexOf("</label>");
      return open > close;
    })();
    const forLabel = id && new RegExp(`<label[^>]*for="${id}"`).test(markup);
    assert.ok(attr(t, "aria-label") || attr(t, "aria-labelledby") || wrapped || forLabel, `unlabelled: ${t.raw.slice(0, 90)}`);
  }
  // Inputs generated into the tabs get a name from their row/column or card in a post-render pass.
  assert.match(script, /function labelFields\(/, "labelFields post-render pass exists");
  assert.match(script, /querySelectorAll\("input[^"]*select[^"]*textarea|querySelectorAll\("input,\s*select,\s*textarea/);
  assert.match(script, /setAttribute\("aria-label"/);
  // generated chips with a <select> carry a name in the template
  assert.match(script, /<select class="chip action" id="expick"[^>]*aria-label=/);
  // every template-literal <input> either has aria-label inline or is covered by the pass
  assert.match(script, /labelFields\(document\.body\)|labelFields\(\)/, "render() calls labelFields");
});

test("table headers have scope", () => {
  assert.match(script, /function a11yTables\(|th\[scope\]|setAttribute\("scope"/, "a pass sets scope on th");
  assert.match(script, /setAttribute\("scope", "col"\)/);
  assert.match(script, /a11yTables\(/);
});

test("focus is visible and never removed", () => {
  assert.match(css, /:focus-visible\s*\{[^}]*outline:\s*2px solid/, "a :focus-visible ring exists");
  for (const m of css.matchAll(/([^{}]+)\{([^}]*outline:\s*(?:none|0)[^}]*)\}/g)) {
    assert.fail(`outline removed in rule: ${m[1].trim()}`);
  }
  assert.ok(!/tabindex="[1-9]/.test(html), "no positive tabindex");
  assert.match(css, /\.skip:focus/, "skip link becomes visible on focus");
});

// ---- colour contrast: the palette in :root, plus the fixed pairs the CSS uses
const vars = Object.fromEntries([...css.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{3,6})/g)].map((m) => [m[1], m[2]]));
const hex = (h) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h);
const lum = (h) => {
  const c = [1, 3, 5].map((i) => parseInt(hex(h).slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const v = (n) => vars[n];

test("colour contrast: text pairs meet WCAG AA (4.5:1); the page has no dark scheme", () => {
  assert.ok(!/prefers-color-scheme/.test(css), "if a dark scheme is added, add its pairs here");
  const pairs = [
    ["ink on card", v("ink"), v("card")], ["ink on page", v("ink"), v("bg")],
    ["muted on card", v("muted"), v("card")], ["muted on page", v("muted"), v("bg")], ["muted on th", v("muted"), "#fbfcfd"],
    ["muted on row hover", v("muted"), "#f3f7ff"],
    ["accent on card", v("accent"), v("card")], ["accent on page", v("accent"), v("bg")], ["accent on selected chip", v("accent"), "#eef4ff"],
    ["accent on row hover", v("accent"), "#f3f7ff"],
    ["white on accent", "#ffffff", v("accent")], ["white on accent hover", "#ffffff", "#0047cc"],
    ["good on card", v("good"), v("card")], ["good on ok box", v("good"), "#effaf2"],
    ["warn on card", v("warn"), v("card")], ["warn on warn box", v("warn"), "#fff8eb"],
    ["bad on card", v("bad"), v("card")], ["bad on error box", v("bad"), "#fdf0ef"],
    ["white on flash", "#ffffff", v("ink")],
  ];
  const colour = (s) => (s.startsWith("var(") ? v(s.slice(6, -1)) : s);
  const pill = css.match(/\.pill\s*\{[^}]*background:\s*(#[0-9a-f]{3,6})[^}]*color:\s*(#[0-9a-f]{3,6}|var\(--[\w-]+\))/i);
  assert.ok(pill, "tab count pill colours found");
  pairs.push(["tab count pill", colour(pill[2]), pill[1]]);
  const ph = css.match(/::placeholder\s*\{\s*color:\s*([^;}\s]+)/);
  assert.ok(ph, "placeholder colour found");
  pairs.push(["placeholder on card", colour(ph[1]), v("card")]);
  for (const [name, fg, bg] of pairs) assert.ok(ratio(fg, bg) >= 4.5, `${name}: ${fg} on ${bg} is ${ratio(fg, bg).toFixed(2)}:1, below 4.5:1`);
});

test("file-bar chips that are buttons keep the look of .chip, .chip.on and .chip.action", () => {
  // `#filebar button.chip` resets the button's own font and colour. It has higher specificity than
  // `.chip.on` and `.chip.action`, so it must not flatten them: each state is restated at the same weight.
  const base = css.match(/#filebar button\.chip\s*\{([^}]*)\}/);
  assert.ok(base, "#filebar button.chip rule exists");
  assert.ok(!/color:\s*inherit/.test(base[1]), "#filebar button.chip does not inherit colour over .chip.on / .chip.action");
  const on = css.match(/#filebar button\.chip\.on\s*\{([^}]*)\}/);
  assert.ok(on && /(?:^|[;\s])color:\s*var\(--accent\)/.test(on[1]) && /font-weight:\s*600/.test(on[1]), "active chip button: accent colour, weight 600");
  const action = css.match(/#filebar button\.chip\.action\s*\{([^}]*)\}/);
  assert.ok(action && /(?:^|[;\s])color:\s*var\(--muted\)/.test(action[1]) && /border-style:\s*dashed/.test(action[1]), "action chip button: muted, dashed");
  // the original look being preserved
  assert.match(css, /\.chip\.on\s*\{[^}]*color:\s*var\(--accent\)[^}]*font-weight:\s*600/);
  assert.match(css, /\.chip\.action\s*\{[^}]*color:\s*var\(--muted\)/);
});

test("generated field names come from the row, column or card label plus the data-path leaf", () => {
  assert.match(script, /function composeName\(/, "name composer exists");
  assert.match(script, /function labelFields\(/);
  const fn = script.slice(script.indexOf("function labelFields("), script.indexOf("function a11yTables("));
  assert.match(fn, /leafWords\(/, "the leaf of the data path is used");
  assert.match(fn, /composeName\(label, leaf/, "label and leaf are composed");
  assert.match(fn, /colSpan/, "a header is matched by column span, so a colspan cell gets none");
  assert.match(fn, /if \(\/\^Profile:\/\.test\(profile\)\) prefix = profile\.replace/, "leasing-profile fields carry the profile key");
  assert.match(fn, /if \(detail\) \{ const main = detail\.previousElementSibling; if \(main && mainRows\(main\.closest\("table"\)\)\.includes\(main\)\) prefix = rowName\(main\)/, "form fields in an expanded row carry the lease they belong to");
  assert.match(fn, /if \(detail\) \{ const main = detail\.previousElementSibling; if \(main\) prefix = rowName\(main\)/, "grid fields in an expanded row carry the lease they belong to");
  assert.match(fn, /if \(same\.length > 1\) \{[\s\S]*?from year[\s\S]*?of \$\{same\.length\}/, "repeated fields in one place are told apart");
  // the first-label-to-the-left heuristic named every control in a form row after the first row label
  assert.ok(!/for \(const c of row\.cells\) \{\s*if \(c === cell\) break;\s*const f = c\.querySelector/.test(fn), "old first-cell-wins row naming is gone");
  // "Value" is the last-resort name only: one place, not a per-case fallback
  assert.equal((fn.match(/"Value"/g) ?? []).length, 1, "a single last-resort name");
  // Each stepped Recov./Below NOI header is spoken in full
  assert.match(script, /<th aria-label="Recoverable"/);
});

test("focus is restored after a redraw replaces the control that was activated", () => {
  assert.match(script, /function render\(focusTarget\)/, "render takes a focus target");
  assert.match(script, /focusTarget === "tab" \?/, "and can focus the selected tab");
  assert.match(script, /act === "portfolio"\) \{ state\.active = "portfolio"; render\(/, "portfolio chip passes a target");
  assert.match(script, /act === "file"\) \{ state\.active = Number\(el\.dataset\.id\); render\(`#filebar \[data-act="file"\]\[data-id="\$\{el\.dataset\.id\}"\]`\)/, "file chip refocuses its replacement");
  assert.match(script, /tr\.onclick = \(\) => \{ state\.active = Number\(tr\.dataset\.deal\); render\("tab"\)/, "portfolio row opens a deal with focus on its tab");
  assert.match(script, /loadExamples\(b\.dataset\.x === "__all" \? EXAMPLES : \[b\.dataset\.x\], /, "example buttons pass a target");
  assert.match(script, /function addEntry\(entry, focusTarget\)[\s\S]*?render\(focusTarget\)/);
});

test("flash clears the live region before it sets, so identical text announces again", () => {
  const f = script.slice(script.indexOf("function flash("), script.indexOf("// ---", script.indexOf("function flash(")));
  assert.match(f, /el\.textContent = "";\s*setTimeout\(\(\) => \{ el\.textContent = msg; \}/);
  assert.ok(!/^\s*el\.textContent = msg;/m.test(f), "no direct synchronous set of the message");
});
