export type AssigneeRole = "steward" | "coordinator";
type Assignee = { roles?: string[]; refusals?: Partial<Record<string, string>> };

export declare function assigneeRefusal(person: Assignee | null | undefined, role: AssigneeRole): string;
export declare function assigneeRefusalText(lang: string, reason: string): string;
export declare function refusedAssigneeLabel(lang: string, name: string, reason: string): string;
export declare function refusedAssigneesLabel(lang: string, total?: number): string;
export declare function refusedAssignmentText(lang: string, error: { code?: unknown; details?: unknown } | null | undefined, name?: string | null): string;
export declare function refusedAssignmentRole(error: { message?: unknown } | null | undefined): AssigneeRole;
export declare function nobodyAssignableText(lang: string, people: Assignee[], role: AssigneeRole): string;
export declare function refusedInCasesText(lang: string, reasons: string[], total: number): string;
export declare function nobodyForCasesText(lang: string, role: AssigneeRole, total: number): string;
