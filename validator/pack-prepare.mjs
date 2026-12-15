#!/usr/bin/env node
// Packaging helper for @ore-format/cli (runs as prepack / postpack).
// The published CLI cannot reach "../spec/schema" (a sibling of the package in
// this repo), so prepack copies the schemas into validator/schema/ and postpack
// removes the copy. validator/schema/ is git-ignored: spec/schema stays the
// only source of truth.
import { cpSync, rmSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "spec", "schema");
const dest = join(here, "schema");

rmSync(dest, { recursive: true, force: true });
if (!process.argv.includes("--clean")) {
  mkdirSync(dest);
  for (const f of readdirSync(src).filter((f) => f.endsWith(".schema.json"))) {
    cpSync(join(src, f), join(dest, f));
  }
}
