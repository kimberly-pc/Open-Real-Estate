# ORE MCP server (prototype)

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets an
AI assistant read, check and value `.ore` files. The file is the prompt; the
engine is the calculator: every number comes from the reference engine in
`/engine`, and the assistant does the judgment. This package changes neither
the engine nor the schema.

Status: prototype, not published. See [#31](https://github.com/graham1776/Open-Real-Estate/issues/31)
and [#39](https://github.com/graham1776/Open-Real-Estate/issues/39).

## Install (from a clone)

The server reaches `../engine/dist` and `../spec/schema`, so it runs from a clone
for now. Node 20 or later.

```
npm install
npm run build            # at the repo root: builds the engine
cd mcp
npm install --ignore-scripts
node test.mjs            # starts the server and calls every tool
```

## Connect it

Claude Code:

```
claude mcp add ore -- node /absolute/path/to/Open-Real-Estate/mcp/server.mjs
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ore": {
      "command": "node",
      "args": ["/absolute/path/to/Open-Real-Estate/mcp/server.mjs"],
      "env": { "ORE_MCP_ROOTS": "/absolute/path/to/your/deals" }
    }
  }
}
```

## Which files it can read

A tool that takes `path` reads only `.ore` or `.ore.json` files, only inside the
folders in `ORE_MCP_ROOTS` (separate several with `;` on Windows or `:` elsewhere).
If the variable is not set, the folder the server was started in is the only root.
A path outside the roots is refused before the file itself is looked at.
Symlinks are then resolved, and both checks (folder and file extension) apply to
the target. Files over 5 MB are refused, and so are inline deals over that size.
A deal can always be passed inline as `ore` instead, which reads nothing from
disk. The server writes nothing.

## Tools

Each tool takes the deal as `path` (a file) or `ore` (the JSON, as a string or
object), exactly one of them. Results are compact JSON. A bad request or an
invalid file comes back as a tool error that says what to fix.

| Tool | What it does | Extra inputs |
|---|---|---|
| `validate` | Schema errors (path and message) and lint results (rule code, severity, path, message). Valid means no schema errors and no lint errors; warnings do not block. | none |
| `run_valuation` | Concluded value and its source, year 1 NOI, direct cap, DCF, loan sizing, unlevered and levered returns, year 1 yield on cost, engine warnings. | `includeSensitivity` (default false) adds the discount rate by exit cap grid |
| `cash_flows` | Annual rows from the engine: rent, vacancy, recoveries, expenses, NOI, leasing costs, cash flow, yield on cost. | `monthly` (default false), `fromMonth` (default 1), `toMonth` (default `fromMonth` + 11) |
| `noi_bridge` | One year's NOI built line by line, from scheduled rent to cash flow. | `year` (default 1) |
| `compare` | Two deals: which inputs differ and how every numeric output moved (null where only one deal has it). Provenance is ignored. | `pathA`/`oreA`, `pathB`/`oreB` |
| `explain_field` | Type, definition, allowed values, limits and child fields for a path such as `valuation.dcf.discountRatePercent` or `/property/physical/buildingSF`. | `path` only |

`run_valuation`, `cash_flows`, `noi_bridge` and `compare` refuse a file that fails
`validate` and return the first problems instead of guessing.

Money is in whole dollars; costs are negative in cash flow rows; fields ending in
`Percent` are percentages (6.25 means 6.25%).

## Example

```
> validate {"path": "examples/small-multifamily.ore"}
{"file":"small-multifamily.ore","valid":true,"engineVersion":"0.1.0", ... }

> run_valuation {"path": "examples/small-multifamily.ore"}
{"concluded":{"value":2613082,"source":"computed (dcf, engine)"},
 "directCap":{"capRatePercent":6.25,"indicatedValue":2615756, ...}, ... }
```

## Tests

`node test.mjs` starts the server over stdio with the SDK's own client, lists the
tools, calls each on `examples/single-tenant-nnn.ore` and
`examples/small-multifamily.ore`, and asserts the results against
`engine/golden/*.golden.json`. It also covers an invalid inline file, the path
policy, and a changed-assumption comparison.
