import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isServable, requestPath } from "./serve-paths.mjs";

test("dev server allows only the add-in files, engine dist and the standalone validator", () => {
  for (const ok of ["/excel-addin/taskpane.html", "/excel-addin/core.mjs", "/engine/dist/index.js", "/validator/ore-validate-standalone.mjs"]) assert.ok(isServable(ok), ok);
  for (const no of ["/.git/config", "/package.json", "/node_modules/ajv/package.json", "/excel-addin/../.git/HEAD", "/engine/src/index.ts", "/examples/single-tenant-nnn.ore", "/excel-addin/core.test.mjs", "/validator/cli.mjs"]) assert.ok(!isServable(no), no);
});

test("dev server binds to loopback only", () => {
  assert.match(readFileSync(new URL("./serve.mjs", import.meta.url), "utf8"), /listen\(port, "127\.0\.0\.1"/);
});

test("a malformed percent escape is rejected, not thrown", () => {
  assert.equal(requestPath("/%E0%A4%A"), null);
  assert.equal(requestPath("/excel-addin/taskpane.html"), "/excel-addin/taskpane.html");
  assert.match(readFileSync(new URL("./serve.mjs", import.meta.url), "utf8"), /writeHead\(400\)/);
});
