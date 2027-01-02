import { functionName } from './functionMap';
import { STAFF_DESK_HATS, isSameDeskSection } from '../features/deskJump';
import type { PreviewHatKey } from '../data/preview';
import type { NativeUiKey } from './nativeUiCopy';
import { compareCodeUnits } from './compareText';
import { canOpenFeature, chapterAdminOrPresidentFeatureKey, explicitLiveStaffHat, STAFF_DESK_FEATURE_KEYS } from './featureCatalog';

export { explicitLiveStaffHat } from './featureCatalog';

// A demo or preview hat (the preview's own hats are the full set).
export type HatKey = PreviewHatKey;

export type HatFunction = {
  key: string;
  label: string;
  href: string;
  icon: 'briefcase' | 'chatbubbles' | 'calendar' | 'document' | 'megaphone' | 'checkmark' | 'people' | 'home' | 'stats' | 'shield' | 'gift' | 'alert' | 'flag' | 'time' | 'search' | 'settings' | 'notifications' | 'person' | 'business' | 'link' | 'analytics' | 'map' | 'pulse' | 'cash' | 'receipt' | 'folder' | 'mail' | 'help' | 'key' | 'qr' | 'trending' | 'hand' | 'server' | 'puzzle' | 'mail-open' | 'compass';
  blurb?: string;
};

export type HatFunctionGroup = {
  key: string;
  label: string;
  items: HatFunction[];
};

export type WorkWidgetKey = 'messages' | 'cases' | 'appointments' | 'forms' | 'workload' | 'numbers' | 'actions';

export const WORK_WIDGET_KEYS: WorkWidgetKey[] = ['messages', 'cases', 'appointments', 'forms', 'workload', 'numbers', 'actions'];

const chapterWork: HatFunction = { key: 'tasks', label: 'Campaign work', href: '/feature/tasks', icon: 'checkmark' };
const organize: HatFunction = { key: 'hub', label: 'Campaign hub', href: '/feature/chapter', icon: 'home' };
const eventsDesk: HatFunction = { key: 'events-desk', label: functionName('events-desk'), href: '/feature/events-desk', icon: 'calendar' };
const campaigns: HatFunction = { key: 'campaigns', label: 'Issue campaigns', href: '/feature/campaigns', icon: 'flag' };
const integrationControls: HatFunction = { key: 'integrations', label: functionName('integrations'), href: '/feature/integrations', icon: 'puzzle', blurb: 'Optional connections stay unset until your organization sets them up.' };
const operationsHealth: HatFunction = { key: 'operations', label: functionName('operations'), href: '/feature/operations', icon: 'server', blurb: 'Review recent organization activity and see when scheduled tasks last ran.' };
const organizationGroups: HatFunction = { key: 'organization-groups', label: functionName('organization-groups'), href: '/feature/organization-groups', icon: 'business', blurb: 'Browse organization groups and add nested groups inside a campaign.' };
const chapterNotices: HatFunction = { key: 'chapter-notices', label: functionName('chapter-notices'), href: '/feature/chapter-notices', icon: 'megaphone', blurb: 'Write and send a notice to your campaign. Unread notices can appear on Home.' };
const organizationAnalytics: HatFunction = { key: 'analytics', label: functionName('analytics'), href: '/feature/analytics', icon: 'analytics', blurb: 'Organization-safe totals. Empty until a snapshot exists.' };
const organizationMap: HatFunction = { key: 'organization-map', label: 'Power map', href: '/feature/organization-map', icon: 'map', blurb: 'Employer structure, decision-makers, relationships, and sourced history.' };
// BUG-UG-HELD-FEATURE-TRACES-PACKET-LIMIT-AND-MAP-SUBTITLE-20261113:
// relationships and topic readiness are the Neuro Map, so the row names them
// only once a read says the Neuro Map is on; held for its release day it reads
// off (docs/contracts/staged-feature-releases.md).
const ORGANIZATION_MAP_BLURB_WITHOUT_NEURO_MAP = 'Employer structure, decision-makers, and sourced history.';
export function hatFunctionBlurb(item: HatFunction, neuroMapOn: boolean): string | undefined {
  return item.key === organizationMap.key && !neuroMapOn ? ORGANIZATION_MAP_BLURB_WITHOUT_NEURO_MAP : item.blurb;
}
const collectiveActions: HatFunction = { key: 'actions', label: functionName('actions'), href: '/feature/actions', icon: 'hand', blurb: 'Join a petition, delegation, meeting, or volunteer action.' };
const memberQuestions: HatFunction = { key: 'qa', label: functionName('qa'), href: '/feature/qa', icon: 'help', blurb: 'Campaign Q&A. Official replies come from an organizer or the committee.' };
const chapterHandshakes: HatFunction = { key: 'partners', label: functionName('chapter-handshakes'), href: '/feature/partners', icon: 'link', blurb: 'Two-sided requests between campaigns, signatures, bounded sharing, and closure.' };
const chapterHealth: HatFunction = { key: 'chapter-health', label: functionName('chapter-health'), href: '/feature/chapter-health', icon: 'pulse', blurb: 'Privacy-safe drivers, dated trends, and coaching follow-up.' };
const chapterMemberships: HatFunction = { key: 'chapter-memberships', label: 'Campaign memberships', href: '/feature/chapter-memberships', icon: 'person', blurb: 'Hold one person in more than one campaign, and scope their roles to the campaign you name.' };
const recognitionPaths: HatFunction = { key: 'recognition', label: 'Recognition paths', href: '/recognition', icon: 'trending', blurb: 'Election and voluntary recognition stay separate. A card majority is not certification.' };

// The committee's own Workplace log, reached from the Committee desk so time is
// logged where the committee work is. It opens the same screen as the worker
// row (and keeps its key), so All tools and Work keep the worker row instead of
// listing it twice.
const stewardWorkload: HatFunction = { key: 'workload', label: functionName('workload'), href: '/feature/workload', icon: 'time', blurb: 'Log your workload and look back over your history.' };

// Desk sections stay hash targets on their desk, mirroring the web desks: a
// committee section must not alias the worker surface it supervises (Forms
// review is not worker Forms; Broadcasts is not Be heard). Sections whose
// pattern is a shared tool (check-ins, admin meetings) or the same system on
// the organizing side (committee messages) keep that destination. One-on-ones
// is the one exception: the committee-side desk owns its own screen
// (upcoming/recent, outcomes, availability, calendar connections).
export const STAFF_HAT_FUNCTIONS: Record<Exclude<PreviewHatKey, 'member'>, HatFunction[]> = {
  organizer: [
    { key: 'organizer', label: 'Organizing desk', href: '/feature/organizer', icon: 'briefcase', blurb: 'The queue of coworkers to reach next. Names stay inside the campaign.' },
    { key: 'organizer-cards', label: 'Card drive', href: '/feature/organizer', icon: 'checkmark', blurb: 'Cards recorded against the eligible estimate. Not a vote count or certification.' },
    { key: 'organizer-committee', label: 'Committee coverage', href: '/feature/organizer', icon: 'people', blurb: 'Which shifts and units have a committee member.' },
    memberQuestions,
    chapterWork,
    recognitionPaths,
    organize,
    eventsDesk,
    collectiveActions,
  ],
  steward: [
    { key: 'steward', label: functionName('steward-desk'), href: '/feature/steward', icon: 'briefcase', blurb: 'Committee home for the sections below.' },
    { key: 'steward-caseload', label: 'Your issues', href: '/feature/steward-caseload', icon: 'folder', blurb: 'The issues assigned to you, active and resolved.' },
    { key: 'steward-requests', label: 'Worker requests', href: '/feature/steward-requests', icon: 'mail', blurb: 'Coworkers asking for committee support. Acknowledge or close them here.' },
    { key: 'steward-appointments', label: 'One-on-one desk', href: '/feature/steward-appointments', icon: 'calendar', blurb: 'Committee-side one-on-one desk, separate from your own list.' },
    { key: 'steward-forms', label: 'Forms review', href: '/feature/steward-forms', icon: 'document', blurb: 'Submitted worker forms waiting for review. Drafts stay with the worker.' },
    { key: 'steward-messages', label: 'Committee messages', href: '/messages?show=steward', icon: 'chatbubbles', blurb: 'Answer private worker conversations as the committee.' },
    { key: 'steward-checkins', label: 'Scan check-ins', href: '/feature/events-desk', icon: 'qr', blurb: 'Scan or enter meeting check-in codes. Attendance is never scored.' },
    { key: 'steward-broadcasts', label: 'Broadcasts', href: '/feature/steward-broadcasts', icon: 'megaphone', blurb: 'Send one update to everyone in your campaign.' },
    { key: 'steward-workload', label: 'Workload intelligence', href: '/feature/steward-workload', icon: 'stats', blurb: "Your campaign's workload trends and each committee member's issue counts, with suggested assignment reviews." },
    // Held with features.steward.workplace_issues; shown only once a read says it is on.
    { key: 'steward-workplace-issues', label: 'Workplace issues', href: '/feature/steward-workplace-issues', icon: 'business', blurb: 'Issues at the campaign\'s worksites, followed to a close. Turn one into an issue file or a task.' },
    { key: 'steward-email-intake', label: 'Email intake', href: '/feature/steward-email-intake', icon: 'mail-open', blurb: 'Signed emails sent to the campaign. Claim one to review it, then accept or reject it.' },
    stewardWorkload,
    memberQuestions,
    organizationAnalytics,
    chapterWork,
    recognitionPaths,
    organize,
    eventsDesk,
    campaigns,
    collectiveActions,
    organizationMap,
    chapterHandshakes,
  ],
  coordinator: [
    { key: 'coordinator', label: functionName('coordinator-desk'), href: '/feature/coordinator', icon: 'briefcase', blurb: 'Campaign lead home for the issues coworkers raised: active issues and upcoming deadlines.' },
    { key: 'coordinator-people', label: functionName('coordinator-people'), href: '/feature/coordinator-people', icon: 'person', blurb: 'Filter organizing lists, track list goals, and update contacts and next steps.' },
    chapterNotices,
    { key: 'coordinator-cases', label: 'Active issues', href: '/feature/coordinator-cases', icon: 'folder', blurb: 'Assign committee members and open the recorded facts.' },
    { key: 'coordinator-deadlines', label: 'Follow-up dates', href: '/feature/coordinator', icon: 'time', blurb: 'The dated slice of the queue.' },
    { key: 'coordinator-funnel', label: 'Issue progress', href: '/feature/coordinator', icon: 'stats', blurb: 'How issues move from listening to action.' },
    memberQuestions,
    organizationAnalytics,
    chapterWork,
    recognitionPaths,
    organize,
    eventsDesk,
    campaigns,
    collectiveActions,
    organizationMap,
    chapterHandshakes,
  ],
  advisor: [
    { key: 'advisor', label: functionName('advisor-desk'), href: '/feature/advisor', icon: 'stats', blurb: 'Advisor home: collective committee workload, the latest vote turnout, at-risk signals, and the leadership team.' },
    { key: 'advisor-workload', label: 'Committee workload', href: '/feature/advisor', icon: 'time', blurb: 'Aggregated committee load without opening every issue.' },
    { key: 'advisor-turnout', label: 'Latest vote turnout', href: '/feature/advisor', icon: 'flag', blurb: 'How the last committee vote went. Counts only, never individual votes.' },
    { key: 'advisor-risks', label: 'At-risk signals', href: '/feature/advisor', icon: 'alert', blurb: 'Campaign-health risk flags that link authorized records.' },
    { key: 'advisor-leadership', label: 'Leadership team', href: '/feature/advisor', icon: 'people', blurb: 'The campaign leadership you can see.' },
    memberQuestions,
    organizationAnalytics,
    chapterWork,
    recognitionPaths,
    chapterHealth,
    organize,
    eventsDesk,
    campaigns,
    collectiveActions,
    organizationMap,
    chapterHandshakes,
  ],
  admin: [
    // UX-UG-NATIVE-ADMIN-FEATURE-ROWS-OPEN-CHAPTER-ADMIN-WITHOUT-THEIR-CONTENT-20261109:
    // every Admin row opens a screen that shows what it promises. Roles & access
    // opens the chapter memberships screen, where chapter roles are granted and
    // revoked. The extra-verification status, form template, rewards
    // administration and recent-activity rows all opened Chapter admin, which
    // shows none of them, so they stay off the native lists until their screens
    // exist (an organization administrator reads the audit ledger under
    // Operations health).
    { key: 'admin', label: functionName('admin-desk'), href: '/feature/admin', icon: 'key', blurb: 'See your campaign\'s connected services and their setup.' },
    { key: 'admin-access', label: 'Roles & access', href: '/feature/chapter-memberships', icon: 'people', blurb: 'Grant or revoke a person\'s campaign roles.' },
    { key: 'admin-events', label: 'Meetings & check-in codes', href: '/feature/events-desk', icon: 'calendar', blurb: 'Create meetings and check-in codes.' },
    chapterNotices,
    { key: 'chapter-invitations', label: 'Invitations', href: '/feature/chapter-invitations', icon: 'mail', blurb: 'Invite people to your campaign and follow their invitations to membership.' },
    chapterMemberships,
    memberQuestions,
    organizationAnalytics,
    chapterWork,
    recognitionPaths,
    chapterHealth,
    organize,
    campaigns,
    collectiveActions,
    organizationMap,
    organizationGroups,
    chapterHandshakes,
    operationsHealth,
    integrationControls,
  ],
  vp: [
    { key: 'vp', label: 'Campaign overview', href: '/feature/vp', icon: 'stats', blurb: 'Campaign chair home: membership trend, items that need executive attention, the leadership team, and upcoming meetings.' },
    { key: 'vp-trend', label: 'Support trend', href: '/feature/vp', icon: 'trending', blurb: 'Support movement over time. Totals only.' },
    { key: 'vp-attention', label: 'Needs chair attention', href: '/feature/vp', icon: 'alert', blurb: 'Items that need the chair, linking authorized records.' },
    { key: 'vp-leadership', label: 'Leadership team', href: '/feature/vp', icon: 'people', blurb: 'Campaign leadership roster.' },
    chapterNotices,
    { key: 'chapter-invitations', label: 'Invitations', href: '/feature/chapter-invitations', icon: 'mail', blurb: 'Invite people to your campaign and follow their invitations to membership.' },
    { key: 'vp-priorities', label: 'Issue campaigns & priorities', href: '/feature/campaigns', icon: 'flag', blurb: 'Leadership view of issue campaigns. Authoring stays on Issue campaigns.' },
    { key: 'vp-events', label: 'Upcoming meetings', href: '/feature/vp', icon: 'calendar', blurb: 'Agenda of upcoming meetings for leadership, distinct from worker Meetings.' },
    memberQuestions,
    organizationAnalytics,
    chapterWork,
    recognitionPaths,
    chapterHealth,
    organize,
    eventsDesk,
    campaigns,
    collectiveActions,
    organizationMap,
    chapterHandshakes,
    integrationControls,
  ],
};

const meItems: HatFunction[] = [
  { key: 'cases', label: functionName('cases'), href: '/feature/cases', icon: 'briefcase' },
  { key: 'messages', label: functionName('messages'), href: '/messages', icon: 'chatbubbles' },
  { key: 'appointments', label: functionName('appointments'), href: '/feature/appointments', icon: 'calendar' },
  { key: 'forms', label: functionName('forms'), href: '/feature/forms', icon: 'document' },
  { key: 'workload', label: functionName('workload'), href: '/feature/workload', icon: 'time' },
  { key: 'numbers', label: functionName('numbers'), href: '/feature/numbers', icon: 'stats' },
  { key: 'pay', label: functionName('pay'), href: '/feature/pay', icon: 'cash' },
  { key: 'voting', label: functionName('voting'), href: '/feature/voting', icon: 'flag' },
  { key: 'rewards', label: functionName('rewards'), href: '/feature/rewards', icon: 'gift' },
];

const unionItems: HatFunction[] = [
  { key: 'rights', label: functionName('rights'), href: '/feature/rights', icon: 'shield' },
  // UG 5bdd3d3e31: the guided view keeps Worker support as a core
  // destination, so All tools lists it.
  { key: 'member-support', label: functionName('member-support'), href: '/feature/member-support', icon: 'people' },
  { key: 'hub', label: functionName('my-union'), href: '/feature/chapter', icon: 'home' },
  { key: 'events', label: functionName('events'), href: '/feature/events', icon: 'calendar' },
  { key: 'voice', label: functionName('voice'), href: '/feature/voice', icon: 'megaphone' },
  { key: 'qa', label: functionName('qa'), href: '/feature/qa', icon: 'help' },
  recognitionPaths,
  collectiveActions,
  { key: 'search', label: functionName('search'), href: '/feature/search', icon: 'search' },
];

const accountItems: HatFunction[] = [
  { key: 'notifications', label: functionName('notifications'), href: '/notifications', icon: 'notifications' },
  { key: 'profile', label: 'Profile', href: '/account', icon: 'person' },
  { key: 'settings', label: functionName('profile-settings'), href: '/account', icon: 'settings' },
];

// Home's All tools drawer keeps this entry ahead of the existing groups.
// Adding a destination grants no organizing role or extra feature permission.
export function withMyCampaignGroup(groups: HatFunctionGroup[]): HatFunctionGroup[] {
  return [
    { key: 'compass', label: functionName('compass'), items: [{ key: 'compass', label: 'Ask the Guide', href: '/compass', icon: 'compass' }] },
    { key: 'my-campaign', label: 'My campaign', items: [{ key: 'my-campaign', label: 'Campaign', href: '/campaign', icon: 'people' }] },
    ...groups,
  ];
}

export const MEMBER_FEATURE_GROUPS: HatFunctionGroup[] = [
  { key: 'me', label: 'You', items: meItems },
  { key: 'union', label: 'Campaign', items: unionItems },
  { key: 'account', label: 'Account', items: accountItems },
];

export const MEMBER_HAT_FUNCTIONS: HatFunction[] = MEMBER_FEATURE_GROUPS.flatMap((group) => group.items);

export const MEMBER_WORK_WIDGETS: HatFunction[] = [
  { key: 'messages', label: functionName('messages'), href: '/messages', icon: 'chatbubbles' },
  { key: 'cases', label: functionName('cases'), href: '/feature/cases', icon: 'briefcase' },
  { key: 'appointments', label: functionName('appointments'), href: '/feature/appointments', icon: 'calendar' },
  { key: 'forms', label: functionName('forms'), href: '/feature/forms', icon: 'document' },
  { key: 'workload', label: functionName('workload'), href: '/feature/workload', icon: 'time' },
  { key: 'numbers', label: functionName('numbers'), href: '/feature/numbers', icon: 'stats' },
  collectiveActions,
];

const SHARED_CHAPTER_KEYS = new Set([recognitionPaths.key, organize.key, eventsDesk.key, campaigns.key, chapterWork.key, organizationMap.key, collectiveActions.key, chapterHandshakes.key, chapterHealth.key]);
const ORGANIZATION_ONLY_FUNCTION_KEYS = new Set([organizationAnalytics.key, organizationMap.key, organizationGroups.key, integrationControls.key, operationsHealth.key]);
// Destinations whose own route gate (featureCatalog.canOpenFeature) admits an
// organization-scoped administrator as well as a chapter-scoped one: the
// Admin desk sections, chapter-membership administration, and the chapter
// handshakes card that carries the binding decision. Without this the live
// navigation would omit, for the one user class the verification RPCs
// authorize, the destinations that hold their decisions — reachable only by
// typing a deep link. `admin-events` stays out: it opens the chapter Events
// desk, which is still chapter-scoped.
const EITHER_ADMIN_SCOPE_FUNCTION_KEYS = new Set([
  'admin', 'admin-access',
  chapterMemberships.key, chapterHandshakes.key,
]);
// BUG-UG-NATIVE-COORDINATOR-ROLE-SHOWS-NO-CASE-QUEUE-20261118 (#9098):
// the coordinator desk (Case queue and its section rows) opens for a
// coordinator grant at either scope, as featureCatalog.canOpenFeature does. The
// server reads the chapter's cases and step deadlines for an
// organization-wide coordinator too (staff_can_see_user and
// actor_role_covers_member honour has_organization_role), and the website
// lists them for the same person. Only the Case queue rows widen: Escalation
// funnel and By article cited have no view on /feature/coordinator, so they
// and the chapter tools below the desk stay chapter-scoped.
const COORDINATOR_EITHER_SCOPE_KEYS: ReadonlySet<string> = new Set(['coordinator', 'coordinator-people', 'coordinator-cases', 'coordinator-deadlines']);
function isCoordinatorDeskKey(key: string): boolean {
  return COORDINATOR_EITHER_SCOPE_KEYS.has(key);
}

function uniqueFunctions(items: HatFunction[]): HatFunction[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

export function featureGroupsForHat(hat: PreviewHatKey | null): HatFunctionGroup[] {
  if (!hat || hat === 'member') return MEMBER_FEATURE_GROUPS;
  const items = STAFF_HAT_FUNCTIONS[hat];
  return [
    { key: 'desk', label: 'Your desk', items: items.filter((item) => !SHARED_CHAPTER_KEYS.has(item.key)) },
    { key: 'chapter', label: 'Campaign', items: items.filter((item) => SHARED_CHAPTER_KEYS.has(item.key)) },
    { key: 'account', label: 'Account', items: accountItems },
  ];
}

function staffItemsForScopes(
  chapterRoles: readonly Exclude<PreviewHatKey, 'member'>[],
  organizationRoles: readonly Exclude<PreviewHatKey, 'member'>[],
  coordinatorNotices = false,
): { items: HatFunction[]; organizationOnly: boolean } {
  const activeRole = explicitLiveStaffHat([...new Set([...chapterRoles, ...organizationRoles])]);
  if (!activeRole) return { items: [], organizationOnly: false };
  const chapterAuthorized = chapterRoles.includes(activeRole);
  const organizationAuthorized = organizationRoles.includes(activeRole);
  const healthAuthorized = ['advisor', 'admin', 'vp'].includes(activeRole) && (chapterAuthorized || organizationAuthorized);
  const items = STAFF_HAT_FUNCTIONS[activeRole].filter((item) => {
    if (activeRole === 'coordinator' && item.key === 'chapter-notices') return chapterAuthorized && coordinatorNotices;
    const decisionFeature = chapterAdminOrPresidentFeatureKey(item.key);
    if (decisionFeature) return canOpenFeature('authenticated', decisionFeature, chapterRoles, organizationRoles);
    if (ORGANIZATION_ONLY_FUNCTION_KEYS.has(item.key)) return organizationAuthorized;
    if (activeRole === 'admin' && EITHER_ADMIN_SCOPE_FUNCTION_KEYS.has(item.key)) {
      return chapterAuthorized || organizationAuthorized;
    }
    if (activeRole === 'coordinator' && isCoordinatorDeskKey(item.key)) return chapterAuthorized || organizationAuthorized;
    // #14922: an organization-wide campaign chair reaches agreements, as the route gate admits.
    if (activeRole === 'vp' && (item.key === campaigns.key || item.key === chapterHandshakes.key)) return chapterAuthorized || organizationAuthorized;
    if (item.key === chapterHealth.key || item.key === 'advisor' || item.key.startsWith('advisor-') || item.key === 'vp' || item.key.startsWith('vp-')) return healthAuthorized;
    return chapterAuthorized;
  });
  return { items, organizationOnly: organizationAuthorized && !chapterAuthorized };
}

// Home and Work share the authorized staff projection, including grants
// held only at organization scope. The Guide itself is available to every hat.
export function staffAuthorizedForScopes(
  chapterRoles: readonly Exclude<PreviewHatKey, 'member'>[],
  organizationRoles: readonly Exclude<PreviewHatKey, 'member'>[] = [],
): boolean {
  return staffItemsForScopes(chapterRoles, organizationRoles).items.length > 0;
}

export function featureGroupsForRoles(
  chapterRoles: readonly Exclude<PreviewHatKey, 'member'>[],
  organizationRoles: readonly Exclude<PreviewHatKey, 'member'>[] = [],
  coordinatorNotices = false,
): HatFunctionGroup[] {
  const { items: authorizedItems, organizationOnly } = staffItemsForScopes(chapterRoles, organizationRoles, coordinatorNotices);
  const activeRole = explicitLiveStaffHat([...new Set([...chapterRoles, ...organizationRoles])]);
  if (!activeRole) return MEMBER_FEATURE_GROUPS;
  // UX-UG-NATIVE-DESK-SECTION-ROWS-REOPEN-THEIR-DESK-20261111: a row
  // that names a section of a desk but only reopens that desk is left out of
  // the drawer; its desk row's description names what the desk holds. The rows
  // stay in STAFF_HAT_FUNCTIONS for the desk screen's own section labels.
  const staffItems = authorizedItems.filter((item) => item !== stewardWorkload && !STAFF_DESK_HATS.some((hat) => isSameDeskSection(item, hat)));
  const organizationItems = staffItems.filter((item) => ORGANIZATION_ONLY_FUNCTION_KEYS.has(item.key) || (organizationOnly && (item.key === chapterHealth.key || item.key === 'advisor' || item.key.startsWith('advisor-') || item.key === 'vp' || item.key.startsWith('vp-'))));
  const deskItems = staffItems.filter((item) => !SHARED_CHAPTER_KEYS.has(item.key) && !organizationItems.includes(item));
  const chapterItems = staffItems.filter((item) => SHARED_CHAPTER_KEYS.has(item.key) && !organizationItems.includes(item));
  return [
    ...MEMBER_FEATURE_GROUPS.filter((group) => group.key !== 'account'),
    ...(deskItems.length ? [{ key: 'staff', label: 'Organizing desks', items: deskItems }] : []),
    ...(chapterItems.length ? [{ key: 'chapter-work', label: 'Campaign work', items: chapterItems }] : []),
    ...(organizationItems.length ? [{ key: 'organization', label: 'Organization', items: organizationItems }] : []),
    ...MEMBER_FEATURE_GROUPS.filter((group) => group.key === 'account'),
  ];
}

// BUG-UG-DUES-NAV-SHOWN-WITHOUT-DUES-20261108: an organization that
// runs no dues (runsDues === false, the web rule in src/lib/duesNavigation.js)
// lists no Dues anywhere; unknown (null) keeps it.
export function withoutDuesGroups(groups: HatFunctionGroup[], runsDues: boolean | null | undefined): HatFunctionGroup[] {
  // Union Ground runs no dues, so there is never a Dues item to hide.
  void runsDues;
  return groups;
}

export function functionsForHat(hat: PreviewHatKey | null): HatFunction[] {
  return featureGroupsForHat(hat).flatMap((group) => group.items);
}

export function workItemsForHat(hat: PreviewHatKey | null): HatFunction[] {
  if (!hat || hat === 'member') return MEMBER_WORK_WIDGETS;
  return STAFF_HAT_FUNCTIONS[hat];
}

export function workItemsForRoles(
  chapterRoles: readonly Exclude<PreviewHatKey, 'member'>[],
  organizationRoles: readonly Exclude<PreviewHatKey, 'member'>[] = [],
  coordinatorNotices = false,
): HatFunction[] {
  const { items } = staffItemsForScopes(chapterRoles, organizationRoles, coordinatorNotices);
  if (!items.length) return MEMBER_WORK_WIDGETS;
  return uniqueFunctions([
    ...MEMBER_WORK_WIDGETS,
    ...items.filter((item) => item.key !== 'admin-access' && item !== stewardWorkload),
  ]);
}

export type LiveStaffRole = Exclude<PreviewHatKey, 'member'>;

export type LiveStaffScopeInput = {
  roles: LiveStaffRole[];
  chapterRoles: LiveStaffRole[];
  staffAuthorized?: boolean;
} | null;

// Live staff roles fail closed: only an authenticated session with
// staffAuthorized === true may project organization or chapter roles. Preview
// uses the explicit hat's roles and never a chapter assignment. Signed-out
// and every other mode stay empty even when a leftover scope object is present.
export function deriveLiveStaffRoles({
  mode,
  previewRoles,
  organizationStaffScope,
}: {
  mode: string;
  previewRoles: LiveStaffRole[];
  organizationStaffScope?: LiveStaffScopeInput;
}): {
  organizationRoles: LiveStaffRole[];
  chapterRoles: LiveStaffRole[];
  authorizedRoles: LiveStaffRole[];
} {
  const organizationRoles = mode === 'preview'
    ? previewRoles
    : mode === 'authenticated'
      ? organizationStaffScope?.staffAuthorized === true ? organizationStaffScope.roles : []
      : [];
  const chapterRoles = mode === 'preview'
    ? []
    : mode === 'authenticated'
      ? organizationStaffScope?.staffAuthorized === true ? organizationStaffScope.chapterRoles : []
      : [];
  const authorizedRoles: LiveStaffRole[] = mode === 'preview'
    ? previewRoles
    : mode === 'authenticated'
      ? organizationStaffScope?.staffAuthorized === true
        ? [...new Set([...organizationRoles, ...chapterRoles])]
        : []
      : [];
  return { organizationRoles, chapterRoles, authorizedRoles };
}

export type LiveStaffRoles = {
  organizationRoles: LiveStaffRole[];
  chapterRoles: LiveStaffRole[];
  authorizedRoles: LiveStaffRole[];
};

// Role names a person can confirm the role they switch to by (Batch C copy
// register 25, REQ-UG-LOVABLE-NATIVE-SCREENS-BATCH-C-PORT-20261103).
// Advisor, Admin and President are the names the role switchers, the website
// and the pay sentences use for the same keys (#9529, a review note): one
// name for one role. The picker also lists organization-wide roles, so a
// "Chapter" prefix would be wrong for them.
export const LIVE_STAFF_ROLE_LABELS: Record<LiveStaffRole, string> = {
  organizer: 'Organizer',
  steward: 'Committee',
  coordinator: 'Campaign lead',
  advisor: 'Advisor',
  admin: 'Admin',
  vp: 'Campaign chair',
};

// Each role's desk by its name, for the Home desk card's Spanish kicker.
export const LIVE_STAFF_DESK_NAMES: Record<LiveStaffRole, NativeUiKey> = {
  organizer: 'Organizing desk',
  steward: 'Committee desk',
  coordinator: 'Campaign lead desk',
  advisor: 'Advisor desk',
  admin: 'Admin desk',
  vp: 'Campaign chair desk',
};

// Batch C role desk card: the eyebrow names the role, the line says what the
// desk holds. No counts: the live desk supplies none here, and the card never
// invents them.
export function liveStaffDeskEyebrow(role: LiveStaffRole): string {
  return `${LIVE_STAFF_ROLE_LABELS[role].toUpperCase()} DESK`;
}

// The role whose desk live Home leads with: the role chosen for this session,
// else the one staff role the account holds. A PIN-restricted session, or an
// account with several roles and none chosen yet, gets no desk card.
export function staffDeskHomeRole(input: {
  mode: string;
  sessionRestricted: boolean;
  chosenStaffRole: LiveStaffRole | null;
  authorizedRoles: readonly string[];
}): LiveStaffRole | null {
  if (input.mode !== 'authenticated' || input.sessionRestricted) return null;
  return input.chosenStaffRole ?? explicitLiveStaffHat(input.authorizedRoles);
}

// Batch C role Work leads with the desk of the role in use; every other row
// keeps its order. No role, or a role whose desk is not listed, changes nothing.
export function workItemsWithRoleDeskFirst<T extends { key: string }>(items: readonly T[], role: LiveStaffRole | null): T[] {
  const desk = role ? items.find((item) => item.key === role) : undefined;
  return desk ? [desk, ...items.filter((item) => item !== desk)] : [...items];
}

export const LIVE_STAFF_DESK_LINES: Record<LiveStaffRole, string> = {
  organizer: 'Coworkers to reach next, the card drive and committee coverage.',
  steward: 'Your caseload, worker requests, one-on-ones and forms to review.',
  coordinator: 'The campaign issue load and its deadlines.',
  advisor: 'Turnout, workload and risk across the campaign.',
  // What Chapter admin shows (UX-UG-NATIVE-CHAPTER-ADMIN-SHOWS-RAW-CAPABILITY-KEYS-20261109).
  admin: 'See your campaign\'s connected services and their setup.',
  vp: 'Trend, items needing attention, roster and agenda.',
};

// The server-confirmed staff roles a person may choose between, in desk order.
// Fewer than two means there is nothing to choose.
export function selectableLiveStaffRoles(roles: LiveStaffRoles): LiveStaffRole[] {
  const choices = STAFF_DESK_FEATURE_KEYS.filter((role) => roles.authorizedRoles.includes(role));
  return choices.length > 1 ? choices : [];
}

// A person holding more than one server-confirmed staff role picks which one
// the app works as, for this session only. The pick narrows what the client
// projects; it never adds a role, and every server check still runs on the
// real assignments. A pick that is not currently authorized is ignored, so a
// stale choice can never open a desk.
export function narrowLiveStaffRoles(roles: LiveStaffRoles, chosenRole: LiveStaffRole | null): LiveStaffRoles {
  if (!chosenRole || !selectableLiveStaffRoles(roles).includes(chosenRole)) return roles;
  return {
    organizationRoles: roles.organizationRoles.filter((role) => role === chosenRole),
    chapterRoles: roles.chapterRoles.filter((role) => role === chosenRole),
    authorizedRoles: [chosenRole],
  };
}

export type RoleMembershipProjection = {
  chapterID: string;
  organizationID?: string | null;
  selected: boolean;
  roles?: readonly string[];
  organizationRoles?: readonly string[];
  chapterRoles?: readonly string[];
};

export type RoleAuthorityProjection = {
  mode: string;
  session: { user: { id: string } } | null;
  notificationHistoryScope?: string;
  organizationID: string | null;
  dashboard?: { member: { id?: string | null; chapterID?: string | null } } | null;
  chapterMemberships?: readonly RoleMembershipProjection[];
  organizationRoles?: readonly string[];
  chapterRoles?: readonly string[];
  authorizedRoles?: readonly string[];
  staffRoleChoices?: readonly string[];
  chosenStaffRole?: string | null;
  staffScopeAvailable?: boolean;
  locked?: boolean;
  assuranceUnavailable?: boolean;
  sessionRestricted?: boolean;
  sessionRestrictionPending?: boolean;
  privacyCovered?: boolean;
};

const CHAPTER_HEALTH_ROLES: ReadonlySet<string> = new Set(['advisor', 'admin', 'vp']);

export function canonicalSortedRoles(roles?: readonly string[]): string[] {
  return [...new Set(roles ?? [])].sort();
}

export function selectedChapterIDFromApp(
  app: Pick<RoleAuthorityProjection, 'chapterMemberships' | 'dashboard'>,
): string | null {
  return app.chapterMemberships?.find((entry) => entry.selected)?.chapterID ?? app.dashboard?.member.chapterID ?? null;
}

// Un-narrowed chapter-level health grants across all active memberships,
// sorted by chapterID so array reorder or label/pin edits keep the same key.
export function chapterHealthMembershipGrants(
  app: Pick<RoleAuthorityProjection, 'chapterMemberships'>,
): [string, string[]][] {
  return (app.chapterMemberships ?? [])
    .map((entry): [string, string[]] => [
      entry.chapterID,
      canonicalSortedRoles((entry.chapterRoles ?? []).filter((role) => CHAPTER_HEALTH_ROLES.has(role))),
    ])
    .filter(([, roles]) => roles.length > 0)
    .sort(([left], [right]) => compareCodeUnits(left, right));
}

// Un-narrowed chapter-level role grants across all active memberships in the
// current organization (optionally filtered to a specific role set), sorted by
// chapterID so array reorder or label/region/pin edits keep the same key.
export function chapterMembershipRoleGrants(
  app: Pick<RoleAuthorityProjection, 'chapterMemberships' | 'organizationID'>,
  allowedRoles?: ReadonlySet<string>,
): [string, string[]][] {
  return (app.chapterMemberships ?? [])
    .filter((entry) => (
      entry.organizationID == null || app.organizationID == null || entry.organizationID === app.organizationID
    ))
    .map((entry): [string, string[]] => {
      const orgSet = new Set(entry.organizationRoles ?? []);
      const sourceRoles = entry.chapterRoles !== undefined
        ? entry.chapterRoles
        : (entry.roles ?? []).filter((role) => !orgSet.has(role));
      const filtered = allowedRoles
        ? sourceRoles.filter((role) => allowedRoles.has(role))
        : sourceRoles;
      return [entry.chapterID, canonicalSortedRoles(filtered)];
    })
    .filter(([, roles]) => roles.length > 0)
    .sort(([left], [right]) => compareCodeUnits(left, right));
}

// Canonical authority key for read surfaces whose server authorization depends
// on staff roles, un-narrowed organization grants, selected chapter, or session
// state. Reordering role/membership arrays or changing labels/pins alone keeps
// the exact same key; revoking any organization or chapter role, changing
// chapter or login, or losing session assurance changes it immediately.
export function staffAuthorityScopeKey(
  app: RoleAuthorityProjection,
  extra: readonly unknown[] = [],
): string {
  const memberships = app.chapterMemberships ?? [];
  const selected = memberships.find((entry) => entry.selected) ?? null;
  const orgMemberships = memberships.filter((entry) => (
    entry.organizationID == null ? entry.selected : entry.organizationID === app.organizationID
  ));
  return JSON.stringify([
    app.mode,
    app.session?.user.id ?? null,
    app.notificationHistoryScope ?? null,
    app.organizationID ?? null,
    selectedChapterIDFromApp(app),
    canonicalSortedRoles(app.authorizedRoles),
    canonicalSortedRoles(app.organizationRoles),
    canonicalSortedRoles(app.chapterRoles),
    canonicalSortedRoles(app.staffRoleChoices),
    app.chosenStaffRole ?? null,
    canonicalSortedRoles(orgMemberships.flatMap((entry) => entry.organizationRoles ?? [])),
    canonicalSortedRoles(selected?.chapterRoles),
    canonicalSortedRoles(selected?.roles),
    app.staffScopeAvailable === false,
    Boolean(app.locked),
    Boolean(app.assuranceUnavailable),
    Boolean(app.sessionRestricted),
    Boolean(app.sessionRestrictionPending),
    Boolean(app.privacyCovered),
    ...extra,
  ]);
}

export type RightPaneKind = 'compass' | 'work';

export type WidgetLayout = {
  order: string[];
  hidden: string[];
};

export function rightPaneKindForHat(hat: PreviewHatKey | null): RightPaneKind {
  return !hat || hat === 'member' ? 'compass' : 'work';
}

export function applyWidgetLayout(catalog: HatFunction[], layout?: WidgetLayout | null): HatFunction[] {
  const hidden = new Set(layout?.hidden ?? []);
  const byKey = new Map(catalog.map((item) => [item.key, item]));
  const ordered: HatFunction[] = [];
  for (const key of layout?.order ?? catalog.map((item) => item.key)) {
    const item = byKey.get(key);
    if (item && !hidden.has(item.key)) ordered.push(item);
  }
  for (const item of catalog) {
    if (!hidden.has(item.key) && !ordered.some((visible) => visible.key === item.key)) {
      ordered.push(item);
    }
  }
  return ordered;
}

export function hiddenWidgetItems(catalog: HatFunction[], layout?: WidgetLayout | null): HatFunction[] {
  const hidden = new Set(layout?.hidden ?? []);
  return catalog.filter((item) => hidden.has(item.key));
}

export function moveWidgetKey(order: string[], key: string, direction: -1 | 1): string[] {
  const next = [...order];
  const index = next.indexOf(key);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= next.length) return order;
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

export function moveVisibleWidgetKey(order: string[], hidden: string[], key: string, direction: -1 | 1): string[] {
  const hiddenSet = new Set(hidden);
  const visible = order.filter((item) => !hiddenSet.has(item));
  const index = visible.indexOf(key);
  const neighbor = visible[index + direction];
  if (index < 0 || !neighbor) return order;
  const from = order.indexOf(key);
  const to = order.indexOf(neighbor);
  if (from < 0 || to < 0) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}

export type WidgetSource =
  | 'messages'
  | 'appointments'
  | 'cases'
  | 'forms'
  | 'workload'
  | 'numbers'
  | 'events'
  | 'campaigns'
  | 'tasks'
  | 'queue'
  | 'kpis'
  | 'ballots'
  | 'rewards'
  | 'access'
  | 'mfa'
  | 'audit'
  | 'leadership'
  | 'risks'
  | 'hub'
  | 'pay'
  | 'qa'
  | 'integrations'
  | 'operations'
  | 'analytics'
  | 'organization-map'
  | 'actions'
  | 'handshakes'
  | 'memberships'
  | 'health'
  | 'trend'
  | 'deadlines'
  | 'broadcasts'
  | 'recognition'
  | 'invitations';

// A widget source names the dataset its rows come from, so it has to be the
// widget's own noun. "By article cited" used to borrow forms and "Membership
// trend" borrowed ballots, and each widget listed another feature's records
// under its title. The workspace holds no collection of cited articles or of
// membership movement, so those two keys pin sources of their own and render
// no rows until such a dataset exists. "Upcoming deadlines" borrowed the
// chapter tasks and "Broadcasts" borrowed the campaign catalog, so each
// repeated a sibling widget's rows on its own desk: deadlines are the dated
// slice of the desk queue, and sent broadcasts are a collection the workspace
// does not enumerate.
const WIDGET_SOURCE_BY_KEY: Record<string, WidgetSource> = {
  messages: 'messages',
  appointments: 'appointments',
  cases: 'cases',
  forms: 'forms',
  workload: 'workload',
  numbers: 'numbers',
  organizer: 'queue',
  'organizer-cards': 'kpis',
  'organizer-committee': 'leadership',
  recognition: 'recognition',
  steward: 'queue',
  'steward-caseload': 'cases',
  'steward-requests': 'messages',
  'steward-appointments': 'appointments',
  'steward-forms': 'forms',
  'steward-messages': 'messages',
  'steward-checkins': 'events',
  'steward-broadcasts': 'broadcasts',
  'steward-workload': 'workload',
  'steward-workplace-issues': 'queue',
  'steward-email-intake': 'queue',
  'coordinator-people': 'leadership',
  'organization-groups': 'hub',
  // #9099 part 2: chapter notices are member_broadcasts rows too.
  'chapter-notices': 'broadcasts',
  // #9099 part 4: the chapter's invitations, listed on the full screen.
  'chapter-invitations': 'invitations',
  qa: 'qa',
  hub: 'hub',
  'events-desk': 'events',
  campaigns: 'campaigns',
  tasks: 'tasks',
  coordinator: 'queue',
  'coordinator-cases': 'cases',
  'coordinator-deadlines': 'deadlines',
  'coordinator-funnel': 'kpis',
  advisor: 'kpis',
  'advisor-workload': 'workload',
  'advisor-turnout': 'ballots',
  'advisor-risks': 'risks',
  'advisor-leadership': 'leadership',
  admin: 'kpis',
  'admin-access': 'access',
  'admin-events': 'events',
  operations: 'operations',
  vp: 'kpis',
  'vp-trend': 'trend',
  'vp-attention': 'queue',
  'vp-leadership': 'leadership',
  'vp-priorities': 'campaigns',
  'vp-events': 'events',
  pay: 'pay',
  integrations: 'integrations',
  analytics: 'analytics',
  'organization-map': 'organization-map',
  actions: 'actions',
  partners: 'handshakes',
  'chapter-health': 'health',
  'chapter-memberships': 'memberships',
};

export function widgetSourceFor(key: string): WidgetSource {
  const pinned = WIDGET_SOURCE_BY_KEY[key];
  if (pinned) return pinned;
  if (key.includes('messages') || key.includes('requests')) return 'messages';
  if (key.includes('appointments')) return 'appointments';
  if (key.includes('caseload') || key.includes('cases')) return 'cases';
  if (key.includes('form')) return 'forms';
  if (key.includes('workload')) return 'workload';
  if (key.includes('events') || key.includes('checkins')) return 'events';
  if (key.includes('campaign') || key.includes('priorities') || key.includes('broadcasts')) return 'campaigns';
  if (key === 'tasks' || key.includes('chapter')) return 'tasks';
  if (key.includes('queue') || key.includes('attention') || key.includes('steward') || key.includes('coordinator')) return 'queue';
  return 'kpis';
}

export function toggleWidgetHidden(layout: WidgetLayout, catalog: HatFunction[], key: string): WidgetLayout {
  const hidden = new Set(layout.hidden);
  if (hidden.has(key)) hidden.delete(key);
  else hidden.add(key);
  const order = layout.order.length ? layout.order : catalog.map((item) => item.key);
  return { order, hidden: catalog.map((item) => item.key).filter((item) => hidden.has(item)) };
}

// All tools search matched only the row label, so people searching for a feature
// by the name its own screen or its parent screen uses were told nothing
// matched. These are the other names each row answers to and the plain words
// people type for what it does, English and Spanish. A word stands only at a
// row that really has it, never for something still held. A term only finds a
// row the person can already see; it never adds a destination. Any part of a
// term matches.
export const FEATURE_SEARCH_TERMS: Readonly<Record<string, readonly string[]>> = {
  compass: ['guide', 'compass', 'assistant', 'guía', 'asistente'],
  'my-campaign': [
    'campaign', 'my campaign', 'campaña', 'mi campaña',
    'org structure', 'organization structure', 'org chart', 'employer', 'campaigns', 'partners', 'handshakes',
    'organigrama', 'empleador', 'campañas',
  ],
  rights: ['weingarten',
    'compass', 'labor law', 'legal', 'discipline', 'retaliation', 'harassment',
    'leyes laborales', 'ley', 'disciplina', 'represalias', 'acoso',
  ],
  'member-support': ['alertar a mi miembro del comité', 'alert a committee member',
    'emergency rights', 'urgent help', 'alert the committee', 'unsafe work', 'safety', 'danger',
    'accommodations', 'disability', 'hr contact', 'human resources', 'onboarding', 'new worker', 'mentorship', 'mentoring',
    'derechos en emergencias', 'ayuda urgente', 'alertar al comité', 'trabajo inseguro', 'seguridad', 'peligro',
    'adaptaciones', 'discapacidad', 'contacto con rr. hh.', 'rr.hh.', 'rrhh', 'recursos humanos', 'orientación', 'nuevo trabajador', 'mentoría',
  ],
  steward: ['issue work', 'gestión de asuntos'],
  'steward-caseload': ['issues assigned to me', 'asuntos asignados'],
  'steward-requests': ['representación', 'representation', 'help requests', 'pedidos de ayuda'],
  'steward-appointments': ['one-on-ones', 'meetings', 'availability', 'reuniones', 'citas', 'disponibilidad'],
  'steward-forms': ['review a form', 'revisar un formulario'],
  'steward-messages': ['worker messages', 'mensajes de los trabajadores'],
  'steward-broadcasts': ['announcements', 'notices', 'anuncios', 'avisos'],
  'steward-workload': ['workload trends', 'statistics', 'tendencias', 'estadísticas'],
  'steward-workplace-issues': ['safety', 'hazards', 'seguridad', 'peligros'],
  'steward-email-intake': ['correo electrónico', 'bandeja de entrada'],
  coordinator: ['issues', 'overdue issues', 'asuntos', 'asuntos vencidos'],
  'coordinator-people': ['organizing contacts', 'contactos', 'organización de trabajadores'],
  'coordinator-cases': ['asuntos', 'issues', 'assign a committee member', 'asignar un asunto'],
  notifications: [
    'notifications', 'notificaciones', 'notice', 'notices', 'alerts', 'activity', 'actividad',
    'reminders', 'avisos', 'alertas', 'recordatorios',
  ],
  settings: ['tema', 'theme',
    'account', 'cuenta', 'sign out', 'log out', 'preferences', 'biometric',
    'password', 'language', 'privacy', 'security', 'phone number',
    'cerrar sesión', 'preferencias', 'contraseña', 'idioma', 'privacidad', 'seguridad', 'número de teléfono',
  ],
  profile: ['account', 'cuenta', 'my details', 'mis datos'],
  admin: ['connections', 'conexiones'],
  'admin-access': [
    'roles & access', 'roles y acceso', 'campaign roles', 'permissions', 'worker directory',
    'permisos', 'directorio de trabajadores',
  ],
  'chapter-invitations': ['invite', 'add a worker', 'invitar', 'agregar un trabajador'],
  'chapter-notices': ['announcements', 'anuncios'],
  'events-desk': ['scan check-ins', 'escanear registros de asistencia', 'calendar', 'meetings', 'calendario', 'reuniones', 'reunión'],
  'admin-events': ['meetings & check-in codes', 'reuniones y códigos de registro', 'meetings', 'calendar', 'reuniones', 'reunión', 'calendario'],
  tasks: ['task', 'tasks', 'to do', 'to-do', 'tarea', 'tareas'],
  voting: ['votes',
    'ballot', 'ballots', 'vote', 'survey', 'surveys', 'poll', 'polls', 'encuesta', 'encuestas', 'votación', 'sondeo', 'sondeos',
    'elections', 'votar', 'voto', 'elecciones', 'elección', 'papeletas',
  ],
  campaigns: ['votes', 'ballots', 'polls', 'votación', 'sondeos'],
  voice: ['asuntos', 'feedback', 'committee request', 'complaints', 'concerns', 'suggestions', 'ideas', 'quejas', 'inquietudes', 'inquietud', 'sugerencias', 'comentarios'],
  messages: ['hablar con mi miembro del comité', 'talk to my committee member',
    'inbox', 'chat', 'conversation', 'conversations', 'talk to the committee',
    'bandeja de entrada', 'chatear', 'conversaciones', 'conversación', 'hablar con el comité',
  ],
  appointments: ['reunirme con mi miembro del comité', 'meet with a committee member', 'book', 'meet with the committee', 'reservar', 'reunirme con el comité', 'cita', 'citas'],
  cases: ['asuntos', 'presentar un asunto', 'file an issue', 'issues', 'issue', 'grievance', 'grievances', 'complaints', 'quejas', 'reclamos', 'agravios'],
  forms: ['fmla', 'family leave', 'medical leave', 'telework', 'paperwork', 'licencia familiar', 'licencia médica', 'permisos', 'teletrabajo', 'papeleo'],
  workload: ['hours worked', 'overtime', 'time log', 'carga de trabajo', 'horas extras', 'horas trabajadas', 'sobretiempo'],
  numbers: ['score', 'stats', 'statistics', 'participation', 'puntuación', 'estadísticas', 'participación'],
  rewards: ['recognition', 'reconocimiento', 'participación'],
  qa: ['ask a question', 'answers', 'preguntar', 'respuestas'],
  events: ['reuniones', 'meetings', 'calendar', 'events', 'rsvp', 'calendario', 'eventos', 'reunión'],
  actions: ['petitions', 'rally', 'picket', 'protest', 'volunteer', 'peticiones', 'petición', 'manifestación', 'piquete', 'protesta', 'voluntariado'],
  integrations: ['connected services', 'servicios conectados', 'connections', 'conexiones'],
  operations: ['operations health', 'estado operativo', 'audit log', 'registro de auditoría'],
  'organization-groups': ['groups', 'nested groups', 'grupos', 'grupos anidados', 'subgroups', 'subgrupos'],
  'organization-map': ['org chart', 'employer', 'leaders', 'organigrama', 'empleador', 'dirigentes'],
  partners: ['partnerships', 'mou', 'alianzas', 'convenios'],
  'chapter-health': ['health portfolio', 'panorama de salud', 'campaign score', 'puntuación de la campaña'],
  pay: ['herramientas salariales', 'wages', 'salary', 'back pay', 'pay scale', 'salarios', 'sueldos', 'paga', 'tabla salarial'],
  analytics: ['estadísticas de la organización', 'statistics', 'stats', 'reports', 'informes'],
  vp: ['resumen de liderazgo', 'campaign health', 'salud de la campaña', 'campaign score', 'puntuación de la campaña'],
  advisor: ['campaign health', 'salud de la campaña', 'campaign score', 'puntuación de la campaña'],
  recognition: ['election', 'union election', 'voluntary recognition', 'elección', 'reconocimiento voluntario'],
  hub: ['meetings', 'organize', 'organizar', 'documents', 'briefings', 'documentos', 'resúmenes'],
};

// Case and accent folding, so "accion civica" finds "Acción cívica".
export function normalizeFeatureSearch(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Whether a name holds the typed text. A search of three characters or fewer
// with a Latin letter must stand at the start of a word: "ice" is inside
// "notices" and "licencia", and finding those tells the person something
// untrue (#16176). Digits-only suffixes ("872" in "GR-2026-45872") and
// non-space scripts ("小明" in "王小明") still match anywhere (#16425).
export function featureNameHolds(name: string, query: string): boolean {
  const held = normalizeFeatureSearch(name), needle = normalizeFeatureSearch(query);
  if (needle.length > 3 || !/[a-z]/.test(needle)) return held.includes(needle);
  const words = (value: string) => ` ${value.replace(/[^a-z0-9]+/g, ' ').trim()}`;
  return words(held).includes(words(needle));
}

export function featureMatchesSearch(item: HatFunction, query: string): boolean {
  if (!normalizeFeatureSearch(query)) return true;
  return [item.label, ...(FEATURE_SEARCH_TERMS[item.key] ?? [])].some((name) => featureNameHolds(name, query));
}
