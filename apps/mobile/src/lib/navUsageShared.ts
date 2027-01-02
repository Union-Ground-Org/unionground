// Typed seam over the shared usage-based navigation model
// (REQ-UG-USAGE-BASED-NAVIGATION-20261001) plus the native destination
// catalogue. Counts stay on the phone; nothing here talks to a server.
import type { Ionicons } from '@expo/vector-icons';

import { destinationIcon } from './destinationIcons';
import {
  NAV_USAGE_SWITCH as SHARED_SWITCH,
  computeNavWeights as sharedWeights,
  emptyNavUsage as sharedEmpty,
  parseNavUsage as sharedParse,
  personalizeNavOrder as sharedOrder,
  primaryNavKeys as sharedPrimary,
  recordNavVisit as sharedRecord,
} from '../../../../src/features/memberHome/navUsage.js';

export type NavUsage = { version: 1; visits: Record<string, Record<string, number>> };
export type NavWeight = { key: string; weight: number };

export const NAV_USAGE_SWITCH: string = SHARED_SWITCH;
// Secure storage favours small values: a dozen destinations, ten days each.
export const NATIVE_NAV_USAGE_BOUNDS = { maxDestinations: 12, maxDaysPerKey: 10 };

export function emptyNavUsage(): NavUsage {
  const value: NavUsage = sharedEmpty();
  return value;
}

export function parseNavUsage(raw: unknown): NavUsage {
  const value: NavUsage = sharedParse(raw);
  return value;
}

export function recordNavVisit(usage: NavUsage, key: string, now: Date = new Date()): NavUsage {
  const value: NavUsage = sharedRecord(usage, key, now, NATIVE_NAV_USAGE_BOUNDS);
  return value;
}

export function computeNavWeights(usage: NavUsage, now: Date = new Date()): NavWeight[] {
  const value: NavWeight[] = sharedWeights(usage, now);
  return value;
}

export function primaryNavKeys(weights: readonly NavWeight[], allowed: readonly string[]): string[] {
  const value: string[] = sharedPrimary(weights, { allowed, exclude: ['today'] });
  return value;
}

export function orderByUsage<T extends { key: string }>(items: readonly T[], weights: readonly NavWeight[]): T[] {
  const value: T[] = sharedOrder(items, weights, { keepFirst: false });
  return value;
}

export type NativeDestination = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  href: string;
};

// Worker destinations only: staff desks and tools never enter the ranking.
export const NATIVE_DESTINATIONS: readonly NativeDestination[] = [
  { key: 'messages', label: 'Messages', icon: destinationIcon('/messages', 'chatbubbles-outline'), href: '/messages' },
  { key: 'compass', label: 'Ask the Guide', icon: destinationIcon('/compass', 'compass-outline'), href: '/compass' },
  { key: 'union', label: 'Campaign', icon: destinationIcon('/campaign', 'flag-outline'), href: '/campaign' },
  { key: 'account', label: 'Account', icon: destinationIcon('/account', 'person-circle-outline'), href: '/account' },
  { key: 'notifications', label: 'Notifications', icon: destinationIcon('/notifications', 'notifications-outline'), href: '/notifications' },
  { key: 'work', label: 'My work', icon: destinationIcon('/work', 'briefcase-outline'), href: '/work' },
  { key: 'pulse', label: 'Pulse', icon: destinationIcon('/pulse', 'bar-chart-outline'), href: '/pulse' },
  { key: 'voting', label: 'Voting', icon: destinationIcon('/feature/voting', 'checkbox-outline'), href: '/feature/voting' },
  { key: 'events', label: 'Meetings', icon: destinationIcon('/feature/events', 'calendar-outline'), href: '/feature/events' },
  { key: 'rights', label: 'Organizing rights', icon: destinationIcon('/feature/rights', 'document-text-outline'), href: '/feature/rights' },
  { key: 'cases', label: 'My issues', icon: destinationIcon('/feature/cases', 'folder-outline'), href: '/feature/cases' },
  { key: 'forms', label: 'Forms', icon: destinationIcon('/feature/forms', 'create-outline'), href: '/feature/forms' },
  { key: 'appointments', label: 'One-on-ones', icon: destinationIcon('/feature/appointments', 'time-outline'), href: '/feature/appointments' },
  { key: 'rewards', label: 'Contributions', icon: destinationIcon('/feature/rewards', 'star-outline'), href: '/feature/rewards' },
  { key: 'numbers', label: 'My reports', icon: destinationIcon('/feature/numbers', 'stats-chart-outline'), href: '/feature/numbers' },
  { key: 'workload', label: 'Workplace log', icon: destinationIcon('/feature/workload', 'timer-outline'), href: '/feature/workload' },
  { key: 'member-support', label: 'Worker support', icon: destinationIcon('/feature/member-support', 'help-buoy-outline'), href: '/feature/member-support' },
  { key: 'chapter', label: 'My campaign', icon: destinationIcon('/feature/chapter', 'home-outline'), href: '/feature/chapter' },
  { key: 'voice', label: 'Be heard', icon: destinationIcon('/feature/voice', 'megaphone-outline'), href: '/feature/voice' },
  { key: 'qa', label: 'Worker questions', icon: destinationIcon('/feature/qa', 'chatbox-ellipses-outline'), href: '/feature/qa' },
  { key: 'org-structure', label: 'Workplace structure', icon: destinationIcon('/feature/org-structure', 'git-network-outline'), href: '/feature/org-structure' },
];

const TRACKED = new Set(NATIVE_DESTINATIONS.map((item) => item.key));

// BUG-UG-DUES-NAV-SHOWN-WITHOUT-DUES-20261108: an organization that
// runs no dues never ranks Dues among the most-used places; unknown keeps it.
export function rankedDestinations(runsDues: boolean | null | undefined): readonly NativeDestination[] {
  return runsDues === false ? NATIVE_DESTINATIONS.filter((item) => item.key !== 'dues') : NATIVE_DESTINATIONS;
}

// expo-router pathname -> destination key, or null for anything not ranked.
export function destinationForPath(pathname: string | null | undefined): string | null {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return null;
  const [first, second] = pathname.slice(1).split('/');
  if (first === 'home') return 'today';
  if (first === 'conversation' || first === 'channel') return 'messages';
  if (first === 'issue' || first === 'case') return 'cases';
  if (first === 'feature' && second) return TRACKED.has(second) ? second : null;
  return first && TRACKED.has(first) && first !== 'feature' ? first : null;
}
