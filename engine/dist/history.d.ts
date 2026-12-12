export interface HistoryEditor {
    name: string;
    organization?: string;
    role?: "listing_broker" | "buyer" | "appraiser" | "owner" | "lender" | "other";
}
export interface HistoryEntry {
    modifiedAt: string;
    modifiedBy: HistoryEditor;
    software?: {
        name?: string;
        version?: string;
    };
    summary: string;
}
export declare function summarizeChanges(before: unknown, after: unknown): string;
export declare function appendHistoryEntry<T>(deal: T, entry: HistoryEntry): T;
export declare function textForSave(saved: string, current: string, who: {
    modifiedAt: string;
    modifiedBy: HistoryEditor;
    software?: HistoryEntry["software"];
    summary?: string;
}): string;
