#!/usr/bin/env node
// Generates spec/warnings.md from spec/warnings.json.
//   node spec/build-warnings-md.mjs          write the page
//   node spec/build-warnings-md.mjs --check  exit 1 if the page is stale
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderMarkdown } from "./warnings-lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const catalogue = JSON.parse(readFileSync(join(here, "warnings.json"), "utf8"));
const page = renderMarkdown(catalogue);
const target = join(here, "warnings.md");

if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(target, "utf8"); } catch { /* missing counts as stale */ }
  // A CRLF checkout (core.autocrlf) must not make the page look stale.
  if (current.replace(/\r\n/g, "\n") !== page) {
    console.error("spec/warnings.md is stale. Run: npm run warnings");
    process.exit(1);
  }
  console.log("spec/warnings.md is up to date.");
} else {
  writeFileSync(target, page);
  console.log(`Wrote spec/warnings.md (${catalogue.codes.length} codes).`);
}
