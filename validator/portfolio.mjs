// Portfolio container support for the CLI: opens the member files a container
// names and checks them. The container-only rules (ids, paths, allocation sums)
// are lintPortfolio() in the engine; this file adds the checks that need a file
// system. Nothing here computes a number: roll-ups come from computePortfolio().

import { readFileSync, existsSync, realpathSync } from "node:fs";
import { isPortfolioContainer } from "../engine/dist/index.js";
import { createHash } from "node:crypto";
import { dirname, join, resolve, relative, isAbsolute, sep } from "node:path";

// SHA-256 of the file with CRLF read as LF, so a checkout that converts line
// endings still matches the hash the producer wrote.
export function memberSha256(path) {
  const text = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const issue = (severity, code, message, path) => ({ severity, code, message, ...(path ? { path } : {}) });

// checkFile(path) -> { deal, schemaErrors, problems, parseError } (the CLI's own
// per-file check); isBlocked(result) says whether that result fails validation.
export function openMembers(container, containerPath, checkFile, isBlocked) {
  const base = dirname(resolve(containerPath));
  const problems = [];
  const entries = [];
  const members = container?.portfolio?.members ?? [];
  members.forEach((m, i) => {
    const at = `/portfolio/members/${i}`;
    if (typeof m?.path !== "string") return;
    const full = resolve(join(base, m.path));
    const rel = relative(base, full);
    const outside = (r) => r === ".." || r.startsWith(".." + sep) || r.startsWith("../") || isAbsolute(r);
    if (outside(rel)) {
      problems.push(issue("error", "portfolio_member_path_unsafe", `Member "${m.id}" path "${m.path}" resolves outside the container's directory.`, `${at}/path`));
      return;
    }
    if (!existsSync(full)) {
      problems.push(issue("error", "portfolio_member_missing", `Member "${m.id}" file not found: ${m.path}`, `${at}/path`));
      return;
    }
    // A symlink must not lead outside the container's directory either.
    if (outside(relative(realpathSync(base), realpathSync(full)))) {
      problems.push(issue("error", "portfolio_member_path_unsafe", `Member "${m.id}" path "${m.path}" is a link that leads outside the container's directory.`, `${at}/path`));
      return;
    }
    // A container is never a member: refuse it before opening it (no recursion, no cycles).
    let raw = null;
    try { raw = JSON.parse(readFileSync(full, "utf8")); } catch { /* reported by the member check below */ }
    if (/\.portfolio\.ore\.json$/i.test(m.path) || isPortfolioContainer(raw)) {
      problems.push(issue("error", "portfolio_member_invalid", `Member "${m.id}" (${m.path}) is a portfolio container, not a deal file; containers cannot nest.`, `${at}/path`));
      return;
    }
    if (typeof m.sha256 === "string") {
      const actual = memberSha256(full);
      if (actual !== m.sha256) {
        problems.push(issue("error", "portfolio_member_hash_mismatch", `Member "${m.id}" (${m.path}) does not match its sha256; the file changed since the container was written.`, `${at}/sha256`));
      }
    }
    const r = checkFile(full);
    if (isBlocked(r) || !r.deal?.property) {
      problems.push(issue("error", "portfolio_member_invalid", `Member "${m.id}" (${m.path}) fails validation; run \`validate\` on it for detail.`, `${at}/path`));
      return;
    }
    const price = r.deal?.valuation?.purchasePrice;
    if (typeof m.allocatedPurchasePrice === "number" && Math.abs((price ?? NaN) - m.allocatedPurchasePrice) > 1) {
      problems.push(issue("error", "portfolio_allocation_member_price", `Member "${m.id}" allocatedPurchasePrice ${m.allocatedPurchasePrice} differs from the member file's valuation.purchasePrice ${price ?? "(absent)"}; the roll-up reads the member file's price.`, `${at}/allocatedPurchasePrice`));
    }
    entries.push({ label: m.id, deal: r.deal, price });
  });
  const total = container?.portfolio?.purchasePrice;
  const noAllocation = members.every((m) => typeof m?.allocatedPurchasePrice !== "number");
  if (typeof total === "number" && noAllocation && entries.length === members.length && entries.every((e) => typeof e.price === "number")) {
    const sum = entries.reduce((s, e) => s + e.price, 0);
    if (Math.abs(sum - total) > 1) {
      problems.push(issue("warning", "portfolio_price_vs_members", `portfolio.purchasePrice ${total} differs from the member files' purchase prices summed (${sum}); the roll-up uses the member prices.`, "/portfolio/purchasePrice"));
    }
  }
  return { problems, entries: entries.map(({ label, deal }) => ({ label, deal })) };
}
