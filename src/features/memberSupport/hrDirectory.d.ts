export type HrDirectoryValues = { name: string; title: string; department: string; email: string; phone: string; hours: string; notes: string; enabled: boolean };
export function hrDirectoryValues(row: Partial<HrDirectoryValues> | null | undefined, options?: { enabled?: boolean }): HrDirectoryValues;
/** The stored values, or null when the organization has no directory yet. */
export function readHrDirectory(client: object, organizationId: string): Promise<HrDirectoryValues | null>;
