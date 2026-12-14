# ORE Validator CLI

`@ore-format/cli` — check, summarize, and compute `.ore` files from the shell.
It packages the same checks the browser viewer runs: JSON Schema validation
(against [`/spec/schema`](../spec/schema)) plus the reference engine's
structural lint, with full engine outputs one command away.

```bash
# from the repo root, after `npm install`
npm run cli -- validate examples            # or: node validator/cli.mjs validate examples
npm run cli -- summarize examples/single-tenant-nnn.ore
npm run cli -- compute examples/single-tenant-nnn.ore | jq .returns
```

## Commands

| Command | Does | Exit code |
|---|---|---|
| `set <path>=<value> <file.ore> [--force] [--string]` | Edit one field. Path is a JSON pointer (`/property/name`) or dotted (`rentRoll.leases[0].leasedSF`, `expenses.items[-]` appends). The value is JSON (`5`, `true`, `null`, `{...}`) or plain text; a number-looking value stays text where the schema says string, and `--string` forces text. The edit is validated first: a result that fails schema or lint is refused and nothing is written unless `--force`. Prints `path: before -> after`. | 0 written, 1 refused by validation, 2 anything else |
| `fmt <file.ore> [...] [--check]` | Rewrite in canonical form: keys in schema property order (unknown keys after, in file order; whole-number keys first), 2-space indent, trailing newline, existing LF or CRLF endings kept. Idempotent. `--check` writes nothing and lists files that would change. | 0, 1 if `--check` finds a difference, 2 bad flag, unreadable or unwritable file |
| `set` and `fmt` safety | Both refuse, and write nothing, on unknown flags, a file that is not UTF-8 or starts with a byte order mark, repeated keys, or a number that would come back as a different value (more precision than a double holds, `1e400`, `-0`). Files are replaced by rename, so an interrupted write leaves the old one. | 2 |
| `validate <file.ore \| dir> [...]` | JSON parse → schema validation → structural and cross-field lint, per file. Warning-severity notes (including `advice`) print but don't fail. Rule ids are in [`spec/validation.md`](../spec/validation.md). | 0 all pass, 1 any fail |
| `summarize <file.ore> [...] [--json]` | Key metrics per deal: building, occupancy, WALT and near-term roll, in-place vs market rent, Year 1 / stabilized NOI, direct cap and DCF values, concluded value, returns. | 0, or 1 if a file fails validation |
| `compute <file.ore>` | The full reference-engine output (`computeAll`) as JSON — cash flows, NOI bridge, valuations, debt, returns, sensitivity, warnings. Pipe to `jq`. | 0, or 1 if the file fails validation |
| `tape <file.ore> [--engine] [--json]` | The file as a two-column data tape (path, value), tab-separated; `--engine` appends engine outputs under `$engine.*`. The tape format is defined in [`tape.mjs`](tape.mjs) and [`excel/README.md`](../excel/README.md). | 0, or 1 if the file fails validation |
| `excel <file.ore> [-o out.xlsx\|out.xlsm] [--no-engine]` | A copy of the [ORE Workbook](../excel/) with the deal loaded and engine outputs alongside for its Check sheet. | 0, or 1 if the file fails validation |

`ore --version` prints CLI and engine versions; `ore help` prints usage.

## Standalone single-file validator (zero dependencies)

[`ore-validate-standalone.mjs`](ore-validate-standalone.mjs) is a generated, self-contained ESM file with **zero external dependencies** — built for locked-down AI sandboxes, air-gapped environments, or anywhere `npm install` is unavailable. It inlines all schemas from [`/spec/schema`](../spec/schema), a JSON Schema Draft 2020-12 validator, and the full cross-field lint rules from the reference engine so it produces the same validation results and exit codes as `ore validate`.

```bash
# Run anywhere with Node.js (no node_modules needed)
node ore-validate-standalone.mjs deal.ore
node ore-validate-standalone.mjs examples --json
```

When imported as a module, it exports pure functions and has no static imports (Node built-ins are loaded dynamically, and only under Node):

```js
import { validate, validateSchema, lint } from "./ore-validate-standalone.mjs";

const result = validate(jsonText); // or validate(dealObject)
// { valid, schemaValid, parseError, schemaErrors, schemaErrorDetails, problems, errors, warnings }
```

To regenerate after schema or lint changes and verify conformance in an isolated no-`node_modules` temp directory:

```bash
npm run build:standalone
npm run test:standalone
```

## Packaging status

The package is not yet published to npm (planned usage:
`npx @ore-format/cli validate deal.ore`, via the `ore` bin). In-repo it reads
schemas from `../spec/schema` and the engine from `../engine/dist`; publishing
will bundle both so the CLI is self-contained. Until then, run it from a clone
as shown above.
