// UX-UNIONGROUND-NATIVE-STAFF-WORK-TAB-BURIES-DESKS-UNDER-MEMBER-QUICK-CAPTURE-20261108:
// a staff role's Home summary shows that role's desk numbers instead of the
// member strip ("0 Open cases" for a steward whose desk holds a dozen open
// requests). Each role reads one existing desk
// RPC under the same permissions as its desk; a number the read does not
// supply stays null and is shown as a dash, never invented.

import type { LiveStaffRole } from './hatFunctions';
import type { NativeUiKey } from './nativeUiCopy';
import { pulseCount, pulseObject, pulseRows } from './pulseCatalog';

// #14120: the Coordinator, Advisor and Admin staff Home read their period
// figures instead (lib/staffDeskTrends.ts, features/home/StaffDeskFiguresCard),
// so only the Steward and VP Home keep these desk numbers.
export type DeskNumbersRole = 'steward' | 'vp';

export type StaffDeskNumber = { label: string; value: number | null };

type DeskNumbersSpec = {
  /** The one desk read this role's numbers come from. */
  read: string;
  labels: readonly string[];
  scope?: NativeUiKey;
  numbers: (data: unknown) => (number | null)[];
};

const SPECS: Record<DeskNumbersRole, DeskNumbersSpec> = {
  steward: {
    read: 'get_steward_desk_kpis',
    labels: ['Open requests', 'Worker conversations awaiting a reply'],
    numbers: (data) => {
      const row = pulseRows(data)[0] ?? {};
      return [pulseCount(row.open_requests), pulseCount(row.awaiting_reply)];
    },
  },
  vp: {
    read: 'get_vp_overview',
    labels: ['Open issues', 'Campaign workers'],
    scope: 'This campaign only: open issues you can see and active workers.',
    numbers: (data) => {
      const overview = pulseObject(data);
      return [pulseCount(overview.activeGrievances), pulseCount(overview.memberCount)];
    },
  },
};

// Where a Home desk number opens. A number whose desk has its own section
// screen opens that section; the rest open the role's desk, which is the
// screen that number summarizes
// (BUG-UG-NATIVE-STAFF-AND-NOTICE-LINKS-OPEN-GENERIC-SCREENS-20261111).
const NUMBER_DESTINATIONS: Readonly<Record<string, { href: string; name: string }>> = {
  'Open requests': { href: '/feature/steward-requests', name: 'Worker requests' },
  // Ledger 1004: the steward landing on the Direct filter, member conversations only.
  'Worker conversations awaiting a reply': { href: '/messages?show=awaiting', name: 'Messages' },
};

/** The screen a desk number opens; `name` is null when it is the role's own desk. */
export function staffDeskNumberDestination(role: LiveStaffRole, label: string): { href: string; name: string | null } {
  return NUMBER_DESTINATIONS[label] ?? { href: `/feature/${role}`, name: null };
}

function specOf(role: LiveStaffRole): DeskNumbersSpec | null {
  return role === 'steward' || role === 'vp' ? SPECS[role] : null;
}

export function staffDeskNumbersRead(role: LiveStaffRole): string {
  const spec = specOf(role);
  if (!spec) throw new Error(`The ${role} Home reads its period figures, not desk numbers.`);
  return spec.read;
}

export function staffDeskNumberScope(role: LiveStaffRole): NativeUiKey | undefined {
  return specOf(role)?.scope;
}

/** The role's desk number labels; none for a desk that reads its period figures. */
export function staffDeskNumberLabels(role: LiveStaffRole): readonly string[] {
  return specOf(role)?.labels ?? [];
}

/** The role's desk numbers from its read; every value is null while loading or after a failed read. */
export function staffDeskNumbers(role: LiveStaffRole, read: { data: unknown; error: unknown } | null): StaffDeskNumber[] {
  const spec = specOf(role);
  if (!spec) return [];
  const values = read && !read.error ? spec.numbers(read.data) : spec.labels.map(() => null);
  return spec.labels.map((label, index) => ({ label, value: values[index] ?? null }));
}
