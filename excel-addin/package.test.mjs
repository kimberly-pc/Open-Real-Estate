// Static checks: functions.json shape and agreement with the code, and the
// manifest's structure (tag balance and required elements; this is NOT Office's
// manifest validation).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { customFunctions } from "./core.mjs";
import { ids } from "./functions.mjs";

const rd = (f) => readFileSync(new URL(f, import.meta.url), "utf8");

test("functions.json is valid JSON and matches the implementations", () => {
  const meta = JSON.parse(rd("./functions.json"));
  const metaIds = meta.functions.map((f) => f.id).sort();
  assert.deepEqual(metaIds, Object.keys(customFunctions).sort());
  assert.deepEqual([...ids].sort(), metaIds);
  for (const f of meta.functions) {
    assert.ok(f.name && f.description && f.result?.type);
    assert.equal(f.parameters[0].name, "ore");
    for (const p of f.parameters) assert.ok(p.name && p.type && p.dimensionality);
  }
});

function balanced(xml) {
  const stack = [];
  const body = xml.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "");
  for (const m of body.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g)) {
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) { if (stack.pop() !== name) return false; } else stack.push(name);
  }
  return stack.length === 0;
}

test("manifest.xml is balanced and has the task-pane essentials", () => {
  const x = rd("./manifest.xml");
  assert.ok(x.startsWith("<?xml"));
  assert.ok(balanced(x));
  assert.ok(!balanced("<a><b></a>"));
  for (const tag of ["Id", "Version", "ProviderName", "DefaultLocale", "DisplayName", "Description", "Hosts", "DefaultSettings", "SourceLocation", "Permissions"]) {
    assert.match(x, new RegExp(`<${tag}[\\s>/]`), tag);
  }
  assert.match(x, /xsi:type="TaskPaneApp"/);
  assert.match(x, /<Id>[0-9a-f-]{36}<\/Id>/);
});

test("html references existing files", () => {
  const h = rd("./taskpane.html");
  assert.match(h, /src="taskpane\.js"/);
  assert.ok(rd("./taskpane.js").includes("./pane.mjs"));
});
