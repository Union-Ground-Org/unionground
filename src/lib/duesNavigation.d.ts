// Structural declarations for apps/mobile, which imports the React-free
// no-dues navigation rule.
export function loadOrganizationRunsDues(client: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<boolean | null>;
export function loadMemberDuesStanding(client: { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<{ runsDues: boolean | null; nextDueOn: string | null }>;
export function withoutDuesNav<T extends { key?: string } | null | undefined>(items: T[], runsDues: boolean | null): T[];
export declare const DUES_SWITCH: 'features.dues.enabled';
export declare function duesSwitchedOff(switches: Record<string, unknown> | null | undefined): boolean;
