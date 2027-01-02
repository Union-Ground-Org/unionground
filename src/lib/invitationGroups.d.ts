// Shape of the readable rows accepted by the shared website grouping helper.
export function invitationPersonRows<T extends {
  id: string;
  chapterId: string;
  normalizedEmail: string;
  replacesId: string | null;
  createdAt: string | null;
}>(items: T[]): Array<T & { earlierInvitations: T[] }>;
/** False once the address was removed: nothing to send again or withdraw. */
export function invitationHasAddress(invitation: { normalizedEmail?: string | null }): boolean;
/** The name shown for an invitation: a deleted account's is translated, never drawn from the row. */
export function invitationName(invitation: { normalizedEmail?: string | null; fullName: string }, t: (key: string) => string): string;
