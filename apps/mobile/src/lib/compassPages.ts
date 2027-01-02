import { FEATURE_TITLES, isFeatureKey } from './featureCatalog';
import type { NativeLanguage } from './nativeUiCopy';

// Compass knows the page it was opened from.
// Only the
// page's own name is used, never what is on it, and never an id from its
// address. The server hears one of its own page keys (COMPASS_PAGE_LABELS in
// api/_lib/compassPrompts.js) and uses it only where the organization's
// page-aware help is on.

export type CompassPage = {
  /** The page's name for full Compass's `from`, for example "rights". */
  origin: string;
  /** The page's English name; the caller shows it in the reader's language. */
  title: string;
  /** The server's key for the same page, or null when it has none. */
  serverPage: string | null;
};

const SCREENS: Readonly<Record<string, { title: string; serverPage: string | null }>> = {
  home: { title: 'Home', serverPage: 'today' },
  messages: { title: 'Messages', serverPage: 'messages' },
  pulse: { title: 'Pulse', serverPage: null },
  work: { title: 'My work', serverPage: null },
  account: { title: 'Settings', serverPage: 'settings' },
  campaign: { title: 'Campaign', serverPage: 'orgStructure' },
  notifications: { title: 'Notifications', serverPage: null },
  reminders: { title: 'Reminders', serverPage: null },
  case: { title: 'My issues', serverPage: 'cases' },
  conversation: { title: 'Messages', serverPage: 'messages' },
  'peer-conversation': { title: 'Messages', serverPage: 'messages' },
  channel: { title: 'Messages', serverPage: 'messages' },
};

const FEATURE_PAGES: Readonly<Record<string, string>> = {
  voting: 'voting', voice: 'voice', qa: 'qa', pay: 'pay',
  numbers: 'numbers', cases: 'cases', rights: 'rights', 'member-support': 'memberSupport', events: 'events',
  appointments: 'appointments', workload: 'workload', forms: 'forms', rewards: 'rewards', search: 'search',
  'org-structure': 'orgStructure', steward: 'steward', coordinator: 'coordinator', advisor: 'advisor',
  admin: 'admin', vp: 'vp',
};

/** The page for a name full Compass was opened with; null when it names none we know. */
export function compassPageForOrigin(origin: string | null | undefined): CompassPage | null {
  if (!origin) return null;
  if (Object.hasOwn(SCREENS, origin)) return { origin, ...SCREENS[origin]! };
  if (!isFeatureKey(origin)) return null;
  return { origin, title: FEATURE_TITLES[origin], serverPage: Object.hasOwn(FEATURE_PAGES, origin) ? FEATURE_PAGES[origin]! : null };
}

/** The page an address such as "/feature/pay" or "/issue/<id>" shows. */
export function compassPageForPath(pathname: string | null | undefined): CompassPage | null {
  const segments = (pathname ?? '').split(/[?#]/)[0]!.split('/').filter((part) => part && !/^\(.*\)$/.test(part));
  // An issue's page is /issue/<id>; the Guide and the server call it a case.
  const screen = segments[0] === 'issue' ? 'case' : segments[0];
  return compassPageForOrigin(screen === 'feature' ? segments[1] : screen);
}

// Questions about using the page. Each is answered from the product's own guide
// (api/_lib/compassProductGuide.js); tests/compass-phone-page-questions.test.js
// asks the server's own rules, so none that Compass would refuse is offered.
// The server takes these how-to questions in English only (record #16137), so
// a Spanish reader is told the page and offered none.
export const PAGE_QUESTIONS: Readonly<Record<string, readonly string[]>> = {
  today: ['How do I find a page?', 'How do I open an issue?'],
  cases: ['How do I open an issue?'],
  voting: ['How do I vote in an election?'],
  messages: ['How do I message an officer?', 'How do I read announcements?'],
  events: ['How do I find meetings?'],
  settings: ['How do I change my notification settings?', 'How do I change the language?'],
  memberSupport: ['How do I find my committee member?'],
  search: ['How do I find a page?'],
};

export function compassPageQuestions(page: CompassPage | null, language: NativeLanguage): readonly string[] {
  const key = page?.serverPage;
  return language === 'en' && key && Object.hasOwn(PAGE_QUESTIONS, key) ? PAGE_QUESTIONS[key]! : [];
}
