#!/usr/bin/env node
// ORE MCP server (stdio). The file is the prompt; the engine is the calculator:
// every number these tools return comes from the reference engine, never from
// the model. See mcp/README.md.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { UserError, validateTool, runValuation, cashFlows, noiBridge, compare, explainField, ENGINE_VERSION } from "./ore.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;

const dealFields = {
  path: z.string().optional().describe("Path to a .ore (or .ore.json) file on this machine. Use this or `ore`, not both."),
  ore: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("The deal itself: the full .ore JSON, as a string or an object. Use this or `path`, not both."),
};
const dealA = {
  pathA: z.string().optional().describe("First deal as a file path. Use this or `oreA`."),
  oreA: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("First deal as inline .ore JSON."),
};
const dealB = {
  pathB: z.string().optional().describe("Second deal as a file path. Use this or `oreB`."),
  oreB: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("Second deal as inline .ore JSON."),
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// Every handler returns compact JSON text; a bad request or a failing file comes
// back as a tool error the model can read and fix, never a crash.
function wrap(fn) {
  return async (args) => {
    try {
      return { content: [{ type: "text", text: JSON.stringify(fn(args)) }] };
    } catch (e) {
      const msg = e instanceof UserError ? e.message : `Unexpected error: ${e?.message ?? e}`;
      return { isError: true, content: [{ type: "text", text: msg }] };
    }
  };
}

const server = new McpServer({ name: "ore", version: VERSION });

server.registerTool(
  "validate",
  {
    title: "Validate an ORE file",
    description:
      "Check a .ore deal file and say whether it is valid. Returns schema errors (a path and a message each) and lint results (a rule code, a severity of error or warning, a path and a message each). " +
      "A file is valid only when there are no schema errors and no lint errors; warnings do not block. Run this first on any file you did not write yourself, and again after you edit one. " +
      "Lists are capped at 50 entries; the counts show the true totals.",
    inputSchema: dealFields,
    annotations: READ_ONLY,
  },
  wrap((a) => validateTool(a)),
);

server.registerTool(
  "run_valuation",
  {
    title: "Value a deal",
    description:
      "Run the reference engine on a valid .ore file and return the value conclusion: the concluded value and where it came from, year 1 NOI, the direct capitalization value, the DCF value, loan sizing if the file has debt, unlevered and levered returns (IRR, equity multiple, NPV), year 1 yield on cost, and the engine's warnings. " +
      "All arithmetic is done by the engine, so quote these numbers rather than recomputing them. Read the warnings: they name conventions the engine does not model for this file. " +
      "Set includeSensitivity to also get the discount rate by exit cap rate value grid (larger). Fails with the validation problems if the file is not valid.",
    inputSchema: { ...dealFields, includeSensitivity: z.boolean().optional().describe("Also return the sensitivity grid. Default false.") },
    annotations: READ_ONLY,
  },
  wrap((a) => runValuation(a, { includeSensitivity: a.includeSensitivity })),
);

server.registerTool(
  "cash_flows",
  {
    title: "Cash flows by year or month",
    description:
      "Return the deal's cash flows from the reference engine: one row per year (scheduled rent, free rent, vacancy, recoveries, expenses, NOI, leasing costs, cash flow, and yield on cost). " +
      "Monthly rows are off by default because they are long; set monthly to true and pick a window with fromMonth and toMonth (default 12 months from fromMonth, month 1 if not given, at most the hold period). Costs are negative.",
    inputSchema: {
      ...dealFields,
      monthly: z.boolean().optional().describe("Also return monthly rows. Default false."),
      fromMonth: z.number().int().min(1).optional().describe("First month to return when monthly is true. Default 1."),
      toMonth: z.number().int().min(1).optional().describe("Last month to return when monthly is true. Default fromMonth + 11."),
    },
    annotations: READ_ONLY,
  },
  wrap((a) => cashFlows(a, { monthly: a.monthly, fromMonth: a.fromMonth, toMonth: a.toMonth })),
);

server.registerTool(
  "noi_bridge",
  {
    title: "NOI bridge for one year",
    description:
      "Show how one year's NOI is built, line by line: scheduled base rent, less free rent, less absorption vacancy, plus expense recoveries, less general vacancy and credit loss, giving effective gross revenue; then operating expenses and management fee, giving NOI; then below-the-line items and leasing costs, giving cash flow. Defaults to year 1.",
    inputSchema: { ...dealFields, year: z.number().int().min(1).optional().describe("Which year of the analysis, starting at 1. Default 1.") },
    annotations: READ_ONLY,
  },
  wrap((a) => noiBridge(a, { year: a.year })),
);

server.registerTool(
  "compare",
  {
    title: "Compare two deals",
    description:
      "Compare two valid .ore files, for example a deal before and after you change an assumption. Returns which input fields differ (path, value in A, value in B; up to 40) and how every numeric engine output moved (value in A, value in B, change, percent change). An output only one deal has, such as loan sizing, shows null for the other. " +
      "Also lists warnings that appear in only one. Provenance is ignored. Give each deal as a path or as inline JSON.",
    inputSchema: { ...dealA, ...dealB },
    annotations: READ_ONLY,
  },
  wrap((a) => compare({ path: a.pathA, ore: a.oreA }, { path: a.pathB, ore: a.oreB })),
);

server.registerTool(
  "explain_field",
  {
    title: "Explain a field",
    description:
      "Look up what a field in an ORE file means, from the published schema: its type, definition, allowed values, limits, and the fields beneath it. " +
      "Give a path such as `rentRoll.leases.baseRent.steps`, `valuation.dcf.discountRatePercent` or a JSON pointer like `/property/physical/buildingSF`; array indexes are ignored. " +
      "An empty path lists the top-level modules. An unknown path returns the valid names at the point where it stopped.",
    inputSchema: { path: z.string().describe("Dotted field path or JSON pointer. Empty string for the top level.") },
    annotations: READ_ONLY,
  },
  wrap((a) => explainField(a)),
);

await server.connect(new StdioServerTransport());
console.error(`ore-mcp ${VERSION} (engine ${ENGINE_VERSION}) ready on stdio`);
