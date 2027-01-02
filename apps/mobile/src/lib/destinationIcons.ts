import type { Ionicons } from '@expo/vector-icons';

type IoniconName = keyof typeof Ionicons.glyphMap;

/**
 * UX-UNIONGROUND-AUDIT-APPS-ICON-INCONSISTENT-20261207 (#12863): one icon per
 * destination, drawn the same wherever the destination is offered: Home's
 * Most used and quick actions, the All features drawer and My union. Every
 * glyph is an Ionicons outline at one stroke weight, and no two destinations
 * share a glyph (a calendar meant Events, Events desk and
 * both appointment lists; a megaphone meant Be heard, Broadcasts and Chapter
 * notices; Account was a person here and a shield there).
 *
 * Keyed by the destination's href, then by its path without a query. A path that opens several
 * named views of one desk (the coordinator's queue) is left out, so each
 * view keeps the icon of what it shows.
 */
export const DESTINATION_ICONS: Readonly<Record<string, IoniconName>> = {
  '/account': 'person-circle-outline',
  '/compass': 'compass-outline',
  '/messages': 'chatbubbles-outline',
  '/notifications': 'notifications-outline',
  '/public/chapters': 'business-outline',
  '/campaign': 'people-outline',
  '/work': 'briefcase-outline',
  '/pulse': 'bar-chart-outline',
  '/civic': 'library-outline',
  '/seniority': 'list-outline',
  '/seniority?view=bids': 'swap-vertical-outline',
  '/feature/actions': 'hand-left-outline',
  '/feature/admin': 'key-outline',
  '/feature/advisor': 'speedometer-outline',
  '/feature/vp': 'speedometer-outline',
  '/feature/analytics': 'analytics-outline',
  '/feature/appointments': 'time-outline',
  '/feature/steward-appointments': 'alarm-outline',
  '/feature/campaigns': 'podium-outline',
  '/feature/cases': 'folder-open-outline',
  '/feature/chapter': 'people-circle-outline',
  '/feature/chapter-health': 'pulse-outline',
  '/feature/chapter-invitations': 'mail-unread-outline',
  '/feature/chapter-memberships': 'id-card-outline',
  '/feature/coordinator-cases': 'folder-outline',
  '/feature/chapter-notices': 'newspaper-outline',
  '/feature/events': 'calendar-outline',
  '/feature/events-desk': 'calendar-number-outline',
  '/feature/forms': 'document-text-outline',
  '/feature/integrations': 'extension-puzzle-outline',
  '/feature/member-support': 'help-buoy-outline',
  '/feature/numbers': 'stats-chart-outline',
  '/feature/operations': 'construct-outline',
  '/feature/org-structure': 'git-network-outline',
  '/feature/organization-map': 'map-outline',
  '/feature/partners': 'link-outline',
  '/feature/pay': 'cash-outline',
  '/feature/qa': 'chatbox-ellipses-outline',
  '/feature/rewards': 'gift-outline',
  '/feature/rights': 'shield-checkmark-outline',
  '/feature/search': 'search-outline',
  '/feature/steward-broadcasts': 'radio-outline',
  '/feature/steward-caseload': 'file-tray-full-outline',
  '/feature/steward-email-intake': 'mail-open-outline',
  '/feature/steward-forms': 'clipboard-outline',
  '/feature/steward-requests': 'mail-outline',
  '/feature/steward-workplace-issues': 'hammer-outline',
  '/feature/voice': 'megaphone-outline',
  '/feature/voting': 'checkmark-done-circle-outline',
  '/feature/workload': 'timer-outline',
};

/** The destination's one icon, or the fallback for a path with no single icon. */
export function destinationIcon(href: string, fallback: IoniconName): IoniconName {
  const path = href.split('?')[0] ?? href;
  return DESTINATION_ICONS[href] ?? DESTINATION_ICONS[path] ?? fallback;
}
