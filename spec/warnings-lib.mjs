// Shared logic for the warning and lint code catalogue (spec/warnings.json).
// Used by spec/build-warnings-md.mjs (page generator) and
// engine/golden/warnings-catalogue.test.mjs (drift test).

/**
 * Static scan of engine text (engine/src/index.ts or engine/dist/index.js).
 * Returns the codes found at literal emit sites, plus a count of emit sites
 * whose code is not a literal, so a computed code cannot slip past the scan.
 */
export function scanEmitted(text) {
  const engine = new Set();
  const lint = new Map(); // code -> Set(severity)
  // Engine warnings go through one path, ctx.warnings.add(code, message, key).
  // The scan matches `.add("code", ` on ANY receiver (a one-argument Set.add is
  // not matched), so a warning raised through another variable is still seen.
  for (const m of text.matchAll(/\.add\(\s*"([a-z_]+)"\s*,/g)) engine.add(m[1]);
  for (const m of text.matchAll(/\blintIssue\(\s*"(error|warning)",\s*"([a-z_]+)"/g)) {
    if (!lint.has(m[2])) lint.set(m[2], new Set());
    lint.get(m[2]).add(m[1]);
  }
  const engineCalls = [...text.matchAll(/\bwarnings\.add\(/g)].length;
  // Every call site minus the function definition itself.
  const lintCalls = [...text.matchAll(/\blintIssue\(/g)].length - [...text.matchAll(/function lintIssue\(/g)].length;
  const engineLiteral = [...text.matchAll(/\bwarnings\.add\(\s*"[a-z_]+"/g)].length;
  const lintLiteral = [...text.matchAll(/\blintIssue\(\s*"(?:error|warning)",\s*"[a-z_]+"/g)].length;
  return {
    engine,
    lint,
    nonLiteralEngine: engineCalls - engineLiteral,
    nonLiteralLint: lintCalls - lintLiteral,
  };
}

/** The one engine call that forwards a code from a per-deal result (portfolio roll-up). */
export const ALLOWED_NONLITERAL_ENGINE = 1;

/** Compare a scan to a catalogue; returns a list of problem strings (empty = in sync). */
export function compareCatalogue(catalogue, scan) {
  const problems = [];
  const byCode = new Map();
  for (const e of catalogue.codes) {
    if (byCode.has(e.code)) problems.push(`catalogue lists ${e.code} twice`);
    byCode.set(e.code, e);
    for (const f of ["code", "kind", "severity", "meaning", "action"]) {
      if (typeof e[f] !== "string" || e[f].trim() === "") problems.push(`catalogue entry ${e.code ?? "?"} has no ${f}`);
    }
    if (e.kind !== "engine" && e.kind !== "lint") problems.push(`catalogue entry ${e.code}: kind must be engine or lint`);
    if (e.kind === "engine" && e.severity !== "warning") problems.push(`catalogue entry ${e.code}: engine codes are warnings`);
    if (e.kind === "lint" && e.severity !== "error" && e.severity !== "warning") problems.push(`catalogue entry ${e.code}: lint severity must be error or warning`);
  }
  for (const c of scan.engine) {
    const e = byCode.get(c);
    if (!e) problems.push(`engine emits ${c}, which is not in the catalogue`);
    else if (e.kind !== "engine") problems.push(`${c} is emitted as an engine warning but catalogued as ${e.kind}`);
  }
  for (const [c, sevs] of scan.lint) {
    const e = byCode.get(c);
    if (!e) problems.push(`lint() emits ${c}, which is not in the catalogue`);
    else if (e.kind !== "lint") problems.push(`${c} is emitted by lint() but catalogued as ${e.kind}`);
    else if (sevs.size !== 1 || !sevs.has(e.severity)) problems.push(`${c}: lint() emits severity ${[...sevs].join("/")}, catalogue says ${e.severity}`);
  }
  for (const e of catalogue.codes) {
    if (e.kind === "engine" && !scan.engine.has(e.code)) problems.push(`catalogue lists ${e.code}, which the engine cannot emit`);
    if (e.kind === "lint" && !scan.lint.has(e.code)) problems.push(`catalogue lists ${e.code}, which lint() cannot emit`);
  }
  if (scan.nonLiteralEngine !== ALLOWED_NONLITERAL_ENGINE) problems.push(`found ${scan.nonLiteralEngine} engine warning emit sites with a computed code (expected ${ALLOWED_NONLITERAL_ENGINE}: the portfolio roll-up); add a literal or extend the scan`);
  if (scan.nonLiteralLint !== 0) problems.push(`found ${scan.nonLiteralLint} lintIssue calls with a computed code or severity`);
  return problems;
}

/**
 * Check spec/validation.md against the catalogue: every lint code has a table
 * row whose second cell is the catalogued severity. Returns problem strings.
 */
export function checkValidationDoc(catalogue, doc) {
  const problems = [];
  for (const e of catalogue.codes.filter((x) => x.kind === "lint")) {
    const m = new RegExp("^\\|\\s*`" + e.code + "`\\s*\\|\\s*([a-z]+)\\s*\\|", "m").exec(doc);
    if (!m) problems.push(`${e.code} has no table row in spec/validation.md`);
    else if (m[1] !== e.severity) problems.push(`${e.code}: spec/validation.md says ${m[1]}, catalogue says ${e.severity}`);
  }
  return problems;
}

const esc = (s) => s.replace(/\|/g, "\\|");

/** Render the human page from the catalogue. Deterministic. */
export function renderMarkdown(catalogue) {
  const out = [];
  out.push("# Warning and lint codes");
  out.push("");
  out.push("<!-- Generated from spec/warnings.json by spec/build-warnings-md.mjs. Do not edit by hand; run `npm run warnings`. -->");
  out.push("");
  out.push("Every code the reference engine can emit, from one machine-readable list: [`warnings.json`](warnings.json). `npm test` fails if the engine emits a code that is not listed, if a listed code cannot be emitted, or if this page is stale.");
  out.push("");
  out.push("Two kinds of code exist:");
  out.push("");
  out.push("- **Engine warnings** appear in `warnings[]` on a calculation result. They say the engine used a default, approximation or fallback. The result is still produced, and a warning does not make the file invalid.");
  out.push("- **Lint codes** come from `lint()` and are the conformance ids in [validation.md](validation.md). `error` means the file is invalid; `warning` means a default or fallback still produced a result.");
  out.push("");
  const section = (title, kind) => {
    out.push(`## ${title}`);
    out.push("");
    out.push("| Code | Severity | Meaning | What to do |");
    out.push("|---|---|---|---|");
    for (const e of catalogue.codes.filter((x) => x.kind === kind)) {
      out.push(`| \`${e.code}\` | ${e.severity} | ${esc(e.meaning)} | ${esc(e.action)} |`);
    }
    out.push("");
  };
  section("Engine warnings", "engine");
  section("Lint codes", "lint");
  return out.join("\n");
}
