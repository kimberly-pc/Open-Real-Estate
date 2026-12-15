#!/usr/bin/env node
// Generates validator/ore-validate-standalone.mjs — a single-file, zero-dependency
// ORE validator for locked-down AI sandboxes and offline environments.
//
// Usage:
//   node validator/build-standalone.mjs          # write validator/ore-validate-standalone.mjs
//   node validator/build-standalone.mjs --check  # exit 1 if out of date

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const outPath = join(here, "ore-validate-standalone.mjs");

const LINT_MARKER = "// ------------------------------------------------------------------ lint";

// Check the extracted module in isolation so a new helper above the marker
// cannot silently produce a validator that fails only on a particular deal.
export function assertLintSelfContained(source) {
  const file = resolve(here, "__lint_dependency_check__.js");
  const options = { allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ESNext, types: [], lib: ["lib.esnext.d.ts"] };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
    resolve(name) === file
      ? ts.createSourceFile(name, source, languageVersion, true, ts.ScriptKind.JS)
      : original(name, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([file], options, host);
  const checker = program.getTypeChecker();
  const missing = new Set();
  function visit(node) {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const propertyName = (ts.isBindingElement(parent) && parent.propertyName === node) || parent.name === node && (
        ts.isPropertyAccessExpression(parent) || ts.isPropertyAssignment(parent) ||
        ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent));
      if (!propertyName && !checker.resolveName(node.text, node, ts.SymbolFlags.Value, false)) missing.add(node.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(program.getSourceFile(file));
  if (missing.size) {
    throw new Error("Standalone lint slice has dependencies outside its section. Move the helper into the lint section or bundle it explicitly: " + [...missing].sort().join(", "));
  }
}

function extractEngineLint() {
  const engineDist = join(root, "engine", "dist", "index.js");
  if (!existsSync(engineDist)) {
    throw new Error(`Missing ${engineDist}. Run \`npm run build\` first.`);
  }
  const src = readFileSync(engineDist, "utf8").replace(/\r\n/g, "\n");
  const versionMatch = src.match(/export const ENGINE_VERSION = "([^"]+)";/);
  if (!versionMatch) {
    throw new Error("Could not find ENGINE_VERSION in engine/dist/index.js");
  }
  const markerIdx = src.indexOf(LINT_MARKER);
  if (markerIdx === -1) {
    throw new Error(`Could not find lint section marker in ${engineDist}`);
  }
  // The lint section calls into evidence.js (cross-field evidence rules). Inline it, wrapped so its
  // private helpers cannot collide with the validator's own names.
  const evidencePath = join(root, "engine", "dist", "evidence.js");
  const evidenceBody = existsSync(evidencePath)
    ? readFileSync(evidencePath, "utf8").replace(/\r\n/g, "\n").replace(/^export /gm, "").trimEnd()
    : "";
  const evidenceBlock = evidenceBody
    ? "const { evidenceIssues, usesEvidence } = (() => {\n" + evidenceBody + "\nreturn { evidenceIssues, usesEvidence };\n})();\n\n"
    : "";
  const lintSource = (evidenceBlock + src.slice(markerIdx)).trimEnd();
  assertLintSelfContained(lintSource);
  return {
    engineVersion: versionMatch[1],
    lintSource,
  };
}

function loadSchemas() {
  const schemaDir = join(root, "spec", "schema");
  const files = readdirSync(schemaDir)
    .filter((f) => f.endsWith(".schema.json"))
    .sort();
  const schemas = {};
  for (const f of files) {
    schemas[f] = JSON.parse(readFileSync(join(schemaDir, f), "utf8"));
  }
  return schemas;
}

export function generateStandaloneSource() {
  const cliPkg = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
  const { engineVersion, lintSource } = extractEngineLint();
  const schemas = loadSchemas();
  const formatSource = readFileSync(join(here, "standalone-formats.js"), "utf8").replace(/\r\n/g, "\n").trimEnd();

  const schemaEntries = Object.entries(schemas)
    .map(([name, obj]) => `  ${JSON.stringify(name)}: ${JSON.stringify(obj)},`)
    .join("\n");

  return `#!/usr/bin/env node
// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Regenerate with: npm run build:standalone
//
// ORE Standalone Validator — single-file, zero-dependency JSON Schema (Draft 2020-12)
// and cross-field lint validator for .ore files. Designed to be pasted directly into
// locked-down AI sandboxes or run offline with Node.js (no npm install required).
//
// CLI usage:
//   node ore-validate-standalone.mjs deal.ore [more.ore | dir ...] [--json]
//
// Library usage (pure functions, no static imports):
//   import { validate, validateSchema, lint, SCHEMAS } from "./ore-validate-standalone.mjs";
//   validate(jsonText) or validate(parsedObject)

export const STANDALONE_VERSION = ${JSON.stringify(cliPkg.version)};
export const ENGINE_VERSION = ${JSON.stringify(engineVersion)};

// ------------------------------------------------------------------ inlined schemas

export const SCHEMAS = Object.freeze({
${schemaEntries}
});

const SCHEMAS_BY_ID = new Map();
for (const schema of Object.values(SCHEMAS)) {
  if (schema && typeof schema.$id === "string") {
    SCHEMAS_BY_ID.set(schema.$id, schema);
  }
}

// ------------------------------------------------------------------ JSON Schema Draft 2020-12 validator

const REGEX_CACHE = new Map();

function getRegExp(pattern) {
  let re = REGEX_CACHE.get(pattern);
  if (!re) {
    re = new RegExp(pattern);
    REGEX_CACHE.set(pattern, re);
  }
  return re;
}

function escapePointer(segment) {
  return String(segment).replace(/~/g, "~0").replace(/\\//g, "~1");
}

function unescapePointer(segment) {
  return decodeURIComponent(segment).replace(/~1/g, "/").replace(/~0/g, "~");
}

function joinPointer(base, segment) {
  return \`\${base}/\${escapePointer(segment)}\`;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function matchesType(value, expected) {
  switch (expected) {
    case "null": return value === null;
    case "boolean": return typeof value === "boolean";
    case "object": return isPlainObject(value);
    case "array": return Array.isArray(value);
    case "string": return typeof value === "string";
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return typeof value === "number" && Number.isInteger(value);
    default: return true;
  }
}

${formatSource}

function resolveRef(ref, currentRoot) {
  const hashIdx = ref.indexOf("#");
  const uriPart = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
  const fragment = hashIdx === -1 ? "" : ref.slice(hashIdx + 1);

  let targetRoot = currentRoot;
  if (uriPart) {
    if (Object.hasOwn(SCHEMAS, uriPart)) {
      targetRoot = SCHEMAS[uriPart];
    } else if (SCHEMAS_BY_ID.has(uriPart)) {
      targetRoot = SCHEMAS_BY_ID.get(uriPart);
    } else if (currentRoot && typeof currentRoot.$id === "string") {
      const resolved = new URL(uriPart, currentRoot.$id).href;
      targetRoot = SCHEMAS_BY_ID.get(resolved) ?? null;
    } else {
      targetRoot = null;
    }
  }
  if (!targetRoot) {
    throw new Error(\`Unresolved schema $ref: \${ref}\`);
  }

  let node = targetRoot;
  if (fragment) {
    if (!fragment.startsWith("/")) {
      throw new Error(\`Unsupported $ref fragment: \${ref}\`);
    }
    for (const rawSeg of fragment.slice(1).split("/")) {
      const seg = unescapePointer(rawSeg);
      if (node == null || typeof node !== "object" || !Object.hasOwn(node, seg)) {
        throw new Error(\`Unresolved JSON Pointer in $ref: \${ref}\`);
      }
      node = node[seg];
    }
  }
  return { schema: node, root: targetRoot };
}

function probeValid(instance, schema, rootSchema, instancePath) {
  const probeErrors = [];
  validateNode(instance, schema, rootSchema, instancePath, probeErrors);
  return probeErrors.length === 0;
}

function validateNode(instance, schema, rootSchema, instancePath, errors) {
  if (schema === true) return;
  if (schema === false) {
    errors.push({ instancePath, keyword: "false schema", message: "must NOT be valid" });
    return;
  }
  if (!isPlainObject(schema)) return;

  if (typeof schema.$ref === "string") {
    const target = resolveRef(schema.$ref, rootSchema);
    validateNode(instance, target.schema, target.root, instancePath, errors);
  }

  if (Object.hasOwn(schema, "const")) {
    if (!deepEqual(instance, schema.const)) {
      errors.push({
        instancePath,
        keyword: "const",
        message: \`must be equal to constant \${JSON.stringify(schema.const)}\`,
      });
    }
  }

  if (Array.isArray(schema.enum)) {
    if (!schema.enum.some((v) => deepEqual(instance, v))) {
      errors.push({
        instancePath,
        keyword: "enum",
        message: \`must be equal to one of the allowed values\`,
      });
    }
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesType(instance, t))) {
      errors.push({
        instancePath,
        keyword: "type",
        message: \`must be \${allowed.join(" or ")}\`,
      });
    }
  }

  if (typeof instance === "number" && Number.isFinite(instance)) {
    if (schema.minimum !== undefined && instance < schema.minimum) {
      errors.push({ instancePath, keyword: "minimum", message: \`must be >= \${schema.minimum}\` });
    }
    if (schema.maximum !== undefined && instance > schema.maximum) {
      errors.push({ instancePath, keyword: "maximum", message: \`must be <= \${schema.maximum}\` });
    }
    if (schema.exclusiveMinimum !== undefined && instance <= schema.exclusiveMinimum) {
      errors.push({ instancePath, keyword: "exclusiveMinimum", message: \`must be > \${schema.exclusiveMinimum}\` });
    }
    if (schema.exclusiveMaximum !== undefined && instance >= schema.exclusiveMaximum) {
      errors.push({ instancePath, keyword: "exclusiveMaximum", message: \`must be < \${schema.exclusiveMaximum}\` });
    }
    if (schema.multipleOf !== undefined && schema.multipleOf > 0) {
      const quotient = instance / schema.multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
        errors.push({ instancePath, keyword: "multipleOf", message: \`must be multiple of \${schema.multipleOf}\` });
      }
    }
  }

  if (typeof instance === "string") {
    if (schema.minLength !== undefined || schema.maxLength !== undefined) {
      const len = [...instance].length;
      if (schema.minLength !== undefined && len < schema.minLength) {
        errors.push({ instancePath, keyword: "minLength", message: \`must NOT have fewer than \${schema.minLength} characters\` });
      }
      if (schema.maxLength !== undefined && len > schema.maxLength) {
        errors.push({ instancePath, keyword: "maxLength", message: \`must NOT have more than \${schema.maxLength} characters\` });
      }
    }
    if (typeof schema.pattern === "string" && !getRegExp(schema.pattern).test(instance)) {
      errors.push({ instancePath, keyword: "pattern", message: \`must match pattern "\${schema.pattern}"\` });
    }
    if (typeof schema.format === "string" && !checkFormat(schema.format, instance)) {
      errors.push({ instancePath, keyword: "format", message: \`must match format "\${schema.format}"\` });
    }
  }

  if (Array.isArray(instance)) {
    if (schema.minItems !== undefined && instance.length < schema.minItems) {
      errors.push({ instancePath, keyword: "minItems", message: \`must NOT have fewer than \${schema.minItems} items\` });
    }
    if (schema.maxItems !== undefined && instance.length > schema.maxItems) {
      errors.push({ instancePath, keyword: "maxItems", message: \`must NOT have more than \${schema.maxItems} items\` });
    }
    if (schema.uniqueItems === true) {
      let dup = false;
      for (let i = 0; i < instance.length && !dup; i++) {
        for (let j = i + 1; j < instance.length; j++) {
          if (deepEqual(instance[i], instance[j])) {
            dup = true;
            break;
          }
        }
      }
      if (dup) {
        errors.push({ instancePath, keyword: "uniqueItems", message: "must NOT have duplicate items" });
      }
    }
    if (schema.items !== undefined) {
      for (let i = 0; i < instance.length; i++) {
        validateNode(instance[i], schema.items, rootSchema, joinPointer(instancePath, i), errors);
      }
    }
    if (schema.contains !== undefined) {
      let count = 0;
      for (let i = 0; i < instance.length; i++) {
        if (probeValid(instance[i], schema.contains, rootSchema, joinPointer(instancePath, i))) {
          count++;
        }
      }
      const minC = schema.minContains !== undefined ? schema.minContains : 1;
      if (count < minC) {
        errors.push({ instancePath, keyword: "contains", message: \`must contain at least \${minC} valid item(s)\` });
      }
      if (schema.maxContains !== undefined && count > schema.maxContains) {
        errors.push({ instancePath, keyword: "maxContains", message: \`must contain at most \${schema.maxContains} valid item(s)\` });
      }
    }
  }

  if (isPlainObject(instance)) {
    const keys = Object.keys(instance);

    if (Array.isArray(schema.required)) {
      for (const req of schema.required) {
        if (!Object.hasOwn(instance, req)) {
          errors.push({
            instancePath,
            keyword: "required",
            message: \`must have required property '\${req}'\`,
          });
        }
      }
    }

    if (schema.minProperties !== undefined && keys.length < schema.minProperties) {
      errors.push({ instancePath, keyword: "minProperties", message: \`must NOT have fewer than \${schema.minProperties} properties\` });
    }
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) {
      errors.push({ instancePath, keyword: "maxProperties", message: \`must NOT have more than \${schema.maxProperties} properties\` });
    }

    if (schema.propertyNames !== undefined) {
      for (const k of keys) {
        if (!probeValid(k, schema.propertyNames, rootSchema, instancePath)) {
          errors.push({
            instancePath: joinPointer(instancePath, k),
            keyword: "propertyNames",
            message: \`property name '\${k}' is invalid\`,
          });
        }
      }
    }

    if (isPlainObject(schema.dependentRequired)) {
      for (const [prop, deps] of Object.entries(schema.dependentRequired)) {
        if (Object.hasOwn(instance, prop)) {
          for (const dep of deps) {
            if (!Object.hasOwn(instance, dep)) {
              errors.push({
                instancePath,
                keyword: "dependentRequired",
                message: \`must have property '\${dep}' when property '\${prop}' is present\`,
              });
            }
          }
        }
      }
    }

    const matchedKeys = new Set();
    if (isPlainObject(schema.properties)) {
      for (const [k, propSchema] of Object.entries(schema.properties)) {
        if (Object.hasOwn(instance, k)) {
          matchedKeys.add(k);
          validateNode(instance[k], propSchema, rootSchema, joinPointer(instancePath, k), errors);
        }
      }
    }

    if (isPlainObject(schema.patternProperties)) {
      const compiled = Object.entries(schema.patternProperties).map(([pat, patSchema]) => [getRegExp(pat), patSchema]);
      for (const k of keys) {
        for (const [re, patSchema] of compiled) {
          if (re.test(k)) {
            matchedKeys.add(k);
            validateNode(instance[k], patSchema, rootSchema, joinPointer(instancePath, k), errors);
          }
        }
      }
    }

    if (schema.additionalProperties !== undefined) {
      for (const k of keys) {
        if (matchedKeys.has(k)) continue;
        if (schema.additionalProperties === false) {
          errors.push({
            instancePath,
            keyword: "additionalProperties",
            message: \`must NOT have additional properties ('\${k}')\`,
          });
        } else if (schema.additionalProperties !== true) {
          validateNode(instance[k], schema.additionalProperties, rootSchema, joinPointer(instancePath, k), errors);
        }
      }
    }
  }

  if (Array.isArray(schema.allOf)) {
    for (const sub of schema.allOf) {
      validateNode(instance, sub, rootSchema, instancePath, errors);
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((sub) => probeValid(instance, sub, rootSchema, instancePath));
    if (!matched) {
      errors.push({ instancePath, keyword: "anyOf", message: "must match a schema in anyOf" });
    }
  }

  if (Array.isArray(schema.oneOf)) {
    let matchCount = 0;
    for (const sub of schema.oneOf) {
      if (probeValid(instance, sub, rootSchema, instancePath)) matchCount++;
    }
    if (matchCount !== 1) {
      errors.push({
        instancePath,
        keyword: "oneOf",
        message: "must match exactly one schema in oneOf",
      });
    }
  }

  if (schema.not !== undefined) {
    if (probeValid(instance, schema.not, rootSchema, instancePath)) {
      errors.push({ instancePath, keyword: "not", message: "must NOT be valid" });
    }
  }

  if (schema.if !== undefined) {
    if (probeValid(instance, schema.if, rootSchema, instancePath)) {
      if (schema.then !== undefined) {
        validateNode(instance, schema.then, rootSchema, instancePath, errors);
      }
    } else if (schema.else !== undefined) {
      validateNode(instance, schema.else, rootSchema, instancePath, errors);
    }
  }
}

export function validateSchema(deal, rootSchemaName = "ore.schema.json") {
  const rootSchema = SCHEMAS[rootSchemaName];
  if (!rootSchema) {
    throw new Error(\`Unknown root schema: \${rootSchemaName}\`);
  }
  const errors = [];
  validateNode(deal, rootSchema, rootSchema, "", errors);
  return { valid: errors.length === 0, errors };
}

${lintSource}

// ------------------------------------------------------------------ unified validation API

function isLintError(p) {
  return p.severity ? p.severity === "error" : p.code !== "advice";
}

function formatProblem(p) {
  return \`\${p.code}: \${p.path ? p.path + " " : ""}\${p.message}\`;
}

function jsonErrorMessage(e) {
  return \`Not valid JSON: \${e.message}. A .ore file is standard JSON — check for trailing commas or comments.\`;
}

// Accepts the JSON text of a .ore file or the already parsed value. A string is
// parsed once; text that is not JSON is reported in parseError, never thrown.
export function validate(input) {
  let deal = input;
  if (typeof input === "string") {
    try {
      deal = JSON.parse(input);
    } catch (e) {
      return {
        valid: false,
        schemaValid: false,
        parseError: jsonErrorMessage(e),
        schemaErrors: [],
        schemaErrorDetails: [],
        problems: [],
        errors: [],
        warnings: [],
      };
    }
  }
  return validateParsed(deal);
}

// A file is parsed exactly once: a string here is a JSON value, not text to parse.
function validateParsed(deal) {
  const schemaResult = validateSchema(deal);
  const schemaErrors = schemaResult.errors.map((e) => \`\${e.instancePath || "/"} \${e.message}\`);
  const problems = lint(deal);
  const errors = problems.filter(isLintError);
  const warnings = problems.filter((p) => !isLintError(p));
  return {
    valid: schemaResult.valid && errors.length === 0,
    schemaValid: schemaResult.valid,
    parseError: null,
    schemaErrors,
    schemaErrorDetails: schemaResult.errors,
    problems,
    errors,
    warnings,
  };
}

// ------------------------------------------------------------------ CLI (Node built-ins loaded only when run directly)

async function runCli(argv) {
  const [fs, path, proc] = await Promise.all([
    import("node:fs"),
    import("node:path"),
    import("node:process"),
  ]);

  const usage = \`ORE standalone validator v\${STANDALONE_VERSION} (engine v\${ENGINE_VERSION}, zero dependencies)

Usage:
  node ore-validate-standalone.mjs <file.ore | dir> [...] [--json]
  node ore-validate-standalone.mjs --version
  node ore-validate-standalone.mjs --help

Exit codes:
  0  All files pass schema and cross-field lint validation
  1  One or more files failed validation
  2  CLI usage or file-not-found error\`;

  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(\`ore-validate-standalone \${STANDALONE_VERSION} (engine \${ENGINE_VERSION})\`);
    proc.exit(0);
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(usage);
    proc.exit(argv.length === 0 ? 2 : 0);
  }

  const asJson = argv.includes("--json");
  let targets = argv.filter((a) => a !== "--json");
  if (targets[0] === "validate" && targets.length > 1 && !fs.existsSync(targets[0])) {
    targets = targets.slice(1);
  }
  const unknownFlags = targets.filter((a) => a.startsWith("-"));
  if (unknownFlags.length > 0) {
    console.error(\`error: Unknown option: \${unknownFlags[0]}\`);
    proc.exit(2);
  }
  if (targets.length === 0) {
    console.error("error: validate needs at least one .ore file or directory.");
    proc.exit(2);
  }

  const files = [];
  for (const target of targets) {
    let st;
    try {
      st = fs.statSync(target);
    } catch {
      console.error(\`error: No such file or directory: \${target}\`);
      proc.exit(2);
    }
    if (st.isDirectory()) {
      const found = fs
        .readdirSync(target)
        .filter((f) => f.endsWith(".ore") || f.endsWith(".ore.json"))
        .sort();
      if (found.length === 0) {
        console.error(\`error: No .ore files in directory: \${target}\`);
        proc.exit(2);
      }
      files.push(...found.map((f) => path.join(target, f)));
    } else {
      files.push(target);
    }
  }

  let failures = 0;
  const jsonResults = [];

  for (const filePath of files) {
    const name = path.basename(filePath);
    let deal;
    let parseError = null;
    try {
      deal = JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch (e) {
      parseError = jsonErrorMessage(e);
    }

    const result = parseError
      ? { valid: false, schemaValid: false, schemaErrors: [], problems: [], errors: [], warnings: [] }
      : validateParsed(deal);

    if (!result.valid) failures++;

    if (asJson) {
      jsonResults.push({
        file: name,
        path: filePath,
        valid: result.valid,
        schemaValid: result.schemaValid,
        parseError,
        schemaErrors: result.schemaErrors,
        problems: result.problems,
      });
    } else {
      if (!result.valid) {
        console.error(\`FAIL  \${name}\`);
        if (parseError) console.error(\`      \${parseError}\`);
        for (const e of result.schemaErrors) console.error(\`      schema: \${e}\`);
        for (const p of result.errors) console.error(\`      \${formatProblem(p)}\`);
      } else {
        console.log(\`PASS  \${name}\`);
      }
      for (const p of result.warnings) {
        console.log(\`      \${formatProblem(p)}\`);
      }
    }
  }

  if (asJson) {
    console.log(JSON.stringify(jsonResults.length === 1 ? jsonResults[0] : jsonResults, null, 2));
  }
  proc.exit(failures === 0 ? 0 : 1);
}

if (typeof process !== "undefined" && Array.isArray(process.argv) && process.argv[1]) {
  const [{ fileURLToPath }, { realpathSync }] = await Promise.all([
    import("node:url"),
    import("node:fs"),
  ]);
  let isMain = false;
  try {
    isMain = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    isMain = false;
  }
  if (isMain) {
    await runCli(process.argv.slice(2));
  }
}
`;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const check = process.argv.includes("--check");
  const source = generateStandaloneSource();
  if (check) {
    if (!existsSync(outPath)) {
      console.error("FAIL  validator/ore-validate-standalone.mjs does not exist. Run `npm run build:standalone`.");
      process.exit(1);
    }
    const existing = readFileSync(outPath, "utf8").replace(/\r\n/g, "\n");
    if (existing !== source) {
      console.error("FAIL  validator/ore-validate-standalone.mjs is out of date. Run `npm run build:standalone`.");
      process.exit(1);
    }
    console.log("PASS  validator/ore-validate-standalone.mjs is up to date");
    process.exit(0);
  }
  writeFileSync(outPath, source, "utf8");
  const kb = (Buffer.byteLength(source, "utf8") / 1024).toFixed(1);
  console.log(`wrote validator/ore-validate-standalone.mjs (${kb} KB)`);
}
