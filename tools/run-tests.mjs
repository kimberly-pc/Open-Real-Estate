#!/usr/bin/env node
// List-driven test runner: runs each command in tools/test-suites.txt in order
// and stops at the first failure (same behaviour as the old `a && b && c` line).
//   node tools/run-tests.mjs            run everything
//   node tools/run-tests.mjs --list     print the commands without running them
//   node tools/run-tests.mjs --file <list>   use another list file
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export function readSuites(file = join(root, "tools", "test-suites.txt")) {
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const fileAt = process.argv.indexOf("--file");
  if (fileAt >= 0 && (!process.argv[fileAt + 1] || process.argv[fileAt + 1].startsWith("--"))) {
    console.error("error: --file needs a path to a list file");
    process.exit(2);
  }
  let suites;
  try {
    suites = fileAt >= 0 ? readSuites(process.argv[fileAt + 1]) : readSuites();
  } catch (e) {
    console.error(`error: cannot read the list file: ${e.message}`);
    process.exit(2);
  }
  if (!suites.length) {
    console.error("error: no test commands in the list; refusing to report success");
    process.exit(2);
  }
  if (process.argv.includes("--list")) {
    console.log(suites.join("\n"));
    process.exit(0);
  }
  for (const [i, cmd] of suites.entries()) {
    console.log(`\n[${i + 1}/${suites.length}] ${cmd}`);
    const r = spawnSync(cmd, { cwd: root, shell: true, stdio: "inherit" });
    if (r.status !== 0) {
      console.error(`\nFAILED: ${cmd} (exit ${r.status ?? r.signal})`);
      process.exit(r.status || 1);
    }
  }
  console.log(`\nAll ${suites.length} test commands passed.`);
}
