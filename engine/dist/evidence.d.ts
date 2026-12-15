import type { LintProblem, Readiness } from "./types.js";
/** Readiness gates apply only to files that use the evidence or observation fields. */
export declare function usesEvidence(input: unknown): boolean;
export declare function atPointer(root: unknown, pointer: string): {
    found: boolean;
    value?: unknown;
};
export declare function evidenceIssues(input: unknown): LintProblem[];
export declare function evaluateReadiness(input: unknown, errors: LintProblem[]): Readiness;
