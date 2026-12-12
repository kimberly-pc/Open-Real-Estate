// Provenance history on save. Pure functions, no I/O and no clock: the caller
// supplies the time, the editor and the tool. See spec/data-dictionary.md,
// "provenance.history".

export interface HistoryEditor {
  name: string;
  organization?: string;
  role?: "listing_broker" | "buyer" | "appraiser" | "owner" | "lender" | "other";
}

export interface HistoryEntry {
  modifiedAt: string;
  modifiedBy: HistoryEditor;
  software?: { name?: string; version?: string };
  summary: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

// Names the top-level modules whose content differs between two files, e.g.
// "Changed expenses, valuation". The provenance module is ignored: the history
// entry itself is a change to it. Returns "" when nothing else differs.
export function summarizeChanges(before: unknown, after: unknown): string {
  const a = isObject(before) ? before : {};
  const b = isObject(after) ? after : {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== "provenance");
  const changed = keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  return changed.length ? `Changed ${changed.join(", ")}` : "";
}

// Returns a copy of `deal` whose provenance.history has `entry` appended
// (oldest first). Never mutates the input. A file with no provenance object is
// returned unchanged, because history is meaningless without a named original
// producer: the caller should not invent one. An existing history that is not
// an array is replaced by a one-entry array only when empty/absent; otherwise
// the file is returned unchanged rather than overwriting what it holds.
export function appendHistoryEntry<T>(deal: T, entry: HistoryEntry): T {
  if (!isObject(deal) || !isObject(deal.provenance)) return deal;
  const prov = deal.provenance;
  if (prov.history !== undefined && !Array.isArray(prov.history)) return deal;
  const history = [...(Array.isArray(prov.history) ? prov.history : []), structuredClone(entry)];
  return { ...deal, provenance: { ...prov, history } } as T;
}

// The save step the viewer runs: given the text as saved last time and the text
// now, returns the text to write. Unchanged content, unparseable JSON, or a file
// with no provenance comes back byte-for-byte as `current`. Otherwise one entry
// is appended, with `summary` defaulting to summarizeChanges and, if that is
// empty (only provenance differs), "Edited".
export function textForSave(
  saved: string,
  current: string,
  who: { modifiedAt: string; modifiedBy: HistoryEditor; software?: HistoryEntry["software"]; summary?: string },
): string {
  if (saved === current) return current;
  let before: unknown;
  let after: unknown;
  try {
    before = JSON.parse(saved);
    after = JSON.parse(current);
  } catch {
    return current;
  }
  if (JSON.stringify(before) === JSON.stringify(after)) return current;
  const summary = who.summary?.trim() || summarizeChanges(before, after) || "Edited";
  const entry: HistoryEntry = { modifiedAt: who.modifiedAt, modifiedBy: who.modifiedBy, summary };
  if (who.software) entry.software = who.software;
  const next = appendHistoryEntry(after, entry);
  if (next === after) return current;
  const m = current.match(/^[ \t]+(?=")/m);
  return JSON.stringify(next, null, m ? m[0] : 2) + (current.endsWith("\n") ? "\n" : "");
}
