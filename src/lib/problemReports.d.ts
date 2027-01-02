import type { ActionTrail } from "./actionTrail.js";

export type ProblemCategory = "not-loading" | "not-saving" | "looks-wrong" | "other";
export declare const PROBLEM_CATEGORIES: readonly ProblemCategory[];
export declare const PROBLEM_DESCRIPTION_MAX: number;
type Client = { rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
type ProblemInput = {
  trail: ActionTrail;
  platform: "web" | "ios" | "android";
  version: string;
  page: string;
  category: ProblemCategory;
  description: string;
  includeSteps: boolean;
};
export declare function buildProblemReport(input: ProblemInput): {
  page: string;
  category: ProblemCategory;
  platform: ProblemInput["platform"];
  version: string;
  includeSteps: boolean;
  description?: string;
  session?: string;
  trail?: ReturnType<ActionTrail["snapshot"]>;
} | null;
export type ProblemReason = "off" | "session" | "scope" | "organization" | "limited" | "invalid" | "diagnostics" | "offline" | "interrupted" | "uncertain" | "unavailable";
type Draft = Pick<ProblemInput, "category" | "description" | "includeSteps">;
export declare function reportClient<T extends { access_token: string }>(
  read: () => Promise<T>, expected: string | null, lineageOf: (token: string) => string | null, capture: (session: T) => Client,
): () => Promise<Client>;
export declare function createProblemForm(port: {
  files(): unknown;
  client(): Promise<Client>;
  origin?: string;
  organization: string | null;
}): {
  snapshot(): Draft & { open: boolean; available: boolean; busy: boolean; number: string | null; reason: ProblemReason | null; blocked?: ProblemReason | null };
  subscribe(listener: () => void): () => void;
  connect(): () => void;
  refresh(): Promise<void>;
  open(): void;
  cancel(): void;
  change(next: Partial<Draft>): void;
  send(input: Omit<ProblemInput, keyof Draft>): Promise<void>;
};
export type ProblemForm = ReturnType<typeof createProblemForm>;
